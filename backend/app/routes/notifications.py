"""Notifications of the logged-in user: list, unread count, mark read, read all, delete."""
from flask import Blueprint, request
from flask_jwt_extended import jwt_required

from ..db import execute, execute_count, query, query_one
from ..utils import clean_int, iso, not_found, ok, uid

bp = Blueprint("notifications", __name__, url_prefix="/api")


def _shape(row):
    return {"id": row["id"], "type": row["type"], "title": row["title"], "body": row["body"],
            "team_id": row["team_id"], "link_tab": row["link_tab"],
            "is_read": bool(row["is_read"]), "created_at": iso(row["created_at"])}


def _unread_count(user_id):
    return query_one("SELECT COUNT(*) AS n FROM notifications WHERE user_id = %s AND is_read = 0", (user_id,))["n"]


def _own_or_404(notification_id):
    row = query_one("SELECT * FROM notifications WHERE id = %s AND user_id = %s", (notification_id, uid()))
    if not row:
        raise not_found("Notification")
    return row


@bp.get("/notifications")
@jwt_required()
def list_notifications():
    me = uid()
    limit = clean_int(request.args.to_dict(), "limit", minimum=1, maximum=100) or 30
    sql = "SELECT * FROM notifications WHERE user_id = %s"
    if request.args.get("unread") in ("1", "true"):
        sql += " AND is_read = 0"
    rows = query(sql + " ORDER BY created_at DESC, id DESC LIMIT %s", (me, limit))
    return ok({"items": [_shape(r) for r in rows], "unread_count": _unread_count(me)})


@bp.get("/notifications/unread-count")
@jwt_required()
def unread_count():
    return ok({"unread_count": _unread_count(uid())})


@bp.post("/notifications/read-all")
@jwt_required()
def read_all():
    updated = execute_count("UPDATE notifications SET is_read = 1 WHERE user_id = %s AND is_read = 0", (uid(),))
    return ok({"updated": updated})


@bp.post("/notifications/<int:notification_id>/read")
@jwt_required()
def mark_read(notification_id):
    _own_or_404(notification_id)
    execute("UPDATE notifications SET is_read = 1 WHERE id = %s", (notification_id,))
    return ok(_shape(_own_or_404(notification_id)))


@bp.delete("/notifications/<int:notification_id>")
@jwt_required()
def delete_notification(notification_id):
    _own_or_404(notification_id)
    execute("DELETE FROM notifications WHERE id = %s", (notification_id,))
    return ok({"deleted": True})
