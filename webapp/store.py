"""Web-layer data access for Attendify.

The original CLI application (``db.py``, ``enroll.py``, ``recognize.py``,
``report.py``) is left untouched.  This module adds a small set of *web only*
tables to the same SQLite database:

* ``web_users``       – dashboard accounts (admin / operator)
* ``attendance_meta`` – manual status overrides, notes and audit info
* ``app_settings``    – organisation and attendance-rule settings
* ``activity_log``    – audit trail of dashboard actions

The original ``attendance`` table keeps its meaning: one row = one check-in
(present) for a student on a date.  ``attendance_meta`` stores exceptions
(late / leave / absent), notes and who marked them, so the existing CLI
(``report.py``, ``recognize.py``) keeps working exactly as before.
"""
from __future__ import annotations

import datetime as _dt
import re
import sqlite3

import db

# --------------------------------------------------------------------------
# Defaults / helpers
# --------------------------------------------------------------------------
DEFAULT_SETTINGS = {
    "org_name": "Attendify",
    "late_after": "09:15",
    "work_days": "1,2,3,4,5,6",  # JavaScript weekday numbers (0 = Sunday)
    "attendance_target": "75",
}

STUDENT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{1,19}$")
USERNAME_RE = re.compile(r"^[A-Za-z0-9._ -]{3,32}$")
ROLES = ("admin", "operator")
ATTENDANCE_STATUSES = ("present", "late", "leave", "absent")


class StoreError(Exception):
    """Validation / conflict error that should be shown to the user."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def now_dt() -> _dt.datetime:
    return _dt.datetime.now()


def now_iso() -> str:
    return now_dt().isoformat(timespec="seconds")


def today_str() -> str:
    return _dt.date.today().isoformat()


def parse_date(value: str | None) -> _dt.date:
    if not value:
        raise StoreError("A date is required (YYYY-MM-DD).")
    try:
        return _dt.date.fromisoformat(str(value))
    except ValueError:
        raise StoreError("Invalid date. Use the YYYY-MM-DD format.")


def js_weekday(d: _dt.date) -> int:
    """Return 0=Sunday … 6=Saturday (same convention as JavaScript)."""
    return (d.weekday() + 1) % 7


# --------------------------------------------------------------------------
# Schema
# --------------------------------------------------------------------------
def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS web_users (
            id            INTEGER PRIMARY KEY AUTOINCREMENT,
            username      TEXT UNIQUE NOT NULL,
            display_name  TEXT NOT NULL,
            email         TEXT,
            role          TEXT NOT NULL DEFAULT 'operator',
            password_hash TEXT NOT NULL,
            active        INTEGER NOT NULL DEFAULT 1,
            created_at    TEXT NOT NULL,
            last_login_at TEXT
        );

        CREATE TABLE IF NOT EXISTS attendance_meta (
            student_fk INTEGER NOT NULL,
            date       TEXT NOT NULL,
            status     TEXT,              -- present | late | leave | absent
            note       TEXT,
            marked_by  INTEGER,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (student_fk, date)
        );

        CREATE TABLE IF NOT EXISTS app_settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS activity_log (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            ts         TEXT NOT NULL,
            user_id    INTEGER,
            actor      TEXT,
            action     TEXT NOT NULL,
            detail     TEXT,
            student_fk INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date);
        CREATE INDEX IF NOT EXISTS idx_attendance_meta_date ON attendance_meta(date);
        CREATE INDEX IF NOT EXISTS idx_face_samples_student ON face_samples(student_fk);
        """
    )
    conn.commit()


# --------------------------------------------------------------------------
# Settings
# --------------------------------------------------------------------------
def get_settings(conn: sqlite3.Connection) -> dict:
    values = dict(DEFAULT_SETTINGS)
    for row in conn.execute("SELECT key, value FROM app_settings"):
        if row["key"] in values:
            values[row["key"]] = row["value"]
    return {
        "org_name": values["org_name"],
        "late_after": values["late_after"],
        "work_days": sorted({int(x) for x in values["work_days"].split(",") if x.strip() != ""}),
        "attendance_target": float(values["attendance_target"]),
    }


def validate_settings(payload: dict) -> dict:
    clean = {}
    if "org_name" in payload:
        name = str(payload["org_name"]).strip()
        if not (1 <= len(name) <= 60):
            raise StoreError("Organisation name must be between 1 and 60 characters.")
        clean["org_name"] = name
    if "late_after" in payload:
        value = str(payload["late_after"]).strip()
        if not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", value):
            raise StoreError("Late-after time must use the HH:MM 24-hour format.")
        clean["late_after"] = value
    if "work_days" in payload:
        days = payload["work_days"]
        if not isinstance(days, list):
            raise StoreError("Working days must be a list.")
        try:
            days = sorted({int(d) for d in days})
        except (TypeError, ValueError):
            raise StoreError("Working days must be numbers between 0 and 6.")
        if not days or any(d < 0 or d > 6 for d in days):
            raise StoreError("Select at least one valid working day.")
        clean["work_days"] = days
    if "attendance_target" in payload:
        try:
            target = float(payload["attendance_target"])
        except (TypeError, ValueError):
            raise StoreError("Attendance target must be a number.")
        if not (0 <= target <= 100):
            raise StoreError("Attendance target must be between 0 and 100.")
        clean["attendance_target"] = target
    return clean


def save_settings(conn: sqlite3.Connection, clean: dict) -> None:
    for key, value in clean.items():
        if key == "work_days":
            value = ",".join(str(d) for d in value)
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, str(value)),
        )
    conn.commit()


# --------------------------------------------------------------------------
# Users
# --------------------------------------------------------------------------
def _user_public(row) -> dict:
    return {
        "id": row["id"],
        "username": row["username"],
        "display_name": row["display_name"],
        "email": row["email"],
        "role": row["role"],
        "active": bool(row["active"]),
        "created_at": row["created_at"],
        "last_login_at": row["last_login_at"],
    }


def count_users(conn: sqlite3.Connection) -> int:
    return conn.execute("SELECT COUNT(*) FROM web_users").fetchone()[0]


def list_users(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute("SELECT * FROM web_users ORDER BY id").fetchall()
    return [_user_public(r) for r in rows]


def get_user(conn: sqlite3.Connection, user_id: int):
    return conn.execute("SELECT * FROM web_users WHERE id = ?", (user_id,)).fetchone()


def get_user_by_username(conn: sqlite3.Connection, username: str):
    return conn.execute(
        "SELECT * FROM web_users WHERE username = ? COLLATE NOCASE", (username.strip(),)
    ).fetchone()


def create_user(
    conn: sqlite3.Connection,
    username: str,
    display_name: str,
    password_hash: str,
    role: str = "operator",
    email: str | None = None,
    active: bool = True,
) -> int:
    username = (username or "").strip()
    display_name = (display_name or "").strip()
    email = (email or "").strip() or None
    if not USERNAME_RE.match(username):
        raise StoreError("Username must be 3–32 characters (letters, numbers, spaces, dots, dashes, underscores).")
    if not (2 <= len(display_name) <= 60):
        raise StoreError("Display name must be between 2 and 60 characters.")
    if role not in ROLES:
        raise StoreError("Invalid role.")
    if email and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise StoreError("Enter a valid email address.")
    if get_user_by_username(conn, username):
        raise StoreError("That username is already taken.", 409)
    cur = conn.execute(
        "INSERT INTO web_users (username, display_name, email, role, password_hash, active, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (username, display_name, email, role, password_hash, 1 if active else 0, now_iso()),
    )
    conn.commit()
    return cur.lastrowid


def update_user(conn: sqlite3.Connection, user_id: int, fields: dict) -> None:
    user = get_user(conn, user_id)
    if not user:
        raise StoreError("User not found.", 404)
    sets, params = [], []
    if "display_name" in fields:
        name = str(fields["display_name"]).strip()
        if not (2 <= len(name) <= 60):
            raise StoreError("Display name must be between 2 and 60 characters.")
        sets.append("display_name = ?")
        params.append(name)
    if "email" in fields:
        email = (str(fields["email"] or "")).strip() or None
        if email and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
            raise StoreError("Enter a valid email address.")
        sets.append("email = ?")
        params.append(email)
    if "role" in fields:
        if fields["role"] not in ROLES:
            raise StoreError("Invalid role.")
        sets.append("role = ?")
        params.append(fields["role"])
    if "active" in fields:
        sets.append("active = ?")
        params.append(1 if fields["active"] else 0)
    if "password_hash" in fields:
        sets.append("password_hash = ?")
        params.append(fields["password_hash"])
    if sets:
        params.append(user_id)
        conn.execute(f"UPDATE web_users SET {', '.join(sets)} WHERE id = ?", params)
        conn.commit()


def delete_user(conn: sqlite3.Connection, user_id: int) -> None:
    conn.execute("DELETE FROM web_users WHERE id = ?", (user_id,))
    conn.commit()


def touch_login(conn: sqlite3.Connection, user_id: int) -> None:
    conn.execute("UPDATE web_users SET last_login_at = ? WHERE id = ?", (now_iso(), user_id))
    conn.commit()


# --------------------------------------------------------------------------
# Activity log
# --------------------------------------------------------------------------
def log_activity(
    conn: sqlite3.Connection,
    actor: dict | None,
    action: str,
    detail: str,
    student_fk: int | None = None,
) -> None:
    conn.execute(
        "INSERT INTO activity_log (ts, user_id, actor, action, detail, student_fk) VALUES (?, ?, ?, ?, ?, ?)",
        (
            now_iso(),
            actor["id"] if actor else None,
            (actor.get("display_name") or actor.get("username")) if actor else "System",
            action,
            detail,
            student_fk,
        ),
    )
    conn.commit()


def list_activity(conn: sqlite3.Connection, limit: int = 50, offset: int = 0, action: str | None = None):
    where, params = "", []
    if action and action != "all":
        where = "WHERE action LIKE ?"
        params.append(action + "%")
    total = conn.execute(f"SELECT COUNT(*) FROM activity_log {where}", params).fetchone()[0]
    rows = conn.execute(
        f"SELECT * FROM activity_log {where} ORDER BY id DESC LIMIT ? OFFSET ?",
        params + [limit, offset],
    ).fetchall()
    return total, [
        {
            "id": r["id"],
            "ts": r["ts"],
            "actor": r["actor"],
            "user_id": r["user_id"],
            "action": r["action"],
            "detail": r["detail"],
            "student_fk": r["student_fk"],
        }
        for r in rows
    ]


# --------------------------------------------------------------------------
# Students
# --------------------------------------------------------------------------
def get_student_by_fk(conn: sqlite3.Connection, fk: int):
    return conn.execute("SELECT * FROM students WHERE id = ?", (fk,)).fetchone()


def list_students_full(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        """
        SELECT s.id AS fk, s.student_id, s.name, s.created,
               (SELECT COUNT(*) FROM face_samples fs WHERE fs.student_fk = s.id) AS samples
        FROM students s
        ORDER BY s.name COLLATE NOCASE, s.student_id
        """
    ).fetchall()
    return [dict(r) for r in rows]


def create_student(conn: sqlite3.Connection, student_id: str, name: str) -> int:
    student_id = (student_id or "").strip()
    name = " ".join((name or "").split())
    if not STUDENT_ID_RE.match(student_id):
        raise StoreError("Student ID must be 2–20 characters: letters, numbers, dots, dashes or underscores.")
    if not (2 <= len(name) <= 80):
        raise StoreError("Full name must be between 2 and 80 characters.")
    existing = conn.execute(
        "SELECT id FROM students WHERE student_id = ? COLLATE NOCASE", (student_id,)
    ).fetchone()
    if existing:
        raise StoreError(f"Student ID “{student_id}” is already in use.", 409)
    cur = conn.execute(
        "INSERT INTO students (student_id, name, created) VALUES (?, ?, ?)",
        (student_id, name, now_iso()),
    )
    conn.commit()
    return cur.lastrowid


def update_student(conn: sqlite3.Connection, fk: int, student_id: str, name: str) -> None:
    student_id = (student_id or "").strip()
    name = " ".join((name or "").split())
    if not STUDENT_ID_RE.match(student_id):
        raise StoreError("Student ID must be 2–20 characters: letters, numbers, dots, dashes or underscores.")
    if not (2 <= len(name) <= 80):
        raise StoreError("Full name must be between 2 and 80 characters.")
    clash = conn.execute(
        "SELECT id FROM students WHERE student_id = ? COLLATE NOCASE AND id != ?", (student_id, fk)
    ).fetchone()
    if clash:
        raise StoreError(f"Student ID “{student_id}” is already in use.", 409)
    conn.execute("UPDATE students SET student_id = ?, name = ? WHERE id = ?", (student_id, name, fk))
    conn.commit()


def delete_student(conn: sqlite3.Connection, fk: int) -> None:
    conn.execute("DELETE FROM attendance_meta WHERE student_fk = ?", (fk,))
    conn.execute("DELETE FROM attendance WHERE student_fk = ?", (fk,))
    conn.execute("DELETE FROM face_samples WHERE student_fk = ?", (fk,))
    conn.execute("DELETE FROM students WHERE id = ?", (fk,))
    conn.commit()


# --------------------------------------------------------------------------
# Attendance raw reads
# --------------------------------------------------------------------------
def attendance_rows(
    conn: sqlite3.Connection, start: str, end: str, student_fk: int | None = None
) -> list[dict]:
    sql = """
        SELECT a.id, a.student_fk, a.date, a.time, s.student_id, s.name, s.created
        FROM attendance a JOIN students s ON s.id = a.student_fk
        WHERE a.date BETWEEN ? AND ?
    """
    params: list = [start, end]
    if student_fk is not None:
        sql += " AND a.student_fk = ?"
        params.append(student_fk)
    sql += " ORDER BY a.date, a.time"
    rows = conn.execute(sql, params).fetchall()
    return [dict(r) for r in rows]


def meta_rows(
    conn: sqlite3.Connection, start: str, end: str, student_fk: int | None = None
) -> dict[tuple[int, str], dict]:
    sql = """
        SELECT m.student_fk, m.date, m.status, m.note, m.marked_by, m.updated_at,
               u.display_name AS marked_by_name
        FROM attendance_meta m
        LEFT JOIN web_users u ON u.id = m.marked_by
        WHERE m.date BETWEEN ? AND ?
    """
    params: list = [start, end]
    if student_fk is not None:
        sql += " AND m.student_fk = ?"
        params.append(student_fk)
    rows = conn.execute(sql, params).fetchall()
    return {(r["student_fk"], r["date"]): dict(r) for r in rows}


def samples_by_student(conn: sqlite3.Connection) -> dict[int, int]:
    rows = conn.execute("SELECT student_fk, COUNT(*) AS c FROM face_samples GROUP BY student_fk").fetchall()
    return {r["student_fk"]: r["c"] for r in rows}


# --------------------------------------------------------------------------
# Attendance writes
# --------------------------------------------------------------------------
def set_attendance(
    conn: sqlite3.Connection,
    student_fk: int,
    date_str: str,
    status: str,
    note: str | None,
    user: dict,
) -> None:
    """Apply a manual attendance status for one student and date.

    ``status`` is one of present / late / leave / absent / reset.
    ``note`` = None keeps an existing note, "" clears it.
    """
    if status not in (*ATTENDANCE_STATUSES, "reset"):
        raise StoreError("Unknown attendance status.")
    ts = now_iso()
    existing_meta = conn.execute(
        "SELECT note FROM attendance_meta WHERE student_fk = ? AND date = ?", (student_fk, date_str)
    ).fetchone()
    if note is None:
        final_note = existing_meta["note"] if existing_meta else None
    else:
        final_note = note.strip()[:240] or None

    if status == "reset":
        conn.execute("DELETE FROM attendance WHERE student_fk = ? AND date = ?", (student_fk, date_str))
        conn.execute("DELETE FROM attendance_meta WHERE student_fk = ? AND date = ?", (student_fk, date_str))
        return

    if status in ("present", "late"):
        # A check-in row is required. Keep the original check-in time if the
        # student was already marked (e.g. by face recognition).
        time_str = now_dt().strftime("%H:%M:%S")
        conn.execute(
            "INSERT OR IGNORE INTO attendance (student_fk, date, time) VALUES (?, ?, ?)",
            (student_fk, date_str, time_str),
        )
    else:  # leave / absent -> no check-in row, so report.py stays truthful
        conn.execute("DELETE FROM attendance WHERE student_fk = ? AND date = ?", (student_fk, date_str))

    conn.execute(
        """
        INSERT INTO attendance_meta (student_fk, date, status, note, marked_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(student_fk, date) DO UPDATE SET
            status = excluded.status,
            note = excluded.note,
            marked_by = excluded.marked_by,
            updated_at = excluded.updated_at
        """,
        (student_fk, date_str, status, final_note, user["id"], ts),
    )


def set_attendance_bulk(
    conn: sqlite3.Connection,
    student_fks: list[int],
    date_str: str,
    status: str,
    note: str | None,
    user: dict,
) -> int:
    count = 0
    for fk in student_fks:
        set_attendance(conn, fk, date_str, status, note, user)
        count += 1
    conn.commit()
    return count
