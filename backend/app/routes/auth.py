"""Authentication: register, login, logout, me, change password, delete account."""
import re
import time
from datetime import datetime, timezone

import pymysql
from flask import Blueprint, request
from flask_jwt_extended import create_access_token, get_jwt, jwt_required
from werkzeug.security import check_password_hash, generate_password_hash

from ..db import execute, execute_count, query_one, transaction
from ..utils import (ApiError, bad_request, clean_email, clean_str, conflict, created, initials,
                     json_body, ok, uid)

bp = Blueprint("auth", __name__, url_prefix="/api/auth")

# Hash used to waste the same time when the email is unknown (limits timing leaks).
_DUMMY_HASH = generate_password_hash("not-a-real-password")

# ---------------------------------------------------------- rate limiter --
# Simple in-memory limiter: 10 failed logins per (email, ip) in 5 minutes.
# Note: it is per process, so it resets on restart and is not shared between workers.
MAX_FAILED = 10
WINDOW_SECONDS = 300
_failed = {}  # (email, ip) -> [timestamps of failed attempts]


def _recent_failures(key):
    cutoff = time.time() - WINDOW_SECONDS
    stamps = [t for t in _failed.get(key, []) if t > cutoff]
    if stamps:
        _failed[key] = stamps
    else:
        _failed.pop(key, None)
    return stamps


def _check_rate_limit(key):
    if len(_recent_failures(key)) >= MAX_FAILED:
        raise ApiError(429, "rate_limited", "Too many failed attempts. Please wait a few minutes and try again.")


def _record_failure(key):
    _failed.setdefault(key, []).append(time.time())
    if len(_failed) > 5000:  # keep memory bounded: drop stale keys
        for k in list(_failed):
            _recent_failures(k)


def _clear_failures(key):
    _failed.pop(key, None)


# ---------------------------------------------------------------- helpers --
def _user_dict(row):
    """Public shape of the logged-in user (never includes password_hash)."""
    return {"id": row["user_id"], "name": row["name"], "email": row["email"],
            "initials": initials(row["name"]), "role": row["role"], "availability": row["availability"]}


def _get_user(user_id):
    return query_one("SELECT * FROM users WHERE user_id = %s", (user_id,))


def _password(data, field="password"):
    """Validate a NEW password: 8-128 chars with at least one letter and one digit."""
    value = data.get(field)
    if not isinstance(value, str) or not value:
        raise bad_request("Password is required.", {field: "This field is required."})
    if len(value) < 8:
        raise bad_request("Password is too short.", {field: "Use at least 8 characters."})
    if len(value) > 128:
        raise bad_request("Password is too long.", {field: "Use at most 128 characters."})
    if not re.search(r"[A-Za-z]", value) or not re.search(r"\d", value):
        raise bad_request("Password is too weak.", {field: "Include at least one letter and one number."})
    return value


def _raw_password(data, field):
    """A password that is only compared, not validated (current password, login)."""
    value = data.get(field)
    if not isinstance(value, str) or not value or len(value) > 128:
        raise bad_request(f"{field} is required.", {field: "This field is required."})
    return value


def _token_for(user_id):
    return create_access_token(identity=str(user_id))


# ----------------------------------------------------------------- routes --
@bp.post("/register")
def register():
    data = json_body()
    name = clean_str(data, "name", required=True, max_len=100, min_len=2)
    email = clean_email(data)
    password = _password(data)

    if query_one("SELECT 1 AS x FROM users WHERE email = %s", (email,)):
        raise conflict("An account with this email already exists.")
    try:
        user_id = execute("INSERT INTO users (name, email, password_hash) VALUES (%s,%s,%s)",
                          (name, email, generate_password_hash(password)))
    except pymysql.err.IntegrityError:  # two requests raced past the check above
        raise conflict("An account with this email already exists.")

    return created({"user": _user_dict(_get_user(user_id)), "token": _token_for(user_id)})


@bp.post("/login")
def login():
    data = json_body()
    email = clean_str(data, "email", required=True, max_len=255).lower()
    password = _raw_password(data, "password")
    key = (email, request.remote_addr)
    _check_rate_limit(key)

    user = query_one("SELECT * FROM users WHERE email = %s", (email,))
    # Always run one hash check so unknown emails take about as long as wrong passwords.
    valid = check_password_hash(user["password_hash"] if user else _DUMMY_HASH, password)
    if not user or not valid:
        _record_failure(key)
        raise ApiError(401, "invalid_credentials", "Incorrect email or password.")

    _clear_failures(key)
    return ok({"user": _user_dict(user), "token": _token_for(user["user_id"])})


@bp.post("/logout")
@jwt_required()
def logout():
    claims = get_jwt()
    expires = datetime.fromtimestamp(claims["exp"], tz=timezone.utc).replace(tzinfo=None)
    execute("INSERT IGNORE INTO token_blocklist (jti, expires_at) VALUES (%s,%s)", (claims["jti"], expires))
    # Expired tokens are rejected anyway, so their rows can go.
    execute("DELETE FROM token_blocklist WHERE expires_at < UTC_TIMESTAMP()")
    return ok({"message": "Logged out."})


@bp.get("/me")
@jwt_required()
def me():
    user = _get_user(uid())
    if not user:  # account was deleted but the token is still valid
        raise ApiError(401, "invalid_token", "Your session is invalid. Please log in again.")
    return ok(_user_dict(user))


@bp.post("/change-password")
@jwt_required()
def change_password():
    data = json_body()
    current = _raw_password(data, "current_password")
    new = _password(data, "new_password")

    user = _get_user(uid())
    if not user:
        raise ApiError(401, "invalid_token", "Your session is invalid. Please log in again.")
    if not check_password_hash(user["password_hash"], current):
        raise bad_request("Current password is incorrect.", {"current_password": "Current password is incorrect."})
    if new == current:
        raise bad_request("Choose a different password.", {"new_password": "New password must differ from the current one."})

    execute("UPDATE users SET password_hash = %s WHERE user_id = %s", (generate_password_hash(new), user["user_id"]))
    return ok({"message": "Password updated."})


@bp.delete("/account")
@jwt_required()
def delete_account():
    data = json_body()
    password = _raw_password(data, "password")

    user = _get_user(uid())
    if not user:
        raise ApiError(401, "invalid_token", "Your session is invalid. Please log in again.")
    if not check_password_hash(user["password_hash"], password):
        raise bad_request("Password is incorrect.", {"password": "Password is incorrect."})

    # Teams reference their owner, so the user must hand over or delete them first.
    if query_one("SELECT 1 AS x FROM teams WHERE owner_id = %s LIMIT 1", (user["user_id"],)):
        raise conflict("You still own a team. Transfer ownership or delete the team before deleting your account.")

    try:
        with transaction():
            execute_count("DELETE FROM users WHERE user_id = %s", (user["user_id"],))
    except pymysql.err.IntegrityError:
        raise conflict("Your account is still referenced by other data (for example a team you own).")

    # Revoke the current token too.
    claims = get_jwt()
    expires = datetime.fromtimestamp(claims["exp"], tz=timezone.utc).replace(tzinfo=None)
    execute("INSERT IGNORE INTO token_blocklist (jti, expires_at) VALUES (%s,%s)", (claims["jti"], expires))
    return ok({"message": "Account deleted."})
