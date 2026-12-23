# Damage Assessment Console

A web-based disaster damage assessment console that compares **before/after satellite images**, detects building damage with a lightweight U-Net model, and turns the results into **zone severity**, **rescue-priority rankings**, and **response guidance**.

> Built as a practical demo for post-disaster situational awareness: from imagery to actionable response priorities.

---

## Overview

After a disaster, responders need a fast view of *where* damage is worst and *which areas to reach first*. This project provides an interactive console that:

- loads a **before** and **after** satellite image of the same location,
- runs a real segmentation model (`DamageNet`, a compact U-Net) to grade damage per pixel/building,
- aggregates damage into zones (Level 1–4),
- ranks zones for rescue response using adjustable priority weights,
- surfaces response protocols, ops/shelter views, and an exportable report.

The app also supports **live event browsing** (e.g., earthquakes/cyclones/floods/wildfires feeds) to help center analysis around real ongoing events.

---

## Screenshots

> UI screenshots captured from the local build.

| Sign In | Create Account |
|---|---|
| ![Sign in page](docs/screenshots/index.png) | ![Signup page](docs/screenshots/signup.png) |

| Assessment Console (Overview) | Assessment Console (Analysis View) |
|---|---|
| ![Assessment console overview](docs/screenshots/assessment-console-1.png) | ![Assessment console analysis view](docs/screenshots/assessment-console-2.png) |

| Zone Severity (Overview) | Zone Severity (Details) |
|---|---|
| ![Zone severity overview](docs/screenshots/zone-severity-1.png) | ![Zone severity details](docs/screenshots/zone-severity-2.png) |

| Rescue Priority (Overview) | Rescue Priority (Table View) |
|---|---|
| ![Rescue priority overview](docs/screenshots/priority.png) | ![Rescue priority table](docs/screenshots/rescue-priority-1.png) |

| Ops & Shelters (Overview) | Ops & Shelters (Map/Details) |
|---|---|
| ![Ops and shelters overview](docs/screenshots/ops-shelters-1.png) | ![Ops and shelters details](docs/screenshots/ops-shelters-2.png) |

| Response Protocols | Report |
|---|---|
| ![Response protocols](docs/screenshots/response-protocols-1.png) | ![Report](docs/screenshots/report-1.png) |

| Generalization Lab | |
|---|---|
| ![Generalization lab](docs/screenshots/research.png) | *More views available in the app* |

---

## Key Features

- **Before/After assessment** — side-by-side/slider comparison of pre- and post-disaster imagery.
- **Building damage grading** — per-building damage classes: *none, minor, major, destroyed* (plus background).
- **Damage map & explainability view** — visualize the predicted damage mask and model decision view.
- **Zone severity scoring** — scene split into zones with severity levels **1 (minor) to 4 (catastrophic)**.
- **Rescue priority ranking** — ranks zones using damage severity, building/population proxy, and access constraints; weights are adjustable.
- **Response playbooks** — protocol guidance by severity level.
- **Ops & shelters / Report pages** — operational overview and an export-friendly report view.
- **Live events panel** — browse current events (USGS/GDACS sources) and rebuild the scene around an event location.
- **Account system (demo-grade)** — signup/login with salted PBKDF2 password hashes and signed HTTP-only session cookies.
- **Sample scene included** — explore the console immediately, even without uploading images.

---

## Tech Stack

**Frontend**
- HTML, CSS, Vanilla JavaScript
- Multi-page console UI (`index/signup/app/zones/priority/ops/protocol/report/research`)

**Backend / API**
- Python standard-library HTTP server (`ml/serve.py`) serving static files + auth + inference API
- SQLite (local auth DB)

**ML**
- PyTorch + torchvision
- Compact U-Net (`ml/model.py`) for 5-class damage segmentation (6-channel input: pre||post RGB)
- Training/evaluation/export scripts (`ml/train.py`, `ml/evaluate.py`, `ml/export.py`)

---

## Project Structure

```text
.
├── index.html            # Sign-in page
├── signup.html           # Account creation
├── app.html              # Main assessment console
├── zones.html            # Zone severity view
├── priority.html         # Rescue priority ranking
├── ops.html              # Ops & shelters
├── protocol.html         # Response protocols
├── report.html           # Report/export view
├── research.html         # Generalization lab
├── assets/
│   ├── app.js            # Frontend app logic (UI, API calls, visualization)
│   └── style.css         # Shared styling
├── ml/
│   ├── serve.py          # Static server + auth API + /api/analyze inference
│   ├── model.py          # DamageUNet (U-Net) model definition
│   ├── dataset.py        # xBD dataset loading/preprocessing
│   ├── train.py          # Training script
│   ├── evaluate.py       # Evaluation script
│   ├── export.py         # Model export utilities
│   ├── download.py       # Dataset download helper
│   └── requirements.txt  # Python/ML dependencies
├── DEPLOY.md             # Deployment notes (Render/Railway/Fly.io/VPS)
└── .gitignore
```

---

## Getting Started

### Prerequisites

- **Python 3.10+** (recommended)
- `pip`
- (Optional, for training/inference with GPU) A CUDA-capable PyTorch setup

### 1) Clone the repository

```bash
git clone <your-repo-url>.git
cd DISASTER-MANAGEMENT-ML-PROJECT-main
```

### 2) Install Python dependencies

```bash
pip install -r ml/requirements.txt
```

> `ml/requirements.txt` contains the ML dependencies (PyTorch, torchvision, datasets, etc.).

### 3) Run the app locally

Run from the **project root** (important, so the server serves the site correctly):

```bash
python ml/serve.py --port 8787 --host 127.0.0.1
```

Then open:

- Signup: `http://127.0.0.1:8787/signup.html`
- Sign in: `http://127.0.0.1:8787/index.html`
- Console: `http://127.0.0.1:8787/app.html` (requires sign-in)

> **Note:** Do not open the HTML files directly via `file://` for full functionality. Authentication and inference require the Python server.

---

## How to Use

1. **Create an account** on the signup page, then sign in.
2. Open the **Console** (`app.html`).
3. Select a **disaster type** (or pick a live event).
4. Upload a **Before** and **After** satellite image of the same area (a sample scene is available by default).
5. Click **Run assessment**.
6. Explore results:
   - **Buildings found / Damage map / Why the model decided** views
   - **Zones** page for severity levels (1–4)
   - **Rescue priority** page to rank zones (adjust weights live)
   - **Ops & shelters**, **Protocols**, and **Report** pages for response planning/export

---

## API Endpoints

The server (`ml/serve.py`) exposes:

### Auth
- `GET  /api/auth/session` — get current signed-in user/session status
- `POST /api/auth/signup` — create account (`{ name, email, username?, password }`)
- `POST /api/auth/login` — sign in (`{ identity, password }`)
- `POST /api/auth/logout` — clear session

### Inference / Health
- `POST /api/analyze` — run damage assessment (multipart form-data: `pre`, `post`)
- `GET  /api/health` — model/server health status

Protected console pages redirect to `index.html` when no valid session is present.

---

## ML Model Notes

- **Model:** `DamageUNet` (compact U-Net) in `ml/model.py`
- **Input:** 6 channels = pre-disaster RGB + post-disaster RGB (concatenated)
- **Output:** 5-class per-pixel segmentation (background + damage classes)
- **Loss (training):** Dice + Cross-Entropy (`dice_ce_loss`)

### Model weights
Inference loads weights from (if present):
- `ml/outputs/best.pt` or
- `ml/outputs/last.pt`

If weights are not available, the UI can still be explored using the built-in sample scene, but real inference (`/api/analyze`) will report that the model is unavailable.

### Training (xBD-style data)
Example training command:

```bash
python ml/train.py --data ml/data/xbd --epochs 8 --batch 8 --crop 256 --out ml/outputs
```

> The training pipeline expects preprocessed `.npz` files (and a manifest) in the dataset folder. Large datasets and generated artifacts should **not** be committed to Git.

---

## Deployment

For deployment (Render / Railway / Fly.io / VPS), run a single service that serves the static site + auth API + ML API.

**Start command:**
```bash
python ml/serve.py --host 0.0.0.0 --port $PORT
```

**Recommended environment variables:**
```text
AUTH_SECRET=<long-random-secret>
AUTH_DB=/data/auth.sqlite3
AUTH_COOKIE_SECURE=1
PORT=<provided-by-host>
```

Use a **persistent disk/volume** mounted at `/data` so user accounts survive restarts/redeploys.

See [`DEPLOY.md`](./DEPLOY.md) for full deployment details.

---

## Security Notes

This project includes a practical demo authentication setup:
- salted PBKDF2 password hashing (no plain-text passwords)
- signed HTTP-only session cookies
- protected pages and APIs
- basic login rate limiting / duplicate-account checks

For production/public deployments, use a mature auth solution with features like email verification, password reset, audit logging, and hardened session management.

---

## Data & Repository Hygiene

- The `ml/data/xbd/` dataset (and similar large/raw data) should be kept **out of Git**.
- Local databases, caches, and training artifacts are ignored via `.gitignore` (e.g., `*.sqlite3`, `__pycache__/`, `ml/outputs/*.pt`).
- `ml/outputs/train_history.json` may be retained as a lightweight training record (depending on your workflow).

---

## Acknowledgements / Intended Use

This project is intended for **educational, prototyping, and demo** purposes. Damage predictions should be reviewed by humans and complemented with ground truth / operational data before real-world decision-making. 

If you use xBD or other disaster imagery datasets, follow their respective licenses and terms.