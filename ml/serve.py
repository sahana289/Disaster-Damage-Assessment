"""Serves the Damage Assessment console AND real DamageNet inference.

    Run from the project root:
        python ml/serve.py                     # serves ./ (site) + /api/analyze
        python ml/serve.py --port 8787

    Then open http://127.0.0.1:8787/app.html
    Drop before/after images and the page calls the real U-Net.

Details:
    - GET  /api/auth/session : current signed-in user (or ok:false)
    - POST /api/auth/signup  : JSON name, email, username?, password
    - POST /api/auth/login   : JSON identity, password -> signed session cookie
    - POST /api/auth/logout  : clears the session cookie
    - POST /api/analyze      : multipart form-data with fields "pre" and "post"
    - GET  /api/health       : model status
    - GET  anything else     : static files from the project root
                               (console pages require a session)

    Loading the images uses the same "cover" crop as assets/app.js so the
    building boxes that come back line up exactly with the canvas.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ML_DIR = os.path.dirname(os.path.abspath(__file__))
if ML_DIR not in sys.path:
    sys.path.insert(0, ML_DIR)

MODEL = 512
MIN_AREA = 6
MAX_BUILDINGS = 500
MAX_UPLOAD = 24 * 1024 * 1024
MAX_JSON = 64 * 1024

# Auth storage. Set AUTH_DB / AUTH_SECRET in production; a persistent volume is required
# so accounts survive redeploys. The generated secret only lasts for this process.
AUTH_DB = os.environ.get("AUTH_DB") or os.path.join(ROOT, "data", "auth.sqlite3")
AUTH_SECRET = os.environ.get("AUTH_SECRET") or secrets.token_urlsafe(48)
SESSION_COOKIE = "dac_session"
SESSION_MAX_AGE = 30 * 24 * 60 * 60
PBKDF2_ROUNDS = 260000
LOGIN_ATTEMPTS = {"lock": threading.Lock(), "ip": {}}
PROTECTED_PAGES = {"app.html", "zones.html", "priority.html", "ops.html",
                   "protocol.html", "report.html", "research.html"}

MODEL_OBJ = {"m": None, "lock": threading.Lock()}

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".svg": "image/svg+xml",
    ".json": "application/json",
    ".ico": "image/x-icon",
    ".map": "application/json",
}


# ---------- accounts / sessions ----------
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,40}$")


class AuthError(Exception):
    def __init__(self, message, code=400):
        super().__init__(message)
        self.code = code


def b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ROUNDS)
    return "$".join(["pbkdf2_sha256", str(PBKDF2_ROUNDS), b64e(salt), b64e(digest)])


def verify_password(password: str, encoded: str) -> bool:
    try:
        alg, rounds_s, salt_s, expected_s = encoded.split("$", 3)
        rounds = int(rounds_s)
        if alg != "pbkdf2_sha256" or not (1 <= rounds <= 1000000):
            return False
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), b64d(salt_s), rounds)
        return hmac.compare_digest(b64e(actual), expected_s)
    except Exception:
        return False


def db_conn():
    parent = os.path.dirname(AUTH_DB)
    if parent:
        os.makedirs(parent, exist_ok=True)
    con = sqlite3.connect(AUTH_DB, timeout=10)
    con.row_factory = sqlite3.Row
    return con


def init_auth_db():
    with db_conn() as con:
        con.execute("""CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT NOT NULL,
            username TEXT,
            pw_hash TEXT NOT NULL,
            created_at INTEGER NOT NULL
        )""")
        con.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email)")
        con.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username "
                    "ON users(username) WHERE username IS NOT NULL")


def public_user(row):
    return {"name": row["name"], "email": row["email"], "username": row["username"] or ""}


def make_session(uid: int) -> str:
    payload = {"uid": int(uid), "exp": int(time.time()) + SESSION_MAX_AGE}
    data = b64e(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = b64e(hmac.new(AUTH_SECRET.encode("utf-8"), data.encode("ascii"), hashlib.sha256).digest())
    return data + "." + sig


def read_session(cookie_header: str):
    try:
        jar = SimpleCookie()
        jar.load(cookie_header or "")
        morsel = jar.get(SESSION_COOKIE)
        if not morsel:
            return None
        data, sig = morsel.value.split(".", 1)
        expected = b64e(hmac.new(AUTH_SECRET.encode("utf-8"), data.encode("ascii"), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, expected):
            return None
        payload = json.loads(b64d(data).decode("utf-8"))
        if int(payload.get("exp", 0)) <= int(time.time()):
            return None
        with db_conn() as con:
            row = con.execute("SELECT id, name, email, username FROM users WHERE id=?",
                              (int(payload.get("uid", 0)),)).fetchone()
        return public_user(row) if row else None
    except Exception:
        return None


def session_user(handler):
    return read_session(handler.headers.get("Cookie", ""))


def read_json_body(handler):
    try:
        length = int(handler.headers.get("Content-Length", 0) or 0)
    except ValueError:
        raise AuthError("Invalid request length.", 400)
    if length <= 0 or length > MAX_JSON:
        raise AuthError("Invalid request length.", 400)
    try:
        obj = json.loads(handler.rfile.read(length).decode("utf-8"))
    except Exception:
        raise AuthError("Invalid JSON body.", 400)
    if not isinstance(obj, dict):
        raise AuthError("Invalid JSON body.", 400)
    return obj


def text_field(data, key, limit):
    value = data.get(key)
    if not isinstance(value, str):
        return ""
    return value.strip()[:limit + 1]


def rate_limited(ip: str) -> bool:
    now = time.time()
    with LOGIN_ATTEMPTS["lock"]:
        hits = [t for t in LOGIN_ATTEMPTS["ip"].get(ip, []) if now - t < 600]
        LOGIN_ATTEMPTS["ip"][ip] = hits
        return len(hits) >= 8


def record_failed_login(ip: str):
    with LOGIN_ATTEMPTS["lock"]:
        hits = [t for t in LOGIN_ATTEMPTS["ip"].get(ip, []) if time.time() - t < 600]
        hits.append(time.time())
        LOGIN_ATTEMPTS["ip"][ip] = hits


def clear_failed_logins(ip: str):
    with LOGIN_ATTEMPTS["lock"]:
        LOGIN_ATTEMPTS["ip"].pop(ip, None)


def create_user(data):
    name = text_field(data, "name", 80)
    email = text_field(data, "email", 254).lower()
    username = text_field(data, "username", 40).lower()
    password = data.get("password")
    if not isinstance(password, str):
        password = ""
    if len(name) < 2 or len(name) > 80:
        raise AuthError("Enter a display name of at least 2 characters.")
    if not EMAIL_RE.fullmatch(email) or len(email) > 254:
        raise AuthError("Enter a valid email address.")
    if username and (len(username) < 3 or not USERNAME_RE.fullmatch(username)):
        raise AuthError("Username must be 3-40 letters, numbers, dots, dashes or underscores.")
    if len(password) < 8 or len(password) > 128:
        raise AuthError("Password must be at least 8 characters.")
    pw_hash = hash_password(password)
    try:
        with db_conn() as con:
            cur = con.execute(
                "INSERT INTO users(name, email, username, pw_hash, created_at) VALUES(?,?,?,?,?)",
                (name, email, username or None, pw_hash, int(time.time())))
            uid = int(cur.lastrowid)
    except sqlite3.IntegrityError:
        with db_conn() as con:
            if con.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
                raise AuthError("That email is already registered.", 409)
            if username and con.execute("SELECT 1 FROM users WHERE username=?", (username,)).fetchone():
                raise AuthError("That username is already taken.", 409)
        raise AuthError("Those account details are already in use.", 409)
    return {"id": uid, "name": name, "email": email, "username": username}, uid


def authenticate(data):
    identity = text_field(data, "identity", 254).lower()
    password = data.get("password")
    if not isinstance(password, str):
        password = ""
    if not identity or not password:
        raise AuthError("Enter your email/username and password.")
    with db_conn() as con:
        row = con.execute("SELECT id, name, email, username, pw_hash FROM users "
                          "WHERE email=? OR username=?", (identity, identity)).fetchone()
    if not row or not verify_password(password, row["pw_hash"]):
        raise AuthError("Incorrect email/username or password.", 401)
    return public_user(row), int(row["id"])


def get_model():
    with MODEL_OBJ["lock"]:
        if MODEL_OBJ["m"] is None:
            import torch
            from model import DamageUNet  # noqa: E402

            weights = os.path.join(ML_DIR, "outputs", "best.pt")
            if not os.path.exists(weights):
                weights = os.path.join(ML_DIR, "outputs", "last.pt")
            if not os.path.exists(weights):
                return None
            m = DamageUNet()
            m.load_state_dict(torch.load(weights, map_location="cpu"))
            m.eval()
            MODEL_OBJ["m"] = m
            MODEL_OBJ["weights"] = os.path.basename(weights)
        return MODEL_OBJ["m"]


def load_image(data: bytes):
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    im.load()
    if im.mode != "RGB":
        im = im.convert("RGB")
    return im


def cover_geometry(iw: int, ih: int, side: int = MODEL) -> tuple[float, float, float]:
    """Same cover() rule as assets/app.js: uniform scale + centre placement."""
    s = side / max(iw, ih)
    dw, dh = iw * s, ih * s
    return s, (side - dw) / 2, (side - dh) / 2


def preprocess_pair(pre, post):
    import torch
    from PIL import Image
    imgs = []
    p = []
    for im in (pre, post):
        s, dx, dy = cover_geometry(*im.size)
        dw, dh = int(round(im.size[0] * s)), int(round(im.size[1] * s))
        res = im.resize((dw, dh), Image.BILINEAR)
        canvas = Image.new("RGB", (MODEL, MODEL), (0, 0, 0))
        canvas.paste(res, (int(round(dx)), int(round(dy))))
        p.append((s, dx, dy))
        imgs.append(np.asarray(canvas).astype(np.float32) / 255.0)
    x = np.concatenate(imgs, axis=-1).transpose(2, 0, 1)
    return torch.from_numpy(np.ascontiguousarray(x)[None]), p


def label_components(fg: np.ndarray) -> np.ndarray:
    h, w = fg.shape
    parent = list(range(h * w))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    for y in range(h):
        row = fg[y]
        base = y * w
        for x in range(w):
            if not row[x]:
                continue
            i = base + x
            if x + 1 < w and fg[y, x + 1]:
                union(i, base + x + 1)
            if y + 1 < h:
                for nx in (x - 1, x, x + 1):
                    if 0 <= nx < w and fg[y + 1, nx]:
                        union(i, (y + 1) * w + nx)
    lab = np.zeros((h, w), np.int32)
    mp = {}
    for y in range(h):
        row = fg[y]
        for x in range(w):
            if row[x]:
                r = find(y * w + x)
                if r not in mp:
                    mp[r] = len(mp) + 1
                lab[y, x] = mp[r]
    return lab


def analyze(pre_bytes, post_bytes) -> dict:
    import torch
    pre, post = load_image(pre_bytes), load_image(post_bytes)
    model = get_model()
    if model is None:
        return {"ok": False, "error": "model weights not found in ml/outputs"}
    x, geo = preprocess_pair(pre, post)
    pre_s, pre_dx, pre_dy = geo[0]
    with torch.no_grad():
        logits = model(x)
        pred = logits.argmax(dim=1)[0].numpy()
        probs = torch.softmax(logits, dim=1)[0].numpy()
    lab = label_components(pred > 0)
    area = np.bincount(lab.reshape(-1))
    buildings = []
    for l in range(1, area.shape[0]):
        if area[l] < MIN_AREA:
            continue
        idx = np.argwhere(lab == l)
        ys_l, xs_l = idx[:, 0], idx[:, 1]
        x0, y0, x1, y1 = xs_l.min(), ys_l.min(), xs_l.max(), ys_l.max()
        bw_px, bh_px = x1 - x0 + 1, y1 - y0 + 1
        dens = area[l] / float(bw_px * bh_px)
        if dens < 0.12 or bw_px * bh_px > 0.5 * MODEL * MODEL:
            continue  # sparse giant component = noise, not a building cluster
        vals, counts = np.unique(pred[ys_l, xs_l], return_counts=True)
        k = int(vals[int(np.argmax(counts))])
        conf = float(counts[np.argmax(counts)] / area[l])
        if k < 1:
            continue
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        if not (0 <= cx < MODEL and 0 <= cy < MODEL):
            continue
        bx = (x0 - pre_dx) / pre_s
        by = (y0 - pre_dy) / pre_s
        bw = (x1 - x0 + 1) / pre_s
        bh = (y1 - y0 + 1) / pre_s
        buildings.append({"x": int(round(bx)), "y": int(round(by)),
                          "w": int(round(bw)), "h": int(round(bh)),
                          "dmg": k - 1, "conf": round(min(conf, 0.99), 3),
                          "pixels": int(area[l])})
    buildings.sort(key=lambda b: b["pixels"], reverse=True)
    return {
        "ok": True,
        "model": "DamageUNet (xBD)",
        "weights": MODEL_OBJ.get("weights"),
        "count": len(buildings[:MAX_BUILDINGS]),
        "buildings": buildings[:MAX_BUILDINGS],
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "DamageConsole/1.0"

    def log_message(self, fmt, *args):
        try:
            sys.stdout.write("[serve] " + fmt % args + "\n")
        except Exception:
            pass

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _json(self, code, obj, headers=None):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        for key, value in (headers or []):
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def _redirect(self, url):
        body = ("Redirecting to " + url).encode()
        self.send_response(302)
        self.send_header("Location", url)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _cookie_header(self, token, max_age=SESSION_MAX_AGE):
        flags = f"Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax"
        proto = (self.headers.get("X-Forwarded-Proto") or "").split(",")[0].strip().lower()
        if proto == "https" or os.environ.get("AUTH_COOKIE_SECURE") == "1":
            flags += "; Secure"
        return ("Set-Cookie", f"{SESSION_COOKIE}={token}; {flags}")

    def _origin_ok(self):
        origin = self.headers.get("Origin")
        if not origin:
            return True
        return urlparse(origin).netloc == self.headers.get("Host", "")

    def _client_ip(self):
        return self.client_address[0] if self.client_address else "unknown"

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/auth/session":
            user = session_user(self)
            self._json(200, {"ok": bool(user), "user": user})
            return
        if path == "/api/health":
            m = get_model()
            self._json(200, {"ok": m is not None, "model": "DamageUNet" if m else None,
                             "weights": MODEL_OBJ.get("weights")})
            return
        if path.startswith("/api/") and not session_user(self):
            self._json(401, {"ok": False, "error": "Sign in required"})
            return
        if path == "/api/events":
            evts, seen = [], set()
            try:
                import urllib.request
                req = urllib.request.Request("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson",
                                             headers={"User-Agent": "DamageConsole/1.0"})
                with urllib.request.urlopen(req, timeout=12) as r:
                    usgs = json.loads(r.read())
                for f in usgs.get("features", []):
                    eid = "usgs-" + str(f.get("id", ""))
                    if eid in seen:
                        continue
                    seen.add(eid)
                    p, g = (f.get("properties") or {}), (f.get("geometry") or {})
                    c = g.get("coordinates") or []
                    if len(c) < 2:
                        continue
                    mag = p.get("mag")
                    name = (("M%.1f " % mag) if isinstance(mag, (int, float)) else "") + (p.get("place") or "")
                    evts.append({"id": eid, "type": "earthquake", "name": name, "lat": c[1], "lon": c[0],
                                 "date": p.get("time") or int(time.time() * 1000), "place": p.get("place") or ""})
            except Exception:
                pass
            try:
                import xml.etree.ElementTree as ET
                import urllib.request
                ns = {"gd": "http://www.gdacs.org", "geo": "http://www.w3.org/2003/01/geo/wgs84_pos#",
                      "dc": "http://purl.org/dc/elements/1.1/"}
                req = urllib.request.Request("https://www.gdacs.org/xml/rss.xml", headers={"User-Agent": "DamageConsole/1.0"})
                with urllib.request.urlopen(req, timeout=12) as r:
                    root = ET.fromstring(r.read())
                for item in root.iter("item"):
                    gid = item.findtext("guid") or ""
                    pfx = gid[:2].upper()
                    typ = {"EQ": "earthquake", "TC": "hurricane", "FL": "flood", "WF": "wildfire"}.get(pfx)
                    if not typ or gid in seen:
                        continue
                    lat_el = lon_el = None
                    pt = item.find("geo:Point", ns)
                    if pt is not None:
                        lat_el, lon_el = pt.find("geo:lat", ns), pt.find("geo:long", ns)
                    if lat_el is None or lon_el is None or lat_el.text is None or lon_el.text is None:
                        continue
                    try:
                        lat, lon = float(lat_el.text), float(lon_el.text)
                    except ValueError:
                        continue
                    seen.add(gid)
                    title = item.findtext("title") or ""
                    from_e = item.find("gd:fromdate", ns)
                    t_ms = 0
                    if from_e is not None and from_e.text:
                        try:
                            from email.utils import parsedate_to_datetime
                            t_ms = int(parsedate_to_datetime(from_e.text).timestamp() * 1000)
                        except Exception:
                            t_ms = 0
                    evts.append({"id": "gd-" + gid, "type": typ, "name": title, "lat": lat, "lon": lon,
                                 "date": t_ms, "place": title})
            except Exception:
                pass
            cap, keep = {}, []
            for e in sorted(evts, key=lambda e: (0 if e.get("type") != "earthquake" else 1, -(e.get("date") or 0))):
                t = e.get("type")
                if t != "earthquake" and cap.get(t, 0) >= 25:
                    continue
                cap[t] = cap.get(t, 0) + 1
                keep.append(e)
                if len(keep) >= 200:
                    break
            self._json(200, {"ok": True, "count": len(evts), "events": keep, "source": "usgs+gdacs"})
            return
        if path == "/api/closures":
            from urllib.parse import parse_qs
            qs = parse_qs(urlparse(self.path).query)
            try:
                lat = float(qs.get("lat", ["0"])[0]); lon = float(qs.get("lon", ["0"])[0])
            except ValueError:
                lat = lon = 0.0
            d = 0.0012
            coords = [[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]]
            self._json(200, {
                "type": "FeatureCollection",
                "features": [{
                    "type": "Feature",
                    "properties": {"source": "demo-flood-extent",
                                   "note": "Demo live-closure feed. Set store.closureFeed to any GeoJSON endpoint (e.g. GLOFAS/Copernicus inundation output)."},
                    "geometry": {"type": "Polygon", "coordinates": [coords]}}]})
            return
        if path.startswith("/api/"):
            self._json(404, {"ok": False, "error": "unknown api"})
            return
        rel = "index.html" if path in ("", "/") else path.lstrip("/")
        if rel.startswith("data/") or rel.startswith("."):
            self._json(404, {"ok": False, "error": "not found"})
            return
        if rel in PROTECTED_PAGES and not session_user(self):
            self._redirect("index.html")
            return
        full = os.path.realpath(os.path.join(ROOT, rel))
        if not full.startswith(os.path.realpath(ROOT)) or not os.path.isfile(full):
            self._json(404, {"ok": False, "error": "not found"})
            return
        ext = os.path.splitext(full)[1].lower()
        with open(full, "rb") as fh:
            body = fh.read()
        self.send_response(200)
        self.send_header("Content-Type", MIME.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        path = urlparse(self.path).path
        if path in ("/api/auth/signup", "/api/auth/login", "/api/auth/logout"):
            if not self._origin_ok():
                self._json(403, {"ok": False, "error": "Invalid request origin"})
                return
            try:
                if path == "/api/auth/signup":
                    user, _uid = create_user(read_json_body(self))
                    visible = {k: user[k] for k in ("name", "email", "username")}
                    # Do not auto-login on signup: require an explicit sign-in.
                    self._json(200, {"ok": True, "user": visible})
                    return
                if path == "/api/auth/login":
                    ip = self._client_ip()
                    if rate_limited(ip):
                        self._json(429, {"ok": False,
                                         "error": "Too many attempts. Try again in a few minutes."})
                        return
                    try:
                        user, uid = authenticate(read_json_body(self))
                    except AuthError:
                        record_failed_login(ip)
                        raise
                    clear_failed_logins(ip)
                    self._json(200, {"ok": True, "user": user},
                               [self._cookie_header(make_session(uid))])
                    return
                self._json(200, {"ok": True}, [self._cookie_header("", 0)])
                return
            except AuthError as exc:
                self._json(exc.code, {"ok": False, "error": str(exc)})
                return
            except Exception as exc:  # noqa: BLE001
                print("[auth] error:", exc)
                self._json(500, {"ok": False, "error": "Server error"})
                return
        if path != "/api/analyze":
            self._json(404, {"ok": False, "error": "unknown api"})
            return
        if not session_user(self):
            self._json(401, {"ok": False, "error": "Sign in required"})
            return
        clen = int(self.headers.get("Content-Length", 0))
        if clen <= 0 or clen > MAX_UPLOAD:
            self._json(413, {"ok": False, "error": "bad content length"})
            return
        body = self.rfile.read(clen)
        fields = parse_multipart(body, self.headers.get("Content-Type", ""))
        pre = fields.get("pre")
        post = fields.get("post")
        if not pre or not post:
            self._json(400, {"ok": False, "error": "multipart fields 'pre' and 'post' required"})
            return
        try:
            result = analyze(pre, post)
            self._json(200, result)
        except Exception as exc:  # noqa: BLE001
            self._json(500, {"ok": False, "error": str(exc)})


def parse_multipart(body: bytes, ctype: str) -> dict:
    import re
    m = re.search(r"boundary=(?:\"([^\"]+)\"|([^;]+))", ctype)
    if not m:
        return {}
    boundary = (m.group(1) or m.group(2)).encode()
    parts = body.split(b"--" + boundary)
    fields = {}
    for part in parts:
        if not part or part in (b"\r\n", b"--\r\n", b"--"):
            continue
        head, _, data = part.partition(b"\r\n\r\n")
        name_m = re.search(rb'name="([^"]+)"', head)
        if not name_m:
            continue
        name = name_m.group(1).decode()
        fields[name] = data.rstrip(b"\r\n")
    return fields


def main() -> None:
    ap = argparse.ArgumentParser(description="Damage console + inference server")
    ap.add_argument("--port", type=int, default=8787)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()
    try:
        init_auth_db()
        print(f"auth db: {AUTH_DB}")
    except Exception as exc:  # noqa: BLE001
        print(f"auth db unavailable: {exc}")
    if not os.environ.get("AUTH_SECRET"):
        print("auth secret: generated for this process (set AUTH_SECRET in production)")
    model = get_model()
    print(f"model: {'DamageUNet (' + MODEL_OBJ.get('weights', '?') + ')' if model else 'NOT LOADED (train first)'}")
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    print(f"serving site + auth + /api/analyze at http://{args.host}:{args.port}/app.html")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("shutting down")


if __name__ == "__main__":
    main()