"""Shared helpers used by every route module: responses, validation, permissions, notifications.

Response format (ALL endpoints):
    success: {"ok": true,  "data": ...}
    error:   {"ok": false, "error": {"code": "...", "message": "...", "fields": {...optional}}}
"""
import re
from datetime import date, datetime

from flask import jsonify, request
from flask_jwt_extended import get_jwt_identity

from .db import execute, query, query_one


# ------------------------------------------------------------- responses --
class ApiError(Exception):
    """Raise anywhere in a route; the error handler turns it into the JSON error envelope."""

    def __init__(self, status, code, message, fields=None):
        super().__init__(message)
        self.status, self.code, self.message, self.fields = status, code, message, fields


def bad_request(message, fields=None):
    return ApiError(400, "validation_error", message, fields)


def forbidden(message="You do not have permission to do that."):
    return ApiError(403, "forbidden", message)


def not_found(what="Resource"):
    return ApiError(404, "not_found", f"{what} not found.")


def conflict(message):
    return ApiError(409, "conflict", message)


def ok(data=None, status=200):
    return jsonify({"ok": True, "data": data}), status


def created(data=None):
    return ok(data, 201)


# ------------------------------------------------------------ validation --
def json_body():
    """Request JSON as a dict (400 if the body is missing or not a JSON object)."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        raise bad_request("Request body must be a JSON object.")
    return data


def clean_str(data, field, required=False, max_len=255, min_len=1):
    """Return a stripped string, or None when optional and empty."""
    value = data.get(field)
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            raise bad_request(f"{field} is required.", {field: "This field is required."})
        return None
    if not isinstance(value, str):
        raise bad_request(f"{field} must be text.", {field: "Must be text."})
    value = value.strip()
    if len(value) < min_len:
        raise bad_request(f"{field} is too short.", {field: f"Minimum {min_len} characters."})
    if len(value) > max_len:
        raise bad_request(f"{field} is too long.", {field: f"Maximum {max_len} characters."})
    return value


def clean_int(data, field, required=False, minimum=None, maximum=None):
    value = data.get(field)
    if value is None or value == "":
        if required:
            raise bad_request(f"{field} is required.", {field: "This field is required."})
        return None
    if isinstance(value, bool):
        raise bad_request(f"{field} must be a number.", {field: "Must be a number."})
    try:
        value = int(value)
    except (TypeError, ValueError):
        raise bad_request(f"{field} must be a number.", {field: "Must be a number."})
    if minimum is not None and value < minimum:
        raise bad_request(f"{field} must be at least {minimum}.", {field: f"Minimum {minimum}."})
    if maximum is not None and value > maximum:
        raise bad_request(f"{field} must be at most {maximum}.", {field: f"Maximum {maximum}."})
    return value


def clean_enum(data, field, allowed, required=False, default=None):
    value = data.get(field)
    if value is None or value == "":
        if required:
            raise bad_request(f"{field} is required.", {field: "This field is required."})
        return default
    if value not in allowed:
        raise bad_request(f"{field} must be one of: {', '.join(allowed)}.", {field: f"Must be one of {list(allowed)}."})
    return value


def clean_bool(data, field, default=None):
    value = data.get(field)
    if value is None:
        return default
    if not isinstance(value, bool):
        raise bad_request(f"{field} must be true or false.", {field: "Must be true or false."})
    return value


def clean_date(data, field, required=False):
    """'YYYY-MM-DD' -> date (or None)."""
    value = clean_str(data, field, required, max_len=10)
    if value is None:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%d").date()
    except ValueError:
        raise bad_request(f"{field} must be a date like 2026-12-31.", {field: "Use YYYY-MM-DD."})


def clean_datetime(data, field, required=False):
    """'YYYY-MM-DD HH:MM[:SS]' or ISO 'YYYY-MM-DDTHH:MM[:SS]' -> naive datetime (or None)."""
    value = clean_str(data, field, required, max_len=32)
    if value is None:
        return None
    value = value.replace("T", " ").rstrip("Z")
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(value, fmt)
        except ValueError:
            continue
    raise bad_request(f"{field} must be a date and time.", {field: "Use YYYY-MM-DD HH:MM."})


def clean_url(data, field, max_len=255):
    value = clean_str(data, field, max_len=max_len)
    if value is None:
        return None
    if not re.match(r"^https?://[^\s]+$", value, re.IGNORECASE):
        raise bad_request(f"{field} must start with http:// or https://", {field: "Must be a http(s) URL."})
    return value


def clean_email(data, field="email"):
    value = clean_str(data, field, required=True, max_len=255).lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", value):
        raise bad_request("Enter a valid email address.", {field: "Invalid email address."})
    return value


def clean_str_list(data, field, max_items=30, max_len=80):
    """Accepts a JSON list of strings OR a comma separated string -> de-duplicated list."""
    value = data.get(field)
    if value is None:
        return []
    if isinstance(value, str):
        value = value.split(",")
    if not isinstance(value, list):
        raise bad_request(f"{field} must be a list.", {field: "Must be a list."})
    out, seen = [], set()
    for item in value:
        if not isinstance(item, str):
            raise bad_request(f"{field} must contain text only.", {field: "Must contain text only."})
        item = item.strip()
        if not item:
            continue
        if len(item) > max_len:
            raise bad_request(f"{field} item too long.", {field: f"Items must be at most {max_len} characters."})
        if item.lower() not in seen:
            seen.add(item.lower())
            out.append(item)
    if len(out) > max_items:
        raise bad_request(f"{field} has too many items.", {field: f"At most {max_items} items."})
    return out


# ------------------------------------------------------- current user ----
def uid():
    """Id of the logged-in user. Only call inside a route decorated with @jwt_required()."""
    return int(get_jwt_identity())


def initials(name):
    parts = (name or "?").split()
    return "".join(p[0] for p in parts[:2]).upper() or "?"


def user_brief(row, prefix=""):
    """Small public user dict from a row containing user_id/name/availability columns (with optional alias prefix)."""
    return {
        "id": row[prefix + "user_id"],
        "name": row[prefix + "name"],
        "initials": initials(row[prefix + "name"]),
    }


# ------------------------------------------------------------ teams/perms --
ROLE_RANK = {"member": 1, "admin": 2, "owner": 3}


def get_team_or_404(team_id):
    team = query_one("SELECT * FROM teams WHERE id = %s", (team_id,))
    if not team:
        raise not_found("Team")
    return team


def get_membership(team_id, user_id):
    return query_one("SELECT * FROM team_members WHERE team_id = %s AND user_id = %s", (team_id, user_id))


def require_member(team_id, user_id=None):
    """404 if the team does not exist, 403 if the user is not a member. Returns the membership row."""
    get_team_or_404(team_id)
    m = get_membership(team_id, user_id or uid())
    if not m:
        raise forbidden("You are not a member of this team.")
    return m


def require_team_role(team_id, *roles, user_id=None):
    """Like require_member, but the member's role must be one of `roles` (e.g. 'owner', 'admin')."""
    m = require_member(team_id, user_id)
    if m["role"] not in roles:
        raise forbidden("Only team " + " or ".join(roles) + "s can do that.")
    return m


def member_count(team_id):
    return query_one("SELECT COUNT(*) AS n FROM team_members WHERE team_id = %s", (team_id,))["n"]


# ----------------------------------------------- notifications & history --
NOTIFICATION_TYPES = ("application", "invitation", "task", "poll", "announcement", "team", "system")
_PREF_COLUMNS = ("applications", "invitations", "tasks", "polls", "announcements")
_TYPE_TO_PREF = {"application": "applications", "invitation": "invitations", "task": "tasks",
                 "poll": "polls", "announcement": "announcements"}


def notify(user_id, type_, title, body=None, team_id=None, link_tab=None):
    """Create a notification unless the user switched that type off in notification_prefs.
    Uses the request's DB connection, so inside `with transaction():` it commits/rolls back with it."""
    column = _TYPE_TO_PREF.get(type_)
    if column:
        prefs = query_one("SELECT * FROM notification_prefs WHERE user_id = %s", (user_id,))
        if prefs and not prefs[column]:
            return None
    return execute(
        "INSERT INTO notifications (user_id, type, title, body, team_id, link_tab) VALUES (%s,%s,%s,%s,%s,%s)",
        (user_id, type_, title[:200], (body or None) and body[:500], team_id, link_tab),
    )


def notify_team(team_id, type_, title, body=None, exclude_user_id=None, link_tab="workspace"):
    """notify() every member of a team (optionally skipping the person who caused the event)."""
    for m in query("SELECT user_id FROM team_members WHERE team_id = %s", (team_id,)):
        if m["user_id"] != exclude_user_id:
            notify(m["user_id"], type_, title, body, team_id, link_tab)


def log_activity(team_id, user_id, action, detail=None):
    """Append a row to the team's activity history (shown in Workspace > Activity)."""
    return execute(
        "INSERT INTO activity_log (team_id, user_id, action, detail) VALUES (%s,%s,%s,%s)",
        (team_id, user_id, action, (detail or None) and detail[:255]),
    )


def iso(value):
    """datetime/date -> ISO string (None stays None)."""
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return value


# ------------------------------------------------------------ skills ------
def get_or_create_skill_ids(names):
    """Names -> skill ids, creating unknown skills (case-insensitive match thanks to the utf8mb4_unicode_ci collation)."""
    ids = []
    for name in names:
        row = query_one("SELECT id FROM skills WHERE name = %s", (name,))
        ids.append(row["id"] if row else execute("INSERT INTO skills (name) VALUES (%s)", (name,)))
    return ids
