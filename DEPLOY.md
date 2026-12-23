# Live deployment guide

This build has real accounts:

- `signup.html` creates an account.
- After signup, the user is sent to the sign-in page (no auto-login).
- `index.html` signs in only with registered credentials.
- Passwords are stored as salted PBKDF2 hashes, never in plain text.
- A signed, HTTP-only session cookie keeps the user signed in.
- Console pages and APIs require a valid session.
- Guest access has been removed.

## Important

Do **not** open the site as a local `file://` page for live use. Authentication needs the Python server.

## Run locally

From the project root:

```bash
python ml/serve.py --port 8787 --host 127.0.0.1
```

Open:

```text
http://127.0.0.1:8787/signup.html
```

Create an account, then sign in at:

```text
http://127.0.0.1:8787/index.html
```

## Deploy on Render / Railway / Fly.io / a VPS

Use one service for the static site + auth API + ML API.

Start command:

```bash
python ml/serve.py --host 0.0.0.0 --port $PORT
```

Set these environment variables:

```text
AUTH_SECRET=<a long random permanent string>
AUTH_DB=/data/auth.sqlite3
AUTH_COOKIE_SECURE=1
PORT=<provided by host>
```

Generate a secret:

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Attach a **persistent volume/disk** and mount it at `/data`. Without persistence, accounts disappear when the service restarts or redeploys.

If your host already forwards `X-Forwarded-Proto: https`, `AUTH_COOKIE_SECURE=1` is still safe to set.

## Files involved

- `ml/serve.py` — auth endpoints, session cookies, SQLite database, static files, ML API
- `assets/app.js` — signup/login forms call the server; pages check `/api/auth/session`
- `index.html` — sign-in page
- `signup.html` — new account page
- `assets/style.css` — shared auth-page styling

## API endpoints

```text
GET  /api/auth/session
POST /api/auth/signup     { name, email, username?, password }
POST /api/auth/login      { identity, password }
POST /api/auth/logout
```

Console pages (`app.html`, `zones.html`, `priority.html`, `ops.html`, `protocol.html`, `report.html`, `research.html`) redirect to `index.html` when the session is missing.

## ML inference

The damage model loads weights from `ml/outputs/best.pt` or `ml/outputs/last.pt`.

If weights are not deployed, the console still opens with its built-in sample scene, but `POST /api/analyze` reports that the model is unavailable.

## Security note

This is a practical small-project auth setup: hashed passwords, signed HTTP-only cookies, protected pages, protected APIs, duplicate-account checks, and basic login rate limiting.

For a high-security public system, use a mature identity provider or framework with database-backed sessions, email verification, password reset, and audit logging.
