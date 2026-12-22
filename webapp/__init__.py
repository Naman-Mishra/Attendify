"""Flask application factory for the Attendify dashboard."""
from __future__ import annotations

import os
import secrets
from datetime import timedelta

import db as legacy_db
from flask import Flask, jsonify, render_template, request, send_from_directory

from . import store
from .api import api
from .auth import close_db, load_current_user, verify_csrf
from .terminal import TerminalManager

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _secret_key(root: str) -> str:
    env = os.environ.get("ATTENDIFY_SECRET")
    if env:
        return env
    instance = os.path.join(root, "instance")
    os.makedirs(instance, exist_ok=True)
    path = os.path.join(instance, "secret.key")
    if os.path.exists(path):
        with open(path, "r", encoding="utf-8") as fh:
            key = fh.read().strip()
        if key:
            return key
    key = secrets.token_hex(32)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(key)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    return key


def _asset_version(static_dir: str) -> str:
    latest = 0.0
    for base, _dirs, files in os.walk(static_dir):
        for name in files:
            try:
                latest = max(latest, os.path.getmtime(os.path.join(base, name)))
            except OSError:
                pass
    return str(int(latest))


def create_app(db_path: str, demo: bool = False, demo_credentials: dict | None = None) -> Flask:
    static_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
    app = Flask(__name__, static_folder="static", template_folder="templates")

    app.config.update(
        DB_PATH=os.path.abspath(db_path),
        DEMO=bool(demo),
        DEMO_CREDENTIALS=demo_credentials,
        SECRET_KEY=_secret_key(ROOT_DIR),
        PERMANENT_SESSION_LIFETIME=timedelta(days=14),
        SESSION_COOKIE_NAME="attendify_session",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        MAX_CONTENT_LENGTH=1 * 1024 * 1024,
        ASSET_VERSION=_asset_version(static_dir),
    )
    app.json.ensure_ascii = False
    app.json.sort_keys = False
    app.extensions["terminal"] = TerminalManager(ROOT_DIR)

    # Make sure both the original tables and the web-layer tables exist.
    conn = legacy_db.connect(app.config["DB_PATH"])
    try:
        store.ensure_schema(conn)
    finally:
        conn.close()

    app.teardown_appcontext(close_db)
    app.before_request(load_current_user)
    app.before_request(verify_csrf)
    app.register_blueprint(api)

    @app.after_request
    def _headers(resp):
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        resp.headers.setdefault("Referrer-Policy", "same-origin")
        if request.path.startswith("/api/"):
            resp.headers["Cache-Control"] = "no-store"
        return resp

    @app.get("/favicon.ico")
    def favicon():
        return send_from_directory(static_dir, "favicon.svg", mimetype="image/svg+xml")

    @app.get("/")
    def index():
        return render_template("index.html", asset_version=app.config["ASSET_VERSION"])

    @app.get("/<path:path>")
    def spa(path: str):
        if path.startswith("api/"):
            return jsonify(ok=False, error="API endpoint not found.", code="not_found"), 404
        if path.startswith("static/"):
            return jsonify(ok=False, error="File not found.", code="not_found"), 404
        return render_template("index.html", asset_version=app.config["ASSET_VERSION"])

    @app.errorhandler(404)
    def _not_found(_err):
        if request.path.startswith("/api/"):
            return jsonify(ok=False, error="API endpoint not found.", code="not_found"), 404
        return render_template("index.html", asset_version=app.config["ASSET_VERSION"]), 404

    @app.errorhandler(405)
    def _method_not_allowed(_err):
        if request.path.startswith("/api/"):
            return jsonify(ok=False, error="Method not allowed.", code="method_not_allowed"), 405
        return render_template("index.html", asset_version=app.config["ASSET_VERSION"])

    @app.errorhandler(413)
    def _too_large(_err):
        return jsonify(ok=False, error="Request body is too large.", code="too_large"), 413

    @app.errorhandler(500)
    def _server_error(_err):
        if request.path.startswith("/api/"):
            return jsonify(ok=False, error="Something went wrong on the server. Please try again.", code="server_error"), 500
        return "Internal server error", 500

    return app
