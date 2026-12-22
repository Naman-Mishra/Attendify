# Face Attendance System

Recognizes **multiple students** in a single webcam frame and marks their attendance automatically (once per person per day) in a local SQLite database.

## Quick start

```bash
python -m venv venv
# Windows:
venv\Scripts\activate
# macOS/Linux:
source venv/bin/activate

pip install -r requirements.txt
```

## Run the scripts

```bash
# Enroll a student (captures face samples)
python enroll.py --id S001 --name "Alice Sharma" --samples 10

# Live multi-face attendance
python recognize.py
```

## CLI options

**enroll.py**:
- `--id` (required) student ID, e.g. S001
- `--name` (required) full name
- `--samples` (default 10) number of face samples to capture
- `--camera` (default 0) webcam index
- `--gpu` use GPU for face detection if available

**recognize.py**:
- `--camera` (default 0) webcam index
- `--threshold` (default 0.4) cosine distance; lower = stricter
- `--det` (default 320) detection size in pixels; 320 = faster, 640 = better for far faces
- `--every` (default 3) run AI every N frames; decrease to 2 for higher accuracy
- `--gpu` use GPU for enrollment (recognition stays on CPU)

## Dashboard

```bash
python app.py --demo          # sample workspace (separate demo_attendance.db)
python app.py                 # live dashboard for attendance.db
python app.py --port 8080     # custom port
```

Open http://127.0.0.1:5000 in a browser.

## Screens

Dashboard screens: dashboard, attendance management, student management, history, reports/analytics, calendar view, profiles, settings, login, admin management.

## Privacy & consent

Facial embeddings are biometric personal data. Obtain written consent from every enrolled student before deploying.

## Files

| File | Purpose |
|------|---------|
| `enroll.py` | Capture face samples for each student |
| `recognize.py` | Live multi-face recognition + auto attendance |
| `report.py` | View attendance, list students, export CSV |
| `db.py` | SQLite schema and queries |
| `recognizer.py` | InsightFace engine + matching logic |
| `requirements.txt` | Dependencies |
| `app.py` | Web dashboard entry point |
| `seed_demo.py` | Seeded demo data |
| `README.md` | This file |