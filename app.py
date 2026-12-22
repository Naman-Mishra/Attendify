"""Attendify web dashboard entry point.

Usage:
    python app.py                  # dashboard for the real attendance.db
    python app.py --demo           # dashboard on a separate, seeded demo database
    python app.py --port 8080      # custom port
"""
from __future__ import annotations

import argparse
import os
import sys

from webapp import create_app

ROOT = os.path.dirname(os.path.abspath(__file__))


def main() -> None:
    parser = argparse.ArgumentParser(description="Attendify – premium attendance dashboard")
    parser.add_argument("--demo", action="store_true", help="Use the separate demo database (demo_attendance.db), seeded on first run")
    parser.add_argument("--db", help="Path to a SQLite database (default: attendance.db, or demo_attendance.db with --demo)")
    parser.add_argument("--host", default="127.0.0.1", help="Host to bind (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=5000, help="Port to bind (default: 5000)")
    parser.add_argument("--debug", action="store_true", help="Enable Flask debug mode and auto-reload (development only)")
    args = parser.parse_args()

    demo_credentials = None
    if args.demo:
        from seed_demo import ensure_demo

        db_path = os.path.abspath(args.db or os.path.join(ROOT, "demo_attendance.db"))
        ensure_demo(db_path)
        demo_credentials = {"username": "PK Mishra", "password": "p.k.69"}
    else:
        db_path = os.path.abspath(args.db or os.environ.get("ATTENDIFY_DB") or os.path.join(ROOT, "attendance.db"))

    if not os.path.exists(db_path):
        print(f"! Database not found at {db_path} – a new empty database will be created.")
    if not os.path.exists(os.path.join(ROOT, "webapp", "templates", "index.html")):
        print("! Dashboard templates are missing. Run app.py from the project root.")
        sys.exit(1)

    app = create_app(db_path, demo=args.demo, demo_credentials=demo_credentials)

    print("")
    print("  Attendify · Attendance Dashboard")
    print("  ------------------------------------------------------------")
    print(f"  URL       : http://{args.host}:{args.port}")
    print(f"  Database  : {db_path}")
    print(f"  Mode      : {'DEMO (sample data)' if args.demo else 'LIVE (your attendance.db)'}")
    if args.demo:
        print("  Demo login: PK Mishra / p.k.69")
    else:
        print("  First run : open the URL and create your administrator account")
    print("  ------------------------------------------------------------")
    print("  Press Ctrl+C to stop the server.")
    print("")

    if args.debug:
        app.run(host=args.host, port=args.port, debug=True, threaded=True, use_reloader=False)
        return
    try:
        from waitress import serve
    except ImportError:
        app.run(host=args.host, port=args.port, threaded=True, use_reloader=False)
    else:
        print("  Server    : waitress (production mode)")
        print("")
        serve(app, host=args.host, port=args.port, threads=8)


if __name__ == "__main__":
    main()
