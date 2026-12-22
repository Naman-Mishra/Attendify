"""Create a separate demo database so the full dashboard can be explored
without touching the real ``attendance.db``.

    python seed_demo.py              # rebuilds demo_attendance.db
    python seed_demo.py --db my.db   # custom path
    python app.py --demo             # seeds (if needed) and runs the dashboard

Demo logins:  PK Mishra / p.k.69  (administrator)   ·   priya / operator123  (operator)
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import random

import numpy as np
from werkzeug.security import generate_password_hash

import db as legacy_db
from webapp import store

NAMES = [
    "Aarav Sharma", "Aditi Verma", "Akash Patel", "Ananya Iyer", "Arjun Singh", "Bhavna Reddy",
    "Chirag Malhotra", "Deepika Nair", "Devansh Gupta", "Diya Kapoor", "Farhan Khan", "Gauri Deshmukh",
    "Harsh Vardhan", "Ishita Bose", "Jatin Sethi", "Kavya Menon", "Karan Chopra", "Kritika Joshi",
    "Lakshay Bhatia", "Meera Pillai", "Mohit Agarwal", "Nandini Rao", "Nikhil Saxena", "Ojas Kulkarni",
    "Pallavi Mishra", "Pranav Tiwari", "Priyanka Das", "Raghav Khanna", "Riya Chatterjee", "Rohan Mehta",
    "Sakshi Jain", "Sameer Qureshi", "Sanjana Kulkarni", "Shreya Ghosh", "Siddharth Rao", "Simran Kaur",
    "Tanvi Shah", "Tushar Yadav", "Uday Bansal", "Varun Dubey", "Vedika Sinha", "Yash Thakur",
]

LEAVE_NOTES = ["Medical leave", "Family function", "Approved leave", "Sports meet", "Fever – rest advised"]
LATE_NOTES = ["Bus delay", "Arrived late – informed", "Traffic on route"]


def _iso(d: dt.datetime) -> str:
    return d.isoformat(timespec="seconds")


def ensure_demo(db_path: str) -> bool:
    """Seed the demo database only when it has not been created yet."""
    if os.path.exists(db_path):
        try:
            conn = legacy_db.connect(db_path)
            store.ensure_schema(conn)
            users = store.count_users(conn)
            students = conn.execute("SELECT COUNT(*) FROM students").fetchone()[0]
            conn.close()
            if users > 0 and students > 0:
                return False
        except Exception:
            pass
    seed_demo(db_path)
    return True


def seed_demo(db_path: str) -> None:
    if os.path.exists(db_path):
        os.remove(db_path)
    conn = legacy_db.connect(db_path)
    store.ensure_schema(conn)
    rng = random.Random(20261222)
    np_rng = np.random.default_rng(42)

    now = dt.datetime.now()
    today = now.date()
    now_iso = _iso(now)
    sixty_days_ago = dt.datetime.combine(today - dt.timedelta(days=60), dt.time(9, 0, 0))

    # ---------------------------------------------------------------- users
    conn.execute(
        "INSERT INTO web_users (username, display_name, email, role, password_hash, active, created_at, last_login_at) "
        "VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
        ("PK Mishra", "PK Mishra", "pk@attendify.demo", "admin", generate_password_hash("p.k.69"), _iso(sixty_days_ago), now_iso),
    )
    admin_id = 1
    conn.execute(
        "INSERT INTO web_users (username, display_name, email, role, password_hash, active, created_at, last_login_at) "
        "VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
        ("priya", "Priya Nair", "priya@attendify.demo", "operator", generate_password_hash("operator123"),
         _iso(sixty_days_ago), _iso(dt.datetime.combine(today - dt.timedelta(days=1), dt.time(17, 40, 0)))),
    )
    operator_id = 2

    # ------------------------------------------------------------- settings
    store.save_settings(
        conn,
        {"org_name": "City Montessori School", "late_after": "09:15", "work_days": [1, 2, 3, 4, 5, 6], "attendance_target": 75.0},
    )

    # ------------------------------------------------------------- students
    students = []
    for i, name in enumerate(NAMES):
        sid = f"S{i + 1:03d}"
        cur = conn.execute(
            "INSERT INTO students (student_id, name, created) VALUES (?, ?, ?)",
            (sid, name, _iso(sixty_days_ago + dt.timedelta(minutes=i))),
        )
        fk = cur.lastrowid
        samples = 10 if i < 36 else 0  # the last six are not biometrically enrolled
        for _ in range(samples):
            vec = np_rng.normal(size=512).astype(np.float32)
            vec /= np.linalg.norm(vec)
            conn.execute("INSERT INTO face_samples (student_fk, embedding) VALUES (?, ?)", (fk, vec.tobytes()))
        students.append({"fk": fk, "student_id": sid, "name": name})

    # ------------------------------------------------- attendance baselines
    baselines = []
    for i in range(len(students)):
        if i < 34:
            baselines.append(rng.uniform(0.87, 0.98))
        elif i < 40:
            baselines.append(rng.uniform(0.55, 0.69))  # below the 75% target
        else:
            baselines.append(rng.uniform(0.76, 0.82))

    def add_checkin(fk, ds, time_str, manual_late=False, note=None, actor=None):
        conn.execute("INSERT OR IGNORE INTO attendance (student_fk, date, time) VALUES (?, ?, ?)", (fk, ds, time_str))
        if manual_late:
            stamp = dt.datetime.combine(dt.date.fromisoformat(ds), dt.time.fromisoformat(time_str)) + dt.timedelta(minutes=2)
            conn.execute(
                "INSERT OR REPLACE INTO attendance_meta (student_fk, date, status, note, marked_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (fk, ds, "late", note, actor, _iso(stamp)),
            )

    def add_exception(fk, ds, status, note, actor, stamp):
        conn.execute(
            "INSERT OR REPLACE INTO attendance_meta (student_fk, date, status, note, marked_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            (fk, ds, status, note, actor, stamp),
        )

    # --------------------------------------------------- past session days
    holidays = set()
    for offset in (47, 33, 19, 8):
        d = today - dt.timedelta(days=offset)
        if d.weekday() != 6 and d != today:
            holidays.add(d.isoformat())

    start_day = today - dt.timedelta(days=59)
    for offset in range(59, 0, -1):
        d = today - dt.timedelta(days=offset)
        ds = d.isoformat()
        if d.weekday() == 6 or ds in holidays:  # Sundays and holidays
            continue
        for i, st in enumerate(students):
            base = baselines[i]
            r = rng.random()
            if r < base:
                late = rng.random() < 0.13
                if late:
                    t = f"09:{rng.randint(16, 46):02d}:{rng.randint(0, 59):02d}"
                else:
                    t = f"08:{rng.randint(35, 59):02d}:{rng.randint(0, 59):02d}"
                if late and rng.random() < 0.22:
                    add_checkin(st["fk"], ds, t, manual_late=True, note=rng.choice(LATE_NOTES), actor=admin_id)
                else:
                    add_checkin(st["fk"], ds, t)
                    if not late and rng.random() < 0.015:
                        stamp = dt.datetime.combine(d, dt.time.fromisoformat(t)) + dt.timedelta(minutes=4)
                        add_exception(st["fk"], ds, "present", "Manual check-in at the front desk", admin_id, _iso(stamp))
            elif r < base + 0.035:
                actor = admin_id if rng.random() < 0.7 else operator_id
                stamp = dt.datetime.combine(d, dt.time(rng.randint(8, 10), rng.randint(0, 59), 0))
                add_exception(st["fk"], ds, "leave", rng.choice(LEAVE_NOTES), actor, _iso(stamp))
            # else: absent (no row)

    # ------------------------------------------------------------- today
    ds_today = today.isoformat()
    today_meta_log = []
    for i, st in enumerate(students):
        if i < 30:
            t = f"08:{rng.randint(34, 59):02d}:{rng.randint(0, 59):02d}"
            add_checkin(st["fk"], ds_today, t)
        elif i < 36:
            t = f"09:{rng.randint(16, 42):02d}:{rng.randint(0, 59):02d}"
            if i in (30, 33, 35):
                note = rng.choice(LATE_NOTES)
                add_checkin(st["fk"], ds_today, t, manual_late=True, note=note, actor=admin_id)
                today_meta_log.append((st, "late", note, admin_id))
            else:
                add_checkin(st["fk"], ds_today, t)
        elif i < 38:
            note = "Medical leave" if i == 36 else "Approved leave"
            stamp = dt.datetime.combine(today, dt.time(8, 40, 0)) + dt.timedelta(minutes=i)
            add_exception(st["fk"], ds_today, "leave", note, admin_id, _iso(stamp))
            today_meta_log.append((st, "leave", note, admin_id))
        elif i < 40:
            note = "No information received"
            stamp = dt.datetime.combine(today, dt.time(9, 30, 0)) + dt.timedelta(minutes=i)
            add_exception(st["fk"], ds_today, "absent", note, admin_id, _iso(stamp))
            today_meta_log.append((st, "absent", note, admin_id))
        # i == 40, 41 stay unmarked so the dashboard shows a live "not yet marked" state

    # ------------------------------------------------------------- activity
    def log(ts, user_id, actor, action, detail):
        conn.execute(
            "INSERT INTO activity_log (ts, user_id, actor, action, detail) VALUES (?, ?, ?, ?, ?)",
            (_iso(ts), user_id, actor, action, detail),
        )

    log(dt.datetime.combine(today - dt.timedelta(days=58), dt.time(9, 5)), admin_id, "PK Mishra", "auth.setup",
        "Created the administrator account and completed first-run setup.")
    log(dt.datetime.combine(today - dt.timedelta(days=58), dt.time(9, 12)), admin_id, "PK Mishra", "student.create",
        f"Added student {students[0]['name']} ({students[0]['student_id']}).")
    log(dt.datetime.combine(today - dt.timedelta(days=57), dt.time(10, 30)), admin_id, "PK Mishra", "user.create",
        "Created operator account “priya” (Priya Nair).")
    log(dt.datetime.combine(today - dt.timedelta(days=12), dt.time(9, 20)), admin_id, "PK Mishra", "settings.update",
        "Updated settings: attendance_target.")
    log(dt.datetime.combine(today - dt.timedelta(days=2), dt.time(8, 55)), operator_id, "Priya Nair", "auth.login",
        "Signed in to the dashboard.")
    log(dt.datetime.combine(today - dt.timedelta(days=1), dt.time(8, 52)), admin_id, "PK Mishra", "auth.login",
        "Signed in to the dashboard.")
    log(dt.datetime.combine(today, dt.time(8, 58)), admin_id, "PK Mishra", "terminal.recognize",
        "Started live face recognition (threshold 0.4, camera 0).")
    log(dt.datetime.combine(today, dt.time(9, 2)), admin_id, "PK Mishra", "attendance.bulk",
        f"Bulk marked 2 students as on leave for {ds_today}.")
    for st, status, note, actor in today_meta_log:
        if status == "late":
            stamp = dt.datetime.combine(today, dt.time(9, 20, 0)) + dt.timedelta(minutes=rng.randint(0, 20))
            label = "late"
        else:
            stamp = dt.datetime.combine(today, dt.time(9, 25, 0)) + dt.timedelta(minutes=rng.randint(0, 12))
            label = "on leave" if status == "leave" else "absent"
        log(stamp, actor, "PK Mishra", "attendance.mark",
            f"Marked {st['name']} ({st['student_id']}) as {label} for {ds_today}.")
    log(dt.datetime.combine(today, dt.time(9, 47)), admin_id, "PK Mishra", "report.export",
        f"Exported the attendance log ({(today - dt.timedelta(days=29)).isoformat()} → {ds_today}).")

    conn.commit()
    conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed the Attendify demo database.")
    parser.add_argument("--db", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "demo_attendance.db"))
    args = parser.parse_args()
    path = os.path.abspath(args.db)
    seed_demo(path)
    print(f"Demo database created at {path}")
    print("Logins: PK Mishra / p.k.69 (administrator) · priya / operator123 (operator)")
    print("Run:    python app.py --demo")


if __name__ == "__main__":
    main()
