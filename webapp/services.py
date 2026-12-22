"""Attendance rules and analytics for the Attendify web dashboard.

Everything here is derived from the real tables in ``attendance.db``:

* a row in ``attendance`` means the student checked in (face terminal or manual)
* ``attendance_meta`` holds explicit overrides (present / late / leave / absent),
  notes and who marked them
* a student with neither on a session day is **absent**
* a day only counts as a "session day" when at least one record exists for it

That last rule is what makes attendance percentages meaningful for a system
where attendance is only taken when the face terminal or an admin marks it.
"""
from __future__ import annotations

import calendar as _calendar
import datetime as _dt

from . import store

STATUSES = ("present", "late", "leave", "absent")


def _r1(value: float) -> float:
    return round(value + 1e-9, 1)


def _add_days(date_str: str, days: int) -> str:
    return (_dt.date.fromisoformat(date_str) + _dt.timedelta(days=days)).isoformat()


def _month_bounds(month_str: str) -> tuple[_dt.date, _dt.date]:
    try:
        year, month = [int(x) for x in month_str.split("-")]
        first = _dt.date(year, month, 1)
    except Exception:
        raise store.StoreError("Invalid month. Use the YYYY-MM format.")
    last = _dt.date(year, month, _calendar.monthrange(year, month)[1])
    return first, last


def effective_status(row_time: str | None, meta_status: str | None, late_after: str) -> str:
    """Resolve the displayed status for a student on a past/today date."""
    if meta_status in ("leave", "absent"):
        return meta_status
    if row_time:
        if meta_status in ("present", "late"):
            return meta_status
        return "late" if row_time[:5] > late_after else "present"
    return "absent"


# --------------------------------------------------------------------------
# Day building blocks
# --------------------------------------------------------------------------
def _entry(student: dict, date_str: str, row: dict | None, meta: dict | None, settings: dict, is_future: bool) -> dict:
    if is_future:
        return {
            "fk": student["fk"],
            "student_id": student["student_id"],
            "name": student["name"],
            "date": date_str,
            "status": "upcoming",
            "time": None,
            "auto_late": False,
            "source": None,
            "note": None,
            "marked_by_name": None,
            "updated_at": None,
        }
    meta_status = meta["status"] if meta else None
    row_time = row["time"] if row else None
    status = effective_status(row_time, meta_status, settings["late_after"])
    auto_late = bool(row_time and status == "late" and meta_status not in ("late", "present"))
    if meta and meta.get("marked_by"):
        source = "manual"
    elif row:
        source = "face"
    elif meta:
        source = "manual"
    else:
        source = None
    return {
        "fk": student["fk"],
        "student_id": student["student_id"],
        "name": student["name"],
        "date": date_str,
        "status": status,
        "time": row_time,
        "auto_late": auto_late,
        "source": source,
        "note": meta["note"] if meta else None,
        "marked_by_name": meta.get("marked_by_name") if meta else None,
        "updated_at": meta["updated_at"] if meta else None,
    }


def _build_entries(students, date_str, att_by, meta, settings, today) -> list[dict]:
    is_future = date_str > today
    entries = []
    for s in students:
        if s["created"][:10] > date_str:
            continue  # not enrolled yet on that date
        row = att_by.get((s["fk"], date_str))
        m = meta.get((s["fk"], date_str))
        entries.append(_entry(s, date_str, row, m, settings, is_future))
    entries.sort(key=lambda e: (e["name"].lower(), e["student_id"]))
    return entries


def _summarize(entries: list[dict], date_str: str, today: str) -> dict:
    is_future = date_str > today
    counts = {k: 0 for k in STATUSES}
    if not is_future:
        for e in entries:
            if e["status"] in counts:
                counts[e["status"]] += 1
    total = len(entries)
    attended = counts["present"] + counts["late"]
    denom = total - counts["leave"]
    rate = _r1(attended / denom * 100) if denom > 0 else 0.0
    return {
        "date": date_str,
        "weekday": store.js_weekday(_dt.date.fromisoformat(date_str)),
        "future": is_future,
        "total": total,
        "present": counts["present"],
        "late": counts["late"],
        "leave": counts["leave"],
        "absent": counts["absent"],
        "attended": attended,
        "marked": counts["present"] + counts["late"] + counts["leave"],
        "rate": rate,
    }


def day_detail(conn, date_str: str) -> dict:
    """Full per-student attendance for one date (used by the Attendance page)."""
    d = store.parse_date(date_str)
    date_str = d.isoformat()
    settings = store.get_settings(conn)
    today = store.today_str()
    students = store.list_students_full(conn)
    att = store.attendance_rows(conn, date_str, date_str)
    meta = store.meta_rows(conn, date_str, date_str)
    att_by = {(r["student_fk"], r["date"]): r for r in att}
    entries = _build_entries(students, date_str, att_by, meta, settings, today)
    summary = _summarize(entries, date_str, today)
    return {
        "date": date_str,
        "today": today,
        "is_today": date_str == today,
        "is_future": date_str > today,
        "session_exists": bool(att or meta),
        "late_after": settings["late_after"],
        "target": settings["attendance_target"],
        "summary": summary,
        "entries": entries,
    }


# --------------------------------------------------------------------------
# Range analysis
# --------------------------------------------------------------------------
def analyze(conn, start: str, end: str, settings: dict | None = None, today: str | None = None) -> dict:
    settings = settings or store.get_settings(conn)
    today = today or store.today_str()
    s = store.parse_date(start)
    e = store.parse_date(end)
    if s > e:
        raise store.StoreError("The start date must be on or before the end date.")
    if (e - s).days > 3700:
        raise store.StoreError("The selected range is too large.")
    students = store.list_students_full(conn)
    att = store.attendance_rows(conn, s.isoformat(), e.isoformat())
    meta = store.meta_rows(conn, s.isoformat(), e.isoformat())
    return _analyze(students, att, meta, s, e, settings, today)


def _analyze(students, att, meta, s: _dt.date, e: _dt.date, settings: dict, today: str) -> dict:
    att_by = {(r["student_fk"], r["date"]): r for r in att}
    session_set = {d for (_, d) in att_by} | {d for (_, d) in meta if d <= today}
    per = {
        st["fk"]: {"present": 0, "late": 0, "leave": 0, "absent": 0, "sessions": 0, "attended": 0}
        for st in students
    }
    days = []
    d = s
    while d <= e:
        ds = d.isoformat()
        is_future = ds > today
        if is_future:
            entries = _build_entries(students, ds, att_by, meta, settings, today)
            summary = _summarize(entries, ds, today)
            summary["session"] = False
            summary["rate"] = None
            days.append(summary)
            d += _dt.timedelta(days=1)
            continue

        entries = _build_entries(students, ds, att_by, meta, settings, today)
        session = ds in session_set
        summary = _summarize(entries, ds, today)
        summary["session"] = session
        if session:
            for ent in entries:
                p = per[ent["fk"]]
                st = ent["status"]
                if st in ("present", "late", "leave"):
                    p[st] += 1
                    p["sessions"] += 1
                    if st in ("present", "late"):
                        p["attended"] += 1
                else:
                    p["absent"] += 1
                    p["sessions"] += 1
        elif ds != today:
            # No attendance was taken that day – don't count it as absent.
            summary.update({"present": 0, "late": 0, "leave": 0, "absent": 0, "attended": 0, "marked": 0, "rate": None})
        days.append(summary)
        d += _dt.timedelta(days=1)

    student_stats = []
    for st in students:
        p = per[st["fk"]]
        denom = p["sessions"] - p["leave"]
        rate = _r1(p["attended"] / denom * 100) if denom > 0 else None
        student_stats.append(
            {
                "fk": st["fk"],
                "student_id": st["student_id"],
                "name": st["name"],
                "created": st["created"],
                "samples": st["samples"],
                "present": p["present"],
                "late": p["late"],
                "leave": p["leave"],
                "absent": p["absent"],
                "sessions": p["sessions"],
                "attended": p["attended"],
                "rate": rate,
            }
        )

    session_days = [x for x in days if x["session"]]
    possible = sum(x["total"] for x in session_days)
    leave = sum(x["leave"] for x in session_days)
    attended = sum(x["attended"] for x in session_days)
    denom = possible - leave
    totals = {
        "sessions": len(session_days),
        "possible": possible,
        "present": sum(x["present"] for x in session_days),
        "late": sum(x["late"] for x in session_days),
        "leave": leave,
        "absent": sum(x["absent"] for x in session_days),
        "attended": attended,
        "checkins": attended,
        "rate": _r1(attended / denom * 100) if denom > 0 else None,
    }
    return {"start": s.isoformat(), "end": e.isoformat(), "days": days, "students": student_stats, "totals": totals}


# --------------------------------------------------------------------------
# Recent activity feed
# --------------------------------------------------------------------------
def recent_attendance(conn, limit: int = 8, start: str = "1970-01-01", end: str | None = None, student_fk: int | None = None) -> list[dict]:
    today = store.today_str()
    end = end or today
    att = store.attendance_rows(conn, start, end, student_fk)
    meta = store.meta_rows(conn, start, end, student_fk)
    settings = store.get_settings(conn)
    students = {s["fk"]: s for s in store.list_students_full(conn)}
    events = []
    for r in att:
        key = (r["student_fk"], r["date"])
        m = meta.pop(key, None)
        ms = m["status"] if m else None
        status = effective_status(r["time"], ms, settings["late_after"])
        auto_late = status == "late" and ms not in ("late", "present")
        events.append(
            {
                "fk": r["student_fk"],
                "student_id": r["student_id"],
                "name": r["name"],
                "date": r["date"],
                "time": r["time"],
                "status": status,
                "auto_late": auto_late,
                "source": "manual" if m and m.get("marked_by") else ("face" if not m else "manual"),
                "marked_by_name": m.get("marked_by_name") if m else None,
                "note": m["note"] if m else None,
                "updated_at": m["updated_at"] if m else f"{r['date']}T{r['time']}",
                "sort_ts": m["updated_at"] if m else f"{r['date']}T{r['time']}",
            }
        )
    for (fk, date), m in meta.items():
        if m["status"] not in ("leave", "absent"):
            continue
        st = students.get(fk)
        if not st:
            continue
        events.append(
            {
                "fk": fk,
                "student_id": st["student_id"],
                "name": st["name"],
                "date": date,
                "time": None,
                "status": m["status"],
                "auto_late": False,
                "source": "manual",
                "marked_by_name": m.get("marked_by_name"),
                "note": m["note"],
                "updated_at": m["updated_at"],
                "sort_ts": m["updated_at"],
            }
        )
    events.sort(key=lambda x: x["sort_ts"], reverse=True)
    return events[:limit]


# --------------------------------------------------------------------------
# Dashboard
# --------------------------------------------------------------------------
def dashboard(conn, user=None) -> dict:
    settings = store.get_settings(conn)
    today = store.today_str()
    students = store.list_students_full(conn)
    total_students = len(students)
    not_enrolled = sum(1 for s in students if s["samples"] == 0)

    month = analyze(conn, _add_days(today, -29), today, settings, today)
    long = analyze(conn, _add_days(today, -59), today, settings, today)
    today_summary = month["days"][-1]

    prev = next((d for d in reversed(long["days"][:-1]) if d["session"]), None)
    if prev:
        deltas = {
            "has_previous": True,
            "previous_date": prev["date"],
            "rate": _r1((today_summary["rate"] or 0) - (prev["rate"] or 0)),
            "present": today_summary["present"] - prev["present"],
            "late": today_summary["late"] - prev["late"],
            "absent": today_summary["absent"] - prev["absent"],
        }
    else:
        deltas = {"has_previous": False}

    # 7-day trend points
    trend7 = []
    for d in month["days"][-7:]:
        trend7.append(
            {
                "key": d["date"],
                "rate": d["rate"] if (d["session"] or d["date"] == today) else None,
                "present": d["present"],
                "late": d["late"],
                "leave": d["leave"],
                "absent": d["absent"],
                "total": d["total"],
                "session": d["session"],
            }
        )

    # Last 7 session days (today always included)
    candidates = [d for d in month["days"] if d["session"]]
    if not today_summary["session"]:
        candidates.append(today_summary)
    week_bars = [
        {
            "key": d["date"],
            "present": d["present"],
            "late": d["late"],
            "leave": d["leave"],
            "absent": d["absent"],
            "total": d["total"],
            "rate": d["rate"],
            "session": d["session"],
        }
        for d in candidates[-7:]
    ]

    # Today's per-student entries for statuses
    att_today = store.attendance_rows(conn, today, today)
    meta_today = store.meta_rows(conn, today, today)
    att_by = {(r["student_fk"], r["date"]): r for r in att_today}
    today_entries = _build_entries(students, today, att_by, meta_today, settings, today)
    status_by_fk = {e["fk"]: e["status"] for e in today_entries}
    unmarked = sum(1 for e in today_entries if e["status"] == "absent" and e["source"] is None)

    # Watchlist (last 30 days, lowest attendance first)
    stats = month["students"]
    min_sessions = 3 if any(s["sessions"] >= 3 for s in stats) else 1
    watch = [
        {**s, "today_status": status_by_fk.get(s["fk"], "absent")}
        for s in stats
        if s["rate"] is not None and s["sessions"] >= min_sessions and s["rate"] < settings["attendance_target"]
    ]
    watch.sort(key=lambda s: (s["rate"], -s["absent"]))
    watchlist = watch[:5]

    low_count = len(watch)
    alerts = _build_alerts(
        total_students,
        not_enrolled,
        low_count,
        today_summary,
        unmarked,
        settings,
        has_any_attendance=long["totals"]["sessions"] > 0,
    )

    distribution = [
        {"key": "present", "label": "Present", "value": today_summary["present"]},
        {"key": "late", "label": "Late", "value": today_summary["late"]},
        {"key": "leave", "label": "On leave", "value": today_summary["leave"]},
        {"key": "absent", "label": "Absent", "value": today_summary["absent"]},
    ]

    return {
        "today": today,
        "org_name": settings["org_name"],
        "late_after": settings["late_after"],
        "target": settings["attendance_target"],
        "work_days": settings["work_days"],
        "summary": {
            "total_students": total_students,
            "present": today_summary["present"],
            "late": today_summary["late"],
            "leave": today_summary["leave"],
            "absent": today_summary["absent"],
            "attended": today_summary["attended"],
            "marked": today_summary["marked"],
            "unmarked": unmarked,
            "rate": today_summary["rate"] or 0.0,
            "session_exists": today_summary["session"],
            "not_enrolled": not_enrolled,
            "enrolled": total_students - not_enrolled,
        },
        "deltas": deltas,
        "trend": trend7,
        "week_bars": week_bars,
        "distribution": distribution,
        "recent": recent_attendance(conn, limit=7, start=_add_days(today, -45)),
        "alerts": alerts,
        "watchlist": watchlist,
        "has_any_attendance": long["totals"]["sessions"] > 0,
        "month_totals": month["totals"],
    }


def _build_alerts(total_students, not_enrolled, low_count, today_summary, unmarked, settings, has_any_attendance) -> list[dict]:
    alerts = []
    present_today = today_summary["present"] + today_summary["late"] + today_summary["leave"]
    if total_students > 0 and present_today == 0:
        alerts.append(
            {
                "id": "no-attendance-today",
                "level": "warning",
                "title": "No attendance recorded today",
                "message": "Start the face terminal or mark students manually to begin today's session.",
                "action": "Open attendance",
                "link": "/attendance",
            }
        )
    if total_students > 0 and not_enrolled > 0:
        alerts.append(
            {
                "id": "not-enrolled",
                "level": "info",
                "title": f"{not_enrolled} student{'s' if not_enrolled != 1 else ''} not enrolled for face recognition",
                "message": "Capture face samples from the Face Terminal so their attendance can be marked automatically.",
                "action": "Review students",
                "link": "/students?filter=no_face",
            }
        )
    if low_count > 0:
        alerts.append(
            {
                "id": "below-target",
                "level": "danger",
                "title": f"{low_count} student{'s' if low_count != 1 else ''} below the {settings['attendance_target']:g}% target",
                "message": "Their attendance rate over the last 30 days is below your organisation's target.",
                "action": "View analytics",
                "link": "/reports",
            }
        )
    if total_students > 0 and present_today > 0 and unmarked > 0:
        alerts.append(
            {
                "id": "unmarked",
                "level": "info",
                "title": f"{unmarked} student{'s' if unmarked != 1 else ''} not yet marked today",
                "message": "Review the remaining students and mark them present, late, on leave or absent.",
                "action": "Review day",
                "link": "/attendance?status=absent",
            }
        )
    if total_students > 0 and unmarked == 0 and present_today > 0:
        alerts.append(
            {
                "id": "all-marked",
                "level": "success",
                "title": "Attendance complete for today",
                "message": f"All {total_students} students have been accounted for. Great work!",
                "action": "View report",
                "link": "/attendance",
            }
        )
    if total_students == 0:
        alerts.append(
            {
                "id": "no-students",
                "level": "info",
                "title": "Add your first student",
                "message": "Students you add here can be enrolled for face recognition and tracked from day one.",
                "action": "Add student",
                "link": "/students?new=1",
            }
        )
    elif total_students > 0 and not has_any_attendance:
        alerts.append(
            {
                "id": "no-history",
                "level": "info",
                "title": "No attendance history yet",
                "message": "Once the first check-in is recorded, trends and analytics will appear here automatically.",
                "action": "Open face terminal",
                "link": "/terminal",
            }
        )
    return alerts[:5]


def trends(conn, mode: str = "7d") -> dict:
    settings = store.get_settings(conn)
    today = store.today_str()
    mode = mode if mode in ("7d", "30d", "6m") else "7d"

    if mode in ("7d", "30d"):
        span = 6 if mode == "7d" else 29
        start = _add_days(today, -span)
        res = analyze(conn, start, today, settings, today)
        points = []
        for d in res["days"]:
            points.append(
                {
                    "key": d["date"],
                    "label": d["date"],
                    "rate": d["rate"] if (d["session"] or d["date"] == today) else None,
                    "present": d["present"],
                    "late": d["late"],
                    "leave": d["leave"],
                    "absent": d["absent"],
                    "total": d["total"],
                    "session": d["session"],
                }
            )
        totals = res["totals"]
        prev_end = _add_days(start, -1)
        prev_start = _add_days(prev_end, -span)
        prev = analyze(conn, prev_start, prev_end, settings, today)["totals"]
        delta = (
            _r1((totals["rate"] or 0) - (prev["rate"] or 0))
            if totals["rate"] is not None and prev["rate"] is not None
            else None
        )
        return {
            "mode": mode,
            "start": start,
            "end": today,
            "points": points,
            "summary": {"rate": totals["rate"], "sessions": totals["sessions"], "delta": delta},
        }

    # Last 6 months, aggregated per month
    first_this = today[:7] + "-01"
    y, m = [int(x) for x in today[:7].split("-")]
    months = []
    for _ in range(6):
        months.append(f"{y:04d}-{m:02d}")
        m -= 1
        if m == 0:
            m = 12
            y -= 1
    months.reverse()
    start = months[0] + "-01"
    res = analyze(conn, start, today, settings, today)
    buckets = {k: {"present": 0, "late": 0, "leave": 0, "absent": 0, "total": 0, "sessions": 0} for k in months}
    for d in res["days"]:
        if not d["session"]:
            continue
        b = buckets[d["date"][:7]]
        for f in ("present", "late", "leave", "absent", "total"):
            b[f] += d[f]
        b["sessions"] += 1
    points = []
    for k in months:
        b = buckets[k]
        denom = b["total"] - b["leave"]
        rate = _r1((b["present"] + b["late"]) / denom * 100) if denom > 0 else None
        points.append(
            {
                "key": k,
                "label": k,
                "rate": rate,
                "present": b["present"],
                "late": b["late"],
                "leave": b["leave"],
                "absent": b["absent"],
                "total": b["total"],
                "session": b["sessions"] > 0,
                "sessions": b["sessions"],
            }
        )
    totals = res["totals"]
    prev_end = _add_days(start, -1)
    prev_start = _add_days(prev_end, -182)
    prev = analyze(conn, prev_start, prev_end, settings, today)["totals"]
    delta = (
        _r1((totals["rate"] or 0) - (prev["rate"] or 0))
        if totals["rate"] is not None and prev["rate"] is not None
        else None
    )
    return {
        "mode": mode,
        "start": start,
        "end": today,
        "points": points,
        "summary": {"rate": totals["rate"], "sessions": totals["sessions"], "delta": delta},
    }


# --------------------------------------------------------------------------
# Students
# --------------------------------------------------------------------------
def _streak_from_days(days: list[dict], fk: int, entries_by_date: dict[str, dict]) -> int:
    streak = 0
    for d in reversed(days):
        if not d["session"]:
            continue
        e = entries_by_date.get(d["date"])
        if e and e["status"] in ("present", "late"):
            streak += 1
        else:
            break
    return streak


def student_detail(conn, fk: int) -> dict | None:
    student = store.get_student_by_fk(conn, fk)
    if not student:
        return None
    settings = store.get_settings(conn)
    today = store.today_str()
    samples = conn.execute("SELECT COUNT(*) FROM face_samples WHERE student_fk = ?", (fk,)).fetchone()[0]
    base = {
        "fk": student["id"],
        "student_id": student["student_id"],
        "name": student["name"],
        "created": student["created"],
        "samples": samples,
        "enrolled": samples > 0,
    }

    # All-time analysis starts at the earliest attendance record (or enrollment)
    first = conn.execute(
        "SELECT MIN(d) FROM (SELECT MIN(date) AS d FROM attendance UNION ALL SELECT MIN(date) AS d FROM attendance_meta)"
    ).fetchone()[0]
    created_date = student["created"][:10]
    start = min(first, created_date) if first else created_date
    all_res = analyze(conn, start, today, settings, today)
    month_res = analyze(conn, _add_days(today, -29), today, settings, today)

    all_stats = next((s for s in all_res["students"] if s["fk"] == fk), None)
    month_stats = next((s for s in month_res["students"] if s["fk"] == fk), None)

    recent = recent_attendance(conn, limit=60, start=start, student_fk=fk)
    today_detail = day_detail(conn, today)
    today_entry = next((e for e in today_detail["entries"] if e["fk"] == fk), None)

    # Streak: walk the student's own recent history backwards over session days
    entries_by_date = {e["date"]: e for e in recent}
    session_days = [d for d in all_res["days"] if d["session"]]
    streak = _streak_from_days(session_days, fk, entries_by_date)

    # Last 6 months trend for this student
    y, m = [int(x) for x in today[:7].split("-")]
    months = []
    for _ in range(6):
        months.append(f"{y:04d}-{m:02d}")
        m -= 1
        if m == 0:
            m = 12
            y -= 1
    months.reverse()
    trend = []
    for key in months:
        ms, me = _month_bounds(key)
        ms_s, me_s = ms.isoformat(), min(me.isoformat(), today)
        if ms_s > today:
            trend.append({"key": key, "rate": None, "sessions": 0})
            continue
        r = analyze(conn, ms_s, me_s, settings, today)
        st = next((s for s in r["students"] if s["fk"] == fk), None)
        trend.append(
            {
                "key": key,
                "rate": st["rate"] if st else None,
                "sessions": st["sessions"] if st else 0,
                "present": st["present"] if st else 0,
                "late": st["late"] if st else 0,
                "absent": st["absent"] if st else 0,
                "leave": st["leave"] if st else 0,
            }
        )

    last_event = recent[0] if recent else None
    return {
        **base,
        "today": today,
        "today_entry": today_entry,
        "stats_all": all_stats,
        "stats_30": month_stats,
        "streak": streak,
        "trend": trend,
        "recent": recent,
        "last_event": last_event,
        "late_after": settings["late_after"],
        "target": settings["attendance_target"],
    }


# --------------------------------------------------------------------------
# Calendar
# --------------------------------------------------------------------------
def calendar_month(conn, month_str: str) -> dict:
    settings = store.get_settings(conn)
    today = store.today_str()
    first, last = _month_bounds(month_str)
    month_key = first.strftime("%Y-%m")
    work_days = set(settings["work_days"])

    res = None
    if first.isoformat() <= today:
        res = analyze(conn, first.isoformat(), min(last.isoformat(), today), settings, today)
    by_date = {d["date"]: d for d in res["days"]} if res else {}

    days = []
    d = first
    while d <= last:
        ds = d.isoformat()
        summary = by_date.get(ds)
        future = ds > today
        working = store.js_weekday(d) in work_days
        if summary:
            days.append(
                {
                    "date": ds,
                    "day": d.day,
                    "weekday": store.js_weekday(d),
                    "future": future,
                    "working": working,
                    "session": summary["session"],
                    "rate": summary["rate"] if (summary["session"] or ds == today) else None,
                    "present": summary["present"],
                    "late": summary["late"],
                    "leave": summary["leave"],
                    "absent": summary["absent"],
                    "total": summary["total"],
                }
            )
        else:
            days.append(
                {
                    "date": ds,
                    "day": d.day,
                    "weekday": store.js_weekday(d),
                    "future": future,
                    "working": working,
                    "session": False,
                    "rate": None,
                    "present": 0,
                    "late": 0,
                    "leave": 0,
                    "absent": 0,
                    "total": 0,
                }
            )
        d += _dt.timedelta(days=1)

    session_days = [x for x in days if x["session"]]
    possible = sum(x["total"] for x in session_days)
    leave = sum(x["leave"] for x in session_days)
    attended = sum(x["present"] + x["late"] for x in session_days)
    denom = possible - leave
    best = max((x for x in session_days if x["total"] > 0), key=lambda x: x["rate"] or 0, default=None)
    working_total = sum(1 for x in days if x["working"] and not x["future"])

    prev_month = (first - _dt.timedelta(days=1)).strftime("%Y-%m")
    next_month = (last + _dt.timedelta(days=1)).strftime("%Y-%m")
    return {
        "month": month_key,
        "today": today,
        "prev_month": prev_month,
        "next_month": next_month,
        "work_days": settings["work_days"],
        "days": days,
        "summary": {
            "sessions": len(session_days),
            "working_days": working_total,
            "rate": _r1(attended / denom * 100) if denom > 0 else None,
            "checkins": attended,
            "late": sum(x["late"] for x in session_days),
            "leave": leave,
            "best_day": {"date": best["date"], "rate": best["rate"]} if best else None,
        },
        "session_dates": [x["date"] for x in session_days],
    }


# --------------------------------------------------------------------------
# Analytics / reports
# --------------------------------------------------------------------------
def analytics(conn, start: str, end: str) -> dict:
    settings = store.get_settings(conn)
    today = store.today_str()
    s = store.parse_date(start)
    e = store.parse_date(end)
    if s > e:
        raise store.StoreError("The start date must be on or before the end date.")
    if (e - s).days > 366:
        raise store.StoreError("Select a range of up to 366 days.")
    res = analyze(conn, s.isoformat(), e.isoformat(), settings, today)

    length = (e - s).days + 1
    prev_end = s - _dt.timedelta(days=1)
    prev_start = prev_end - _dt.timedelta(days=length - 1)
    prev = analyze(conn, prev_start.isoformat(), prev_end.isoformat(), settings, today)["totals"]
    cur = res["totals"]
    rate_delta = (
        _r1((cur["rate"] or 0) - (prev["rate"] or 0))
        if cur["rate"] is not None and prev["rate"] is not None
        else None
    )

    session_days = [d for d in res["days"] if d["session"]]
    days = []
    for d in res["days"]:
        days.append(
            {
                "key": d["date"],
                "rate": d["rate"] if (d["session"] or d["date"] == today) else None,
                "present": d["present"],
                "late": d["late"],
                "leave": d["leave"],
                "absent": d["absent"],
                "total": d["total"],
                "session": d["session"],
            }
        )

    # Heatmap: last 12 weeks ending today
    heat_start = _add_days(today, -83)
    heat_res = analyze(conn, heat_start, today, settings, today)
    heatmap = [
        {
            "key": d["date"],
            "rate": d["rate"] if d["session"] else None,
            "session": d["session"],
            "present": d["present"],
            "late": d["late"],
            "leave": d["leave"],
            "absent": d["absent"],
            "total": d["total"],
        }
        for d in heat_res["days"]
    ]

    distribution = [
        {"key": "present", "label": "Present", "value": sum(d["present"] for d in session_days)},
        {"key": "late", "label": "Late", "value": sum(d["late"] for d in session_days)},
        {"key": "leave", "label": "On leave", "value": sum(d["leave"] for d in session_days)},
        {"key": "absent", "label": "Absent", "value": sum(d["absent"] for d in session_days)},
    ]

    rated = [d for d in session_days if d["total"] > 0 and d["rate"] is not None]
    best = max(rated, key=lambda d: d["rate"], default=None)
    worst = min(rated, key=lambda d: d["rate"], default=None)
    students = sorted(
        res["students"],
        key=lambda x: (x["rate"] is None, -(x["rate"] or 0), x["name"].lower()),
    )

    return {
        "start": s.isoformat(),
        "end": e.isoformat(),
        "today": today,
        "settings": {
            "late_after": settings["late_after"],
            "attendance_target": settings["attendance_target"],
            "work_days": settings["work_days"],
        },
        "totals": cur,
        "previous_rate": prev["rate"],
        "rate_delta": rate_delta,
        "days": days,
        "students": students,
        "heatmap": heatmap,
        "distribution": distribution,
        "best_day": {"date": best["date"], "rate": best["rate"]} if best else None,
        "worst_day": {"date": worst["date"], "rate": worst["rate"]} if worst else None,
        "total_students": len(res["students"]),
    }
