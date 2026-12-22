"""
Attendance reporting / export.

Usage:
    python report.py                       # today's present list
    python report.py --date 2026-11-18
    python report.py --export out.csv      # export a date to CSV
    python report.py --students            # list enrolled students
"""
import argparse
import csv
import datetime

import db


def main():
    ap = argparse.ArgumentParser(description="Attendance report/export.")
    ap.add_argument("--date", default=datetime.date.today().isoformat(),
                    help="YYYY-MM-DD (default: today)")
    ap.add_argument("--export", metavar="FILE", help="Write rows to a CSV file")
    ap.add_argument("--students", action="store_true", help="List enrolled students")
    args = ap.parse_args()

    conn = db.connect()

    if args.students:
        rows = db.list_students(conn)
        print(f"{len(rows)} enrolled student(s):")
        for r in rows:
            print(f"  {r['student_id']:<10} {r['name']}")
        return

    rows = db.get_attendance_for_date(conn, args.date)
    print(f"Attendance for {args.date}: {len(rows)} present")
    print(f"{'Student ID':<12}{'Name':<25}{'Time'}")
    print("-" * 45)
    for r in rows:
        print(f"{r['student_id']:<12}{r['name']:<25}{r['time']}")

    if args.export:
        with open(args.export, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["student_id", "name", "date", "time"])
            for r in rows:
                w.writerow([r["student_id"], r["name"], r["date"], r["time"]])
        print(f"Exported to {args.export}")


if __name__ == "__main__":
    main()
