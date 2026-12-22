"""Session authentication, CSRF protection and helpers for the web layer."""
from __future__ import annotations

import functools
import hmac
import re
import secrets
import threading
import time

from flask import current_app, g, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash

import db as legacy_db
from . import store

# --------------------------------------------------------------------------
# Database handle (one connection per request)
# --------------------------------------------------------------------------
def get_db():
    if "db" not in g:
        conn = legacy_db.connect(current_app.config["DB_PATH"])
        store.ensure_schema(conn)
        g.db = conn
    return g.db


def close_db(_exc=None):
    conn = g.pop("db", None)
    if conn is not None:
        conn.close()


# --------------------------------------------------------------------------
# Password helpers
# --------------------------------------------------------------------------
def hash_password(password: str) -> str:
    return generate_password_hash(password)


def validate_password(password: str) -> str | None:
    """Return an error message, or None when the password is acceptable."""
    if not isinstance(password, str) or len(password) < 6:
        return "Password must be at least 6 characters long."
    if len(password) > 128:
        return "Password must be 128 characters or fewer."
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        return "Password must include at least one letter and one number."
    return None


def check_password(password: str, password_hash: str) -> bool:
    try:
        return check_password_hash(password_hash, password)
    except Exception:
        return False


# --------------------------------------------------------------------------
# Login throttling (in-memory, per process)
# --------------------------------------------------------------------------
_ATTEMPTS: dict[str, list[float]] = {}
_ATTEMPT_LOCK = threading.Lock()
MAX_ATTEMPTS = 8
WINDOW_SECONDS = 300


def _attempt_key(username: str) -> str:
    return f"{request.remote_addr or 'local'}|{username.lower()}"


def is_throttled(username: str) -> bool:
    now = time.time()
    key = _attempt_key(username)
    with _ATTEMPT_LOCK:
        stamps = [t for t in _ATTEMPTS.get(key, []) if now - t < WINDOW_SECONDS]
        _ATTEMPTS[key] = stamps
        return len(stamps) >= MAX_ATTEMPTS


def record_failure(username: str) -> None:
    key = _attempt_key(username)
    with _ATTEMPT_LOCK:
        _ATTEMPTS.setdefault(key, []).append(time.time())


def clear_failures(username: str) -> None:
    with _ATTEMPT_LOCK:
        _ATTEMPTS.pop(_attempt_key(username), None)


# --------------------------------------------------------------------------
# Session lifecycle
# --------------------------------------------------------------------------
def start_session(user: dict, remember: bool = False) -> str:
    session.clear()
    session["uid"] = user["id"]
    session["csrf"] = secrets.token_urlsafe(32)
    session.permanent = bool(remember)
    return session["csrf"]


def end_session() -> None:
    session.clear()


def csrf_token() -> str:
    if "csrf" not in session:
        session["csrf"] = secrets.token_urlsafe(32)
    return session["csrf"]


def current_user() -> dict | None:
    return g.get("user")


def public_user(row) -> dict:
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


def load_current_user() -> None:
    g.user = None
    uid = session.get("uid")
    if not uid:
        return
    row = store.get_user(get_db(), uid)
    if row and row["active"]:
        g.user = public_user(row)
    else:
        session.clear()


def verify_csrf() -> tuple | None:
    """Return a JSON error response when a mutating request lacks a valid CSRF token."""
    if not request.path.startswith("/api/"):
        return None
    if request.method not in ("POST", "PUT", "PATCH", "DELETE"):
        return None
    if request.endpoint in ("api.login", "api.setup"):
        return None
    expected = session.get("csrf", "")
    provided = request.headers.get("X-CSRF-Token", "")
    if not expected or not provided or not hmac.compare_digest(expected, provided):
        return jsonify(ok=False, error="Your session token is missing or invalid. Refresh the page and try again.", code="csrf"), 403
    return None


# --------------------------------------------------------------------------
# Decorators
# --------------------------------------------------------------------------
def login_required(fn):
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        if current_user() is None:
            return jsonify(ok=False, error="Please sign in to continue.", code="unauthenticated"), 401
        return fn(*args, **kwargs)

    return wrapper


def admin_required(fn):
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        user = current_user()
        if user is None:
            return jsonify(ok=False, error="Please sign in to continue.", code="unauthenticated"), 401
        if user["role"] != "admin":
            return jsonify(ok=False, error="Administrator access is required for this action.", code="forbidden"), 403
        return fn(*args, **kwargs)

    return wrapper
