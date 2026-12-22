"""
Database layer: students, their face embeddings, and attendance records.

Uses SQLite so there is zero setup. Embeddings (512-dim float vectors from
InsightFace) are stored as BLOBs. All access goes through the functions here.
"""
import os
import sqlite3
import datetime
import numpy as np

DEFAULT_DB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "attendance.db")


def connect(db_path: str = DEFAULT_DB) -> sqlite3.Connection:
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    _init(conn)
    return conn


def _init(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS students (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id TEXT UNIQUE NOT NULL,
            name      TEXT NOT NULL,
            created   TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS face_samples (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            student_fk INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
            embedding  BLOB NOT NULL
        );

        CREATE TABLE IF NOT EXISTS attendance (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            student_fk INTEGER NOT NULL REFERENCES students(id),
            date       TEXT NOT NULL,          -- YYYY-MM-DD
            time       TEXT NOT NULL,          -- HH:MM:SS
            UNIQUE(student_fk, date)           -- one record per student per day
        );
        """
    )
    conn.commit()


# ---------------------------------------------------------------- students --
def add_student(conn, student_id: str, name: str) -> int:
    """Insert a student (or return existing) and return its internal row id."""
    cur = conn.execute(
        "INSERT OR IGNORE INTO students (student_id, name, created) VALUES (?, ?, ?)",
        (student_id.strip(), name.strip(), datetime.datetime.now().isoformat(timespec="seconds")),
    )
    conn.commit()
    if cur.lastrowid and cur.rowcount:
        return cur.lastrowid
    row = conn.execute("SELECT id FROM students WHERE student_id = ?", (student_id.strip(),)).fetchone()
    return row["id"]


def get_student(conn, student_id: str):
    return conn.execute("SELECT * FROM students WHERE student_id = ?", (student_id.strip(),)).fetchone()


def list_students(conn):
    return conn.execute("SELECT * FROM students ORDER BY name").fetchall()


def add_face_sample(conn, student_fk: int, embedding: np.ndarray) -> None:
    conn.execute(
        "INSERT INTO face_samples (student_fk, embedding) VALUES (?, ?)",
        (student_fk, np.asarray(embedding, dtype=np.float32).tobytes()),
    )
    conn.commit()


def load_known_faces(conn):
    """
    Return (embeddings [N,512] float32, labels, student_fks) for all samples.
    Labels are the human-readable student_id.
    """
    rows = conn.execute(
        """
        SELECT s.id AS fk, s.student_id AS sid, fs.embedding AS emb
        FROM face_samples fs JOIN students s ON s.id = fs.student_fk
        """
    ).fetchall()
    if not rows:
        return None, [], []
    embs = np.stack([np.frombuffer(r["emb"], dtype=np.float32) for r in rows])
    labels = [r["sid"] for r in rows]
    fks = [r["fk"] for r in rows]
    return embs, labels, fks


# -------------------------------------------------------------- attendance --
def mark_attendance(conn, student_fk: int) -> bool:
    """
    Mark attendance for today. Returns True if a NEW record was created,
    False if the student was already marked today.
    """
    today = datetime.date.today().isoformat()
    now = datetime.datetime.now().strftime("%H:%M:%S")
    cur = conn.execute(
        "INSERT OR IGNORE INTO attendance (student_fk, date, time) VALUES (?, ?, ?)",
        (student_fk, today, now),
    )
    conn.commit()
    return cur.rowcount > 0


def get_attendance_for_date(conn, date: str | None = None):
    date = date or datetime.date.today().isoformat()
    return conn.execute(
        """
        SELECT s.student_id, s.name, a.date, a.time
        FROM attendance a JOIN students s ON s.id = a.student_fk
        WHERE a.date = ?
        ORDER BY a.time
        """,
        (date,),
    ).fetchall()
