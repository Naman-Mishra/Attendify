"""JSON API for the Attendify dashboard."""
from __future__ import annotations

import csv
import io
import json
import math

from flask import Blueprint, Response, current_app, g, jsonify, request

from . import services, store
from .auth import (
    admin_required,
    check_password,
    clear_failures,
    csrf_token,
    current_user,
    end_session,
    get_db,
    hash_password,
    is_throttled,
    login_required,
    public_user,
    record_failure,
    start_session,
    validate_password,
)

api = Blueprint("api", __name__, url_prefix="/api")

APP_VERSION = "2.0.0"
ATTENDANCE_LABELS = {"present": "present", "late": "late", "leave": "on leave", "absent": "absent", "reset": "cleared"}


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------
def ok(**data):
    return jsonify({"ok": True, **data})


def fail(message: str, status: int = 400, code: str | None = None):
    payload = {"ok": False, "error": message}
    if code:
        payload["code"] = code
    return jsonify(payload), status


def body() -> dict:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def add_days(date_str: str, days: int) -> str:
    import datetime as _dt

    return (_dt.date.fromisoformat(date_str) + _dt.timedelta(days=days)).isoformat()


def _int(value, field: str, lo: int, hi: int) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        raise store.StoreError(f"{field} must be a number.")
    if not (lo <= n <= hi):
        raise store.StoreError(f"{field} must be between {lo} and {hi}.")
    return n


def _float(value, field: str, lo: float, hi: float) -> float:
    try:
        n = float(value)
    except (TypeError, ValueError):
        raise store.StoreError(f"{field} must be a number.")
    if not (lo <= n <= hi):
        raise store.StoreError(f"{field} must be between {lo} and {hi}.")
    return n


def _user_payload(user: dict) -> dict:
    return {**user, "csrf": csrf_token()}


def _app_meta() -> dict:
    cfg = current_app.config
    term = current_app.extensions["terminal"]
    conn = get_db()
    settings = store.get_settings(conn)
    return {
        "demo": bool(cfg.get("DEMO")),
        "db_file": cfg["DB_PATH"].replace("\\", "/").split("/")[-1],
        "org_name": settings["org_name"],
        "version": APP_VERSION,
        "terminal": term.deps(),
    }


@api.errorhandler(store.StoreError)
def _handle_store_error(exc: store.StoreError):
    return fail(exc.message, exc.status)


# --------------------------------------------------------------------------
# Health & auth
# --------------------------------------------------------------------------
@api.get("/health")
def health():
    return ok(status="healthy", version=APP_VERSION)


@api.get("/auth/status")
def auth_status():
    conn = get_db()
    user = current_user()
    setup_required = store.count_users(conn) == 0
    payload = {
        "setup_required": setup_required,
        "authenticated": user is not None,
        "user": _user_payload(user) if user else None,
        "org_name": store.get_settings(conn)["org_name"],
        "demo": bool(current_app.config.get("DEMO")),
        "version": APP_VERSION,
    }
    if setup_required:
        payload["demo_credentials"] = current_app.config.get("DEMO_CREDENTIALS")
    return ok(**payload)


@api.post("/auth/setup")
def setup():
    conn = get_db()
    if store.count_users(conn) > 0:
        return fail("Setup has already been completed. Please sign in instead.", 403)
    data = body()
    username = str(data.get("username") or "").strip()
    display_name = str(data.get("display_name") or "").strip()
    email = str(data.get("email") or "").strip() or None
    password = str(data.get("password") or "")
    err = validate_password(password)
    if err:
        return fail(err, 400)
    if password != str(data.get("confirm_password") or password):
        return fail("The passwords do not match.", 400)
    user_id = store.create_user(conn, username, display_name, hash_password(password), "admin", email)
    row = store.get_user(conn, user_id)
    user = public_user(row)
    start_session(user, True)
    store.log_activity(conn, user, "auth.setup", "Created the administrator account and completed first-run setup.")
    store.touch_login(conn, user_id)
    row = store.get_user(conn, user_id)
    return ok(user=_user_payload(public_user(row)), setup_completed=True)


@api.post("/auth/login")
def login():
    conn = get_db()
    data = body()
    username = str(data.get("username") or "").strip()
    password = str(data.get("password") or "")
    if not username or not password:
        return fail("Enter your username and password.", 400)
    if is_throttled(username):
        return fail("Too many failed attempts. Please wait a few minutes and try again.", 429)
    row = store.get_user_by_username(conn, username)
    if not row or not check_password(password, row["password_hash"]):
        record_failure(username)
        return fail("Incorrect username or password.", 401)
    if not row["active"]:
        return fail("This account has been deactivated. Contact an administrator.", 403)
    clear_failures(username)
    user = public_user(row)
    start_session(user, bool(data.get("remember")))
    store.touch_login(conn, user["id"])
    store.log_activity(conn, user, "auth.login", "Signed in to the dashboard.")
    row = store.get_user(conn, user["id"])
    return ok(user=_user_payload(public_user(row)))


@api.post("/auth/logout")
def logout():
    user = current_user()
    if user:
        try:
            store.log_activity(get_db(), user, "auth.logout", "Signed out.")
        except Exception:
            pass
    end_session()
    return ok()


@api.get("/auth/me")
@login_required
def auth_me():
    return ok(user=_user_payload(current_user()))


@api.patch("/auth/profile")
@login_required
def update_profile():
    conn = get_db()
    data = body()
    fields = {k: data[k] for k in ("display_name", "email") if k in data}
    if not fields:
        return fail("Nothing to update.", 400)
    store.update_user(conn, g.user["id"], fields)
    store.log_activity(conn, g.user, "profile.update", "Updated their profile details.")
    row = store.get_user(conn, g.user["id"])
    return ok(user=_user_payload(public_user(row)))


@api.post("/auth/change-password")
@login_required
def change_password():
    conn = get_db()
    data = body()
    row = store.get_user(conn, g.user["id"])
    if not check_password(str(data.get("current_password") or ""), row["password_hash"]):
        return fail("Your current password is incorrect.", 400)
    new_password = str(data.get("new_password") or "")
    err = validate_password(new_password)
    if err:
        return fail(err, 400)
    if new_password != str(data.get("confirm_password") or new_password):
        return fail("The new passwords do not match.", 400)
    store.update_user(conn, g.user["id"], {"password_hash": hash_password(new_password)})
    store.log_activity(conn, g.user, "profile.password", "Changed their password.")
    return ok(message="Password updated.")


@api.get("/meta")
@login_required
def meta():
    return ok(**_app_meta())


# --------------------------------------------------------------------------
# Dashboard
# --------------------------------------------------------------------------
@api.get("/dashboard")
@login_required
def dashboard():
    conn = get_db()
    data = services.dashboard(conn, g.user)
    data["generated_at"] = store.now_iso()
    return ok(dashboard=data)


@api.get("/analytics/trends")
@login_required
def analytics_trends():
    mode = request.args.get("mode", "7d")
    return ok(trend=services.trends(get_db(), mode))


# --------------------------------------------------------------------------
# Students
# --------------------------------------------------------------------------
@api.get("/students")
@login_required
def students_list():
    conn = get_db()
    settings = store.get_settings(conn)
    today = store.today_str()
    day = services.day_detail(conn, today)
    month = services.analyze(conn, add_days(today, -29), today, settings, today)
    entries_by = {e["fk"]: e for e in day["entries"]}
    stats_by = {s["fk"]: s for s in month["students"]}
    target = settings["attendance_target"]

    items = []
    for s in store.list_students_full(conn):
        e = entries_by.get(s["fk"]) or {}
        st = stats_by.get(s["fk"], {})
        rate = st.get("rate")
        items.append(
            {
                "fk": s["fk"],
                "student_id": s["student_id"],
                "name": s["name"],
                "created": s["created"],
                "samples": s["samples"],
                "enrolled": s["samples"] > 0,
                "today_status": e.get("status", "absent"),
                "today_time": e.get("time"),
                "today_source": e.get("source"),
                "rate": rate,
                "sessions": st.get("sessions", 0),
                "present": st.get("present", 0),
                "late": st.get("late", 0),
                "leave": st.get("leave", 0),
                "absent": st.get("absent", 0),
                "attended": st.get("attended", 0),
                "low": rate is not None and rate < target,
            }
        )

    counts = {
        "all": len(items),
        "present": sum(1 for x in items if x["today_status"] == "present"),
        "late": sum(1 for x in items if x["today_status"] == "late"),
        "absent": sum(1 for x in items if x["today_status"] == "absent"),
        "leave": sum(1 for x in items if x["today_status"] == "leave"),
        "low": sum(1 for x in items if x["low"]),
        "no_face": sum(1 for x in items if not x["enrolled"]),
        "enrolled": sum(1 for x in items if x["enrolled"]),
    }

    q = (request.args.get("q") or "").strip().lower()
    flt = request.args.get("filter") or "all"
    if q:
        items = [x for x in items if q in x["name"].lower() or q in x["student_id"].lower()]
    if flt in ("present", "late", "absent", "leave"):
        items = [x for x in items if x["today_status"] == flt]
    elif flt == "low":
        items = [x for x in items if x["low"]]
    elif flt == "no_face":
        items = [x for x in items if not x["enrolled"]]
    elif flt == "enrolled":
        items = [x for x in items if x["enrolled"]]

    sort = request.args.get("sort") or "name"
    if sort == "rate_asc":
        items.sort(key=lambda x: (x["rate"] is None, x["rate"] if x["rate"] is not None else 0, x["name"].lower()))
    elif sort == "rate_desc":
        items.sort(key=lambda x: (x["rate"] is None, -(x["rate"] or 0), x["name"].lower()))
    elif sort == "absent_desc":
        items.sort(key=lambda x: (-x["absent"], x["name"].lower()))
    elif sort == "id":
        items.sort(key=lambda x: x["student_id"].lower())
    else:
        items.sort(key=lambda x: (x["name"].lower(), x["student_id"]))

    per_page = _int(request.args.get("per_page", 10), "per_page", 5, 100)
    total = len(items)
    pages = max(1, math.ceil(total / per_page))
    page = _int(request.args.get("page", 1), "page", 1, 100000)
    page = min(page, pages)
    start = (page - 1) * per_page
    page_items = items[start : start + per_page]

    return ok(
        items=page_items,
        total=total,
        page=page,
        per_page=per_page,
        pages=pages,
        counts=counts,
        filter=flt,
        q=q,
        sort=sort,
        target=target,
        date=today,
        is_future=False,
    )


@api.post("/students")
@login_required
def students_create():
    conn = get_db()
    data = body()
    fk = store.create_student(conn, str(data.get("student_id") or ""), str(data.get("name") or ""))
    student = store.get_student_by_fk(conn, fk)
    store.log_activity(conn, g.user, "student.create", f"Added student {student['name']} ({student['student_id']}).", fk)
    return ok(student={"fk": fk, "student_id": student["student_id"], "name": student["name"]}), 201


@api.get("/students/<int:fk>")
@login_required
def students_get(fk: int):
    data = services.student_detail(get_db(), fk)
    if not data:
        return fail("Student not found.", 404)
    return ok(student=data)


@api.patch("/students/<int:fk>")
@login_required
def students_update(fk: int):
    conn = get_db()
    student = store.get_student_by_fk(conn, fk)
    if not student:
        return fail("Student not found.", 404)
    data = body()
    new_sid = str(data.get("student_id", student["student_id"]) or "").strip()
    new_name = str(data.get("name", student["name"]) or "").strip()
    store.update_student(conn, fk, new_sid, new_name)
    changes = []
    if new_sid != student["student_id"]:
        changes.append(f"ID {student['student_id']} → {new_sid}")
    if new_name != student["name"]:
        changes.append(f"name {student['name']} → {new_name}")
    store.log_activity(
        conn, g.user, "student.update",
        f"Updated student {new_sid} ({new_name})" + (": " + ", ".join(changes) if changes else "."),
        fk,
    )
    updated = store.get_student_by_fk(conn, fk)
    return ok(student={"fk": fk, "student_id": updated["student_id"], "name": updated["name"]})


@api.delete("/students/<int:fk>")
@admin_required
def students_delete(fk: int):
    conn = get_db()
    student = store.get_student_by_fk(conn, fk)
    if not student:
        return fail("Student not found.", 404)
    samples = conn.execute("SELECT COUNT(*) FROM face_samples WHERE student_fk = ?", (fk,)).fetchone()[0]
    records = conn.execute("SELECT COUNT(*) FROM attendance WHERE student_fk = ?", (fk,)).fetchone()[0]
    store.delete_student(conn, fk)
    store.log_activity(
        conn, g.user, "student.delete",
        f"Deleted student {student['name']} ({student['student_id']}) with {records} attendance record(s) and {samples} face sample(s).",
    )
    return ok(message=f"{student['name']} was removed.")


# --------------------------------------------------------------------------
# Attendance
# --------------------------------------------------------------------------
@api.get("/attendance/day")
@login_required
def attendance_day():
    date = request.args.get("date") or store.today_str()
    try:
        data = services.day_detail(get_db(), date)
    except store.StoreError as exc:
        return fail(exc.message, exc.status)
    data["generated_at"] = store.now_iso()
    return ok(day=data)


@api.post("/attendance/mark")
@login_required
def attendance_mark():
    conn = get_db()
    data = body()
    date = store.parse_date(data.get("date") or store.today_str()).isoformat()
    if date > store.today_str():
        return fail("Future dates cannot be marked.", 400)
    status = str(data.get("status") or "")
    if status not in (*store.ATTENDANCE_STATUSES, "reset"):
        return fail("Choose a valid attendance status.", 400)
    fk = _int(data.get("student_fk"), "student_fk", 1, 10**12)
    student = store.get_student_by_fk(conn, fk)
    if not student:
        return fail("Student not found.", 404)
    note = data.get("note")
    if note is not None and not isinstance(note, str):
        return fail("Note must be text.", 400)
    if note is not None and len(note) > 240:
        return fail("Note must be 240 characters or fewer.", 400)
    store.set_attendance(conn, fk, date, status, note, g.user)
    conn.commit()
    label = ATTENDANCE_LABELS[status]
    store.log_activity(
        conn, g.user, f"attendance.{'reset' if status == 'reset' else 'mark'}",
        f"Marked {student['name']} ({student['student_id']}) as {label} for {date}.", fk,
    )
    day = services.day_detail(conn, date)
    entry = next((e for e in day["entries"] if e["fk"] == fk), None)
    return ok(entry=entry, summary=day["summary"], session_exists=day["session_exists"], date=date)


@api.post("/attendance/bulk")
@login_required
def attendance_bulk():
    conn = get_db()
    data = body()
    date = store.parse_date(data.get("date") or store.today_str()).isoformat()
    if date > store.today_str():
        return fail("Future dates cannot be marked.", 400)
    status = str(data.get("status") or "")
    if status not in (*store.ATTENDANCE_STATUSES, "reset"):
        return fail("Choose a valid attendance status.", 400)
    raw = data.get("student_fks")
    if not isinstance(raw, list) or not raw:
        return fail("Select at least one student.", 400)
    if len(raw) > 1000:
        return fail("Too many students selected at once.", 400)
    try:
        fks = sorted({int(x) for x in raw})
    except (TypeError, ValueError):
        return fail("Invalid student selection.", 400)
    note = data.get("note")
    if note is not None and not isinstance(note, str):
        return fail("Note must be text.", 400)
    if note is not None and len(note) > 240:
        return fail("Note must be 240 characters or fewer.", 400)
    existing = {
        r["id"] for r in conn.execute(
            f"SELECT id FROM students WHERE id IN ({','.join('?' * len(fks))})", fks
        ).fetchall()
    }
    valid = [fk for fk in fks if fk in existing]
    if not valid:
        return fail("None of the selected students exist.", 400)
    store.set_attendance_bulk(conn, valid, date, status, note, g.user)
    conn.commit()
    label = ATTENDANCE_LABELS[status]
    store.log_activity(
        conn, g.user, "attendance.bulk",
        f"Bulk marked {len(valid)} student{'s' if len(valid) != 1 else ''} as {label} for {date}.",
    )
    day = services.day_detail(conn, date)
    return ok(updated=len(valid), summary=day["summary"], session_exists=day["session_exists"], date=date)


@api.get("/attendance/calendar")
@login_required
def attendance_calendar():
    month = request.args.get("month") or store.today_str()[:7]
    try:
        data = services.calendar_month(get_db(), month)
    except store.StoreError as exc:
        return fail(exc.message, exc.status)
    return ok(calendar=data)


# --------------------------------------------------------------------------
# Analytics & reports
# --------------------------------------------------------------------------
@api.get("/analytics")
@login_required
def analytics():
    today = store.today_str()
    end = request.args.get("end") or today
    start = request.args.get("start") or add_days(end, -29)
    try:
        data = services.analytics(get_db(), start, end)
    except store.StoreError as exc:
        return fail(exc.message, exc.status)
    return ok(analytics=data)


def _csv_cell(value) -> str:
    text = "" if value is None else str(value)
    if text and text[0] in ("=", "+", "-", "@"):
        return "'" + text
    return text


def _csv_response(filename: str, header: list[str], rows: list[list]) -> Response:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(header)
    for row in rows:
        writer.writerow([_csv_cell(v) for v in row])
    payload = "\ufeff" + buf.getvalue()  # BOM so Excel opens UTF-8 correctly
    resp = Response(payload, mimetype="text/csv; charset=utf-8")
    resp.headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    resp.headers["Cache-Control"] = "no-store"
    return resp


@api.get("/reports/export")
@login_required
def reports_export():
    conn = get_db()
    today = store.today_str()
    kind = request.args.get("type", "log")
    end = request.args.get("end") or today
    start = request.args.get("start") or add_days(end, -29)
    try:
        s = store.parse_date(start)
        e = store.parse_date(end)
    except store.StoreError as exc:
        return fail(exc.message, exc.status)
    if s > e:
        return fail("The start date must be on or before the end date.", 400)
    if (e - s).days > 366:
        return fail("Select a range of up to 366 days.", 400)
    start, end = s.isoformat(), e.isoformat()

    if kind == "log":
        events = services.recent_attendance(conn, limit=2_000_000, start=start, end=end)
        events.sort(key=lambda x: (x["date"], x["time"] or "99:99:99", x["name"].lower()))
        rows = [
            [ev["student_id"], ev["name"], ev["date"], ev["time"] or "", ev["status"], ev["note"] or "",
             ev["source"] or "", ev["marked_by_name"] or ""]
            for ev in events
        ]
        filename = f"attendify-attendance-log-{start}-to-{end}.csv"
        header = ["student_id", "name", "date", "time", "status", "note", "source", "marked_by"]
        store.log_activity(conn, g.user, "report.export", f"Exported the attendance log ({start} → {end}).")
        return _csv_response(filename, header, rows)

    if kind == "register":
        res = services.analyze(conn, start, end)
        rows = []
        for d in res["days"]:
            if not d["session"]:
                continue
            detail = services.day_detail(conn, d["date"])
            for ent in detail["entries"]:
                rows.append(
                    [d["date"], ent["student_id"], ent["name"], ent["status"], ent["time"] or "",
                     ent["note"] or "", ent["source"] or "", ent["marked_by_name"] or ""]
                )
        filename = f"attendify-daily-register-{start}-to-{end}.csv"
        header = ["date", "student_id", "name", "status", "time", "note", "source", "marked_by"]
        store.log_activity(conn, g.user, "report.export", f"Exported the daily register ({start} → {end}).")
        return _csv_response(filename, header, rows)

    if kind == "summary":
        res = services.analyze(conn, start, end)
        rows = [
            [x["student_id"], x["name"], x["sessions"], x["present"], x["late"], x["leave"], x["absent"],
             "" if x["rate"] is None else f"{x['rate']:.1f}"]
            for x in sorted(res["students"], key=lambda x: x["name"].lower())
        ]
        filename = f"attendify-student-summary-{start}-to-{end}.csv"
        header = ["student_id", "name", "session_days", "present", "late", "leave", "absent", "attendance_percent"]
        store.log_activity(conn, g.user, "report.export", f"Exported the student summary ({start} → {end}).")
        return _csv_response(filename, header, rows)

    if kind == "json":
        data = services.analytics(conn, start, end)
        payload = json.dumps(data, indent=2, ensure_ascii=False)
        filename = f"attendify-analytics-{start}-to-{end}.json"
        resp = Response(payload, mimetype="application/json; charset=utf-8")
        resp.headers["Content-Disposition"] = f'attachment; filename="{filename}"'
        resp.headers["Cache-Control"] = "no-store"
        store.log_activity(conn, g.user, "report.export", f"Exported analytics data as JSON ({start} → {end}).")
        return resp

    return fail("Unknown export type.", 400)


@api.get("/activity")
@login_required
def activity():
    limit = _int(request.args.get("limit", 25), "limit", 1, 100)
    offset = _int(request.args.get("offset", 0), "offset", 0, 100000)
    action = request.args.get("action") or "all"
    if action not in ("all", "attendance", "student", "auth", "report", "settings", "user", "terminal", "profile"):
        action = "all"
    total, items = store.list_activity(get_db(), limit=limit, offset=offset, action=action)
    return ok(items=items, total=total, limit=limit, offset=offset)


# --------------------------------------------------------------------------
# Settings
# --------------------------------------------------------------------------
@api.get("/settings")
@login_required
def settings_get():
    conn = get_db()
    return ok(settings=store.get_settings(conn), meta=_app_meta())


@api.put("/settings")
@admin_required
def settings_put():
    conn = get_db()
    data = body()
    clean = store.validate_settings(data)
    if not clean:
        return fail("Nothing to update.", 400)
    before = store.get_settings(conn)
    store.save_settings(conn, clean)
    after = store.get_settings(conn)
    changed = [k for k in clean if before.get(k) != after.get(k)]
    if changed:
        store.log_activity(conn, g.user, "settings.update", "Updated settings: " + ", ".join(changed) + ".")
    return ok(settings=after, changed=changed)


# --------------------------------------------------------------------------
# Users (admin)
# --------------------------------------------------------------------------
@api.get("/users")
@admin_required
def users_list():
    return ok(items=store.list_users(get_db()))


@api.post("/users")
@admin_required
def users_create():
    conn = get_db()
    data = body()
    password = str(data.get("password") or "")
    err = validate_password(password)
    if err:
        return fail(err, 400)
    uid = store.create_user(
        conn,
        str(data.get("username") or ""),
        str(data.get("display_name") or ""),
        hash_password(password),
        str(data.get("role") or "operator"),
        str(data.get("email") or "").strip() or None,
    )
    row = store.get_user(conn, uid)
    store.log_activity(conn, g.user, "user.create", f"Created {row['role']} account “{row['username']}” ({row['display_name']}).")
    return ok(user=public_user(row)), 201


@api.patch("/users/<int:user_id>")
@admin_required
def users_update(user_id: int):
    conn = get_db()
    target = store.get_user(conn, user_id)
    if not target:
        return fail("User not found.", 404)
    data = body()
    fields = {}
    for key in ("display_name", "email", "role"):
        if key in data:
            fields[key] = data[key]
    if "active" in data:
        fields["active"] = bool(data["active"])

    new_role = fields.get("role", target["role"])
    new_active = fields.get("active", bool(target["active"]))
    if user_id == g.user["id"] and (new_role != "admin" or not new_active):
        return fail("You can't deactivate or demote your own account.", 400)
    if target["role"] == "admin" and target["active"] and (new_role != "admin" or not new_active):
        active_admins = conn.execute(
            "SELECT COUNT(*) FROM web_users WHERE role = 'admin' AND active = 1 AND id != ?", (user_id,)
        ).fetchone()[0]
        if active_admins == 0:
            return fail("At least one active administrator is required.", 400)

    password = data.get("password")
    if password:
        err = validate_password(str(password))
        if err:
            return fail(err, 400)
        fields["password_hash"] = hash_password(str(password))

    if not fields:
        return fail("Nothing to update.", 400)
    store.update_user(conn, user_id, fields)
    changes = [k for k in ("display_name", "email", "role", "active") if k in fields]
    if password:
        changes.append("password")
    store.log_activity(
        conn, g.user, "user.update",
        f"Updated account “{target['username']}” ({', '.join(changes)}).",
    )
    row = store.get_user(conn, user_id)
    return ok(user=public_user(row))


@api.delete("/users/<int:user_id>")
@admin_required
def users_delete(user_id: int):
    conn = get_db()
    target = store.get_user(conn, user_id)
    if not target:
        return fail("User not found.", 404)
    if user_id == g.user["id"]:
        return fail("You can't delete your own account.", 400)
    if target["role"] == "admin" and target["active"]:
        active_admins = conn.execute(
            "SELECT COUNT(*) FROM web_users WHERE role = 'admin' AND active = 1 AND id != ?", (user_id,)
        ).fetchone()[0]
        if active_admins == 0:
            return fail("At least one active administrator is required.", 400)
    store.delete_user(conn, user_id)
    store.log_activity(conn, g.user, "user.delete", f"Deleted account “{target['username']}” ({target['display_name']}).")
    return ok(message=f"Account “{target['username']}” was deleted.")


# --------------------------------------------------------------------------
# Face terminal (runs the original CLI scripts)
# --------------------------------------------------------------------------
@api.get("/terminal/status")
@login_required
def terminal_status():
    term = current_app.extensions["terminal"]
    return ok(jobs=term.list_jobs(), deps=term.deps(), ready=term.ready())


@api.post("/terminal/enroll")
@login_required
def terminal_enroll():
    conn = get_db()
    term = current_app.extensions["terminal"]
    data = body()
    fk = _int(data.get("student_fk"), "student_fk", 1, 10**12)
    student = store.get_student_by_fk(conn, fk)
    if not student:
        return fail("Student not found.", 404)
    samples = _int(data.get("samples", 10), "samples", 1, 10)
    camera = _int(data.get("camera", 0), "camera", 0, 9)
    if not term.ready():
        return fail(
            "The face recognition runtime (OpenCV + InsightFace) is not installed in the Python environment running this dashboard. "
            "Start the dashboard from your AI environment, or run the printed command in a terminal.",
            400, code="terminal_unavailable",
        )
    try:
        job = term.start_enroll({"fk": fk, "student_id": student["student_id"], "name": student["name"]}, samples, camera)
    except RuntimeError as exc:
        return fail(str(exc), 409)
    store.log_activity(conn, g.user, "terminal.enroll", f"Started face enrollment for {student['name']} ({student['student_id']}), {samples} samples.", fk)
    return ok(job=job), 201


@api.post("/terminal/recognize")
@login_required
def terminal_recognize():
    conn = get_db()
    term = current_app.extensions["terminal"]
    data = body()
    threshold = _float(data.get("threshold", 0.4), "threshold", 0.2, 0.8)
    camera = _int(data.get("camera", 0), "camera", 0, 9)
    det = _int(data.get("det", 640), "det", 160, 1280)
    every = _int(data.get("every", 1), "every", 1, 10)
    if not term.ready():
        return fail(
            "The face recognition runtime (OpenCV + InsightFace) is not installed in the Python environment running this dashboard. "
            "Start the dashboard from your AI environment, or run the printed command in a terminal.",
            400, code="terminal_unavailable",
        )
    try:
        job = term.start_recognize(threshold, camera, det, every)
    except RuntimeError as exc:
        return fail(str(exc), 409)
    store.log_activity(conn, g.user, "terminal.recognize", f"Started live face recognition (threshold {threshold:g}, camera {camera}).")
    return ok(job=job), 201


@api.post("/terminal/jobs/<int:job_id>/stop")
@login_required
def terminal_stop(job_id: int):
    term = current_app.extensions["terminal"]
    job = term.stop(job_id)
    if not job:
        return fail("Job not found.", 404)
    store.log_activity(get_db(), g.user, "terminal.stop", f"Stopped terminal job: {job['label']}.")
    return ok(job=job)


@api.get("/terminal/jobs/<int:job_id>")
@login_required
def terminal_job(job_id: int):
    term = current_app.extensions["terminal"]
    since = request.args.get("since")
    try:
        since_n = int(since) if since is not None else None
    except ValueError:
        since_n = None
    job = term.get_job(job_id, since_n)
    if not job:
        return fail("Job not found. Terminal jobs are kept in memory and reset when the server restarts.", 404)
    return ok(job=job)
