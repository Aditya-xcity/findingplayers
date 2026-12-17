"""Collaboration: tasks, dashboard, polls, announcements, activity and the cross-team workspace summary.

Everything here is member-only. For /tasks/<id>, /polls/<id>, /announcements/<id> we first look the
row up (404 if missing), then check the caller belongs to that team (403 otherwise).
"""
from datetime import date, datetime, timedelta

from flask import Blueprint, request
from flask_jwt_extended import jwt_required

from ..db import execute, query, query_one, transaction
from ..utils import (bad_request, clean_date, clean_datetime, clean_enum, clean_int, clean_str, conflict,
                     created, forbidden, initials, iso, json_body, log_activity, not_found, notify, notify_team,
                     ok, require_member, uid)

bp = Blueprint("collaboration", __name__, url_prefix="/api")

STATUSES = ("todo", "in_progress", "done")
PRIORITIES = ("low", "medium", "high")
STATUS_LABEL = {"todo": "To do", "in_progress": "In progress", "done": "Done"}
IS_MANAGER = ("owner", "admin")


# ------------------------------------------------------------ small helpers --
def _user(user_id, name):
    """UserBrief dict, or None when the user does not exist (e.g. unassigned task)."""
    if user_id is None:
        return None
    return {"id": user_id, "name": name, "initials": initials(name)}


def _placeholders(items):
    """'%s,%s,%s' for an IN (...) clause. Only placeholders are built here, values stay parameters."""
    return ",".join(["%s"] * len(items))


# ------------------------------------------------------------------- tasks --
# Base SELECT shared by every task query (assignee may be NULL, creator never is).
TASK_SELECT = """
    SELECT t.*, a.name AS assignee_name, c.name AS creator_name, tm.name AS team_name
    FROM tasks t
    JOIN teams tm ON tm.id = t.team_id
    JOIN users c ON c.user_id = t.created_by
    LEFT JOIN users a ON a.user_id = t.assignee_id
"""
TASK_ORDER = " ORDER BY (t.status = 'done'), t.due_date IS NULL, t.due_date, t.id DESC"


def _task_dict(row, with_team=False):
    due = row["due_date"]
    overdue = bool(due and due < date.today() and row["status"] != "done")
    task = {
        "id": row["id"], "team_id": row["team_id"], "title": row["title"], "description": row["description"],
        "assignee": _user(row["assignee_id"], row["assignee_name"]),
        "created_by": _user(row["created_by"], row["creator_name"]),
        "priority": row["priority"], "status": row["status"],
        "due_date": iso(due), "is_overdue": overdue,
        "completed_at": iso(row["completed_at"]), "created_at": iso(row["created_at"]),
    }
    if with_team:
        task["team"] = {"id": row["team_id"], "name": row["team_name"]}
    return task


def _get_task(task_id):
    row = query_one(TASK_SELECT + " WHERE t.id = %s", (task_id,))
    if not row:
        raise not_found("Task")
    return row


def _check_assignee(team_id, assignee_id):
    """An assignee must belong to the same team."""
    member = query_one("SELECT 1 AS x FROM team_members WHERE team_id = %s AND user_id = %s", (team_id, assignee_id))
    if not member:
        raise bad_request("The assignee must be a member of this team.",
                          {"assignee_id": "Choose a member of this team."})


def _notify_assignee(task_id, team_id, title, assignee_id, actor_id):
    if assignee_id and assignee_id != actor_id:
        notify(assignee_id, "task", "New task assigned to you", title, team_id, "workspace")


@bp.get("/teams/<int:team_id>/tasks")
@jwt_required()
def list_tasks(team_id):
    me = uid()
    require_member(team_id, me)
    sql, params = TASK_SELECT + " WHERE t.team_id = %s", [team_id]

    status = request.args.get("status")
    if status:
        if status not in STATUSES:
            raise bad_request("status must be one of: todo, in_progress, done.")
        sql += " AND t.status = %s"
        params.append(status)

    priority = request.args.get("priority")
    if priority:
        if priority not in PRIORITIES:
            raise bad_request("priority must be one of: low, medium, high.")
        sql += " AND t.priority = %s"
        params.append(priority)

    assignee = request.args.get("assignee_id")
    if assignee:
        if assignee == "me":
            assignee_id = me
        else:
            assignee_id = clean_int(request.args, "assignee_id", minimum=1)
        sql += " AND t.assignee_id = %s"
        params.append(assignee_id)

    return ok([_task_dict(r) for r in query(sql + TASK_ORDER, tuple(params))])


@bp.post("/teams/<int:team_id>/tasks")
@jwt_required()
def create_task(team_id):
    me = uid()
    require_member(team_id, me)
    data = json_body()
    title = clean_str(data, "title", required=True, max_len=200)
    description = clean_str(data, "description", max_len=5000)
    assignee_id = clean_int(data, "assignee_id", minimum=1)
    priority = clean_enum(data, "priority", PRIORITIES, default="medium")
    due_date = clean_date(data, "due_date")
    if assignee_id:
        _check_assignee(team_id, assignee_id)

    with transaction():
        task_id = execute(
            "INSERT INTO tasks (team_id, title, description, assignee_id, created_by, priority, due_date) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s)",
            (team_id, title, description, assignee_id, me, priority, due_date))
        _notify_assignee(task_id, team_id, title, assignee_id, me)
        log_activity(team_id, me, "task_created", f'Created task "{title}"')
    return created(_task_dict(_get_task(task_id)))


@bp.put("/tasks/<int:task_id>")
@jwt_required()
def update_task(task_id):
    me = uid()
    task = _get_task(task_id)
    member = require_member(task["team_id"], me)
    if member["role"] not in IS_MANAGER and task["created_by"] != me:
        raise forbidden("Only the task creator or a team owner/admin can edit this task.")

    data = json_body()
    fields = {}  # column -> new value, only for keys the client sent
    if "title" in data:
        fields["title"] = clean_str(data, "title", required=True, max_len=200)
    if "description" in data:
        fields["description"] = clean_str(data, "description", max_len=5000)
    if "priority" in data:
        fields["priority"] = clean_enum(data, "priority", PRIORITIES, required=True)
    if "due_date" in data:
        fields["due_date"] = clean_date(data, "due_date")
    if "assignee_id" in data:
        fields["assignee_id"] = clean_int(data, "assignee_id", minimum=1)
        if fields["assignee_id"]:
            _check_assignee(task["team_id"], fields["assignee_id"])
    if not fields:
        raise bad_request("Nothing to update.")

    # Column names above are fixed by this code, never taken from the client.
    sets = ", ".join(f"{col} = %s" for col in fields)
    with transaction():
        execute(f"UPDATE tasks SET {sets} WHERE id = %s", tuple(fields.values()) + (task_id,))
        new_assignee = fields.get("assignee_id")
        if "assignee_id" in fields and new_assignee != task["assignee_id"]:
            _notify_assignee(task_id, task["team_id"], fields.get("title", task["title"]), new_assignee, me)
        log_activity(task["team_id"], me, "task_updated", f'Updated task "{fields.get("title", task["title"])}"')
    return ok(_task_dict(_get_task(task_id)))


@bp.patch("/tasks/<int:task_id>/status")
@jwt_required()
def change_task_status(task_id):
    me = uid()
    task = _get_task(task_id)
    member = require_member(task["team_id"], me)
    allowed = member["role"] in IS_MANAGER or task["created_by"] == me or task["assignee_id"] == me
    if not allowed:
        raise forbidden("Only the assignee, the creator or a team owner/admin can change the status.")

    status = clean_enum(json_body(), "status", STATUSES, required=True)
    with transaction():
        if status == "done":
            # keep the original completion time if it was already done
            execute("UPDATE tasks SET status = 'done', completed_at = COALESCE(completed_at, %s) WHERE id = %s",
                    (datetime.now(), task_id))
        else:
            execute("UPDATE tasks SET status = %s, completed_at = NULL WHERE id = %s", (status, task_id))
        if status != task["status"]:
            log_activity(task["team_id"], me, "task_status", f'"{task["title"]}" moved to {STATUS_LABEL[status]}')
            if status == "done" and task["created_by"] != me:
                notify(task["created_by"], "task", "Task completed", f'"{task["title"]}" was marked done.',
                       task["team_id"], "workspace")
    return ok(_task_dict(_get_task(task_id)))


@bp.delete("/tasks/<int:task_id>")
@jwt_required()
def delete_task(task_id):
    me = uid()
    task = _get_task(task_id)
    member = require_member(task["team_id"], me)
    if member["role"] not in IS_MANAGER and task["created_by"] != me:
        raise forbidden("Only the task creator or a team owner/admin can delete this task.")
    with transaction():
        execute("DELETE FROM tasks WHERE id = %s", (task_id,))
        log_activity(task["team_id"], me, "task_deleted", f'Deleted task "{task["title"]}"')
    return ok({"deleted": True})


# --------------------------------------------------------------- dashboard --
@bp.get("/teams/<int:team_id>/dashboard")
@jwt_required()
def dashboard(team_id):
    require_member(team_id)
    today = date.today()

    # one query for all counts
    c = query_one(
        "SELECT COUNT(*) AS total, "
        "COALESCE(SUM(status = 'todo'), 0) AS todo, "
        "COALESCE(SUM(status = 'in_progress'), 0) AS in_progress, "
        "COALESCE(SUM(status = 'done'), 0) AS done, "
        "COALESCE(SUM(status <> 'done' AND due_date < %s), 0) AS overdue "
        "FROM tasks WHERE team_id = %s", (today, team_id))
    counts = {k: int(c[k]) for k in ("todo", "in_progress", "done", "total", "overdue")}
    percent = round(100 * counts["done"] / counts["total"]) if counts["total"] else 0

    # every member, even with no tasks (LEFT JOIN)
    members = query(
        "SELECT u.user_id, u.name, COUNT(t.id) AS assigned, COALESCE(SUM(t.status = 'done'), 0) AS done "
        "FROM team_members m JOIN users u ON u.user_id = m.user_id "
        "LEFT JOIN tasks t ON t.assignee_id = u.user_id AND t.team_id = m.team_id "
        "WHERE m.team_id = %s GROUP BY u.user_id, u.name ORDER BY u.name", (team_id,))
    by_member = [{"user": _user(m["user_id"], m["name"]), "assigned": int(m["assigned"]), "done": int(m["done"])}
                 for m in members]

    upcoming = query(
        TASK_SELECT + " WHERE t.team_id = %s AND t.status <> 'done' AND t.due_date BETWEEN %s AND %s"
        " ORDER BY t.due_date, t.id", (team_id, today, today + timedelta(days=7)))

    open_polls = query_one(
        "SELECT COUNT(*) AS n FROM polls WHERE team_id = %s AND status = 'open' "
        "AND (closes_at IS NULL OR closes_at > %s)", (team_id, datetime.now()))["n"]

    return ok({"counts": counts, "completion_percent": percent, "by_member": by_member,
               "upcoming": [_task_dict(r) for r in upcoming], "open_polls": open_polls,
               "member_count": len(members)})


# ------------------------------------------------------------------- polls --
POLL_SELECT = """
    SELECT p.*, u.name AS creator_name, tm.name AS team_name
    FROM polls p JOIN users u ON u.user_id = p.created_by JOIN teams tm ON tm.id = p.team_id
"""


def _poll_is_closed(row):
    return row["status"] == "closed" or (row["closes_at"] is not None and row["closes_at"] <= datetime.now())


def _polls_payload(rows, me, with_team=False):
    """Poll dicts for many polls using 2 queries in total (options + vote counts, then my votes)."""
    if not rows:
        return []
    ids = [r["id"] for r in rows]
    marks = _placeholders(ids)

    options = query(
        f"SELECT o.id, o.poll_id, o.label, COUNT(v.user_id) AS votes FROM poll_options o "
        f"LEFT JOIN poll_votes v ON v.option_id = o.id WHERE o.poll_id IN ({marks}) "
        f"GROUP BY o.id, o.poll_id, o.label ORDER BY o.id", tuple(ids))
    mine = query(f"SELECT poll_id, option_id FROM poll_votes WHERE user_id = %s AND poll_id IN ({marks})",
                 (me, *ids))
    my_vote = {m["poll_id"]: m["option_id"] for m in mine}

    by_poll = {}
    for o in options:
        by_poll.setdefault(o["poll_id"], []).append(o)

    result = []
    for r in rows:
        opts = by_poll.get(r["id"], [])
        total = sum(int(o["votes"]) for o in opts)
        poll = {
            "id": r["id"], "team_id": r["team_id"], "question": r["question"],
            "status": "closed" if _poll_is_closed(r) else "open",
            "closes_at": iso(r["closes_at"]), "created_by": _user(r["created_by"], r["creator_name"]),
            "created_at": iso(r["created_at"]),
            "options": [{"id": o["id"], "label": o["label"], "votes": int(o["votes"]),
                         "percent": round(100 * int(o["votes"]) / total) if total else 0} for o in opts],
            "total_votes": total, "my_vote_option_id": my_vote.get(r["id"]),
        }
        if with_team:
            poll["team"] = {"id": r["team_id"], "name": r["team_name"]}
        result.append(poll)
    return result


def _get_poll_row(poll_id):
    row = query_one(POLL_SELECT + " WHERE p.id = %s", (poll_id,))
    if not row:
        raise not_found("Poll")
    return row


def _clean_options(data):
    """2-8 unique option labels of 1-150 characters."""
    raw = data.get("options")
    if not isinstance(raw, list):
        raise bad_request("options must be a list.", {"options": "Provide a list of options."})
    labels, seen = [], set()
    for item in raw:
        if not isinstance(item, str) or not item.strip():
            raise bad_request("Options cannot be empty.", {"options": "Options cannot be empty."})
        label = item.strip()
        if len(label) > 150:
            raise bad_request("An option is too long.", {"options": "Options must be at most 150 characters."})
        if label.lower() in seen:
            raise bad_request("Options must be unique.", {"options": "Options must be unique."})
        seen.add(label.lower())
        labels.append(label)
    if not 2 <= len(labels) <= 8:
        raise bad_request("A poll needs 2 to 8 options.", {"options": "Provide between 2 and 8 options."})
    return labels


@bp.get("/teams/<int:team_id>/polls")
@jwt_required()
def list_polls(team_id):
    me = uid()
    require_member(team_id, me)
    rows = query(POLL_SELECT + " WHERE p.team_id = %s ORDER BY p.id DESC", (team_id,))
    return ok(_polls_payload(rows, me))


@bp.post("/teams/<int:team_id>/polls")
@jwt_required()
def create_poll(team_id):
    me = uid()
    require_member(team_id, me)
    data = json_body()
    question = clean_str(data, "question", required=True, max_len=255)
    labels = _clean_options(data)
    closes_at = clean_datetime(data, "closes_at")
    if closes_at and closes_at <= datetime.now():
        raise bad_request("closes_at must be in the future.", {"closes_at": "Choose a future date and time."})

    with transaction():
        poll_id = execute("INSERT INTO polls (team_id, question, created_by, closes_at) VALUES (%s,%s,%s,%s)",
                          (team_id, question, me, closes_at))
        for label in labels:
            execute("INSERT INTO poll_options (poll_id, label) VALUES (%s,%s)", (poll_id, label))
        notify_team(team_id, "poll", "New poll", question, exclude_user_id=me)
        log_activity(team_id, me, "poll_created", f'Created poll "{question}"')
    return created(_polls_payload([_get_poll_row(poll_id)], me)[0])


@bp.post("/polls/<int:poll_id>/vote")
@jwt_required()
def vote(poll_id):
    me = uid()
    poll = _get_poll_row(poll_id)
    require_member(poll["team_id"], me)
    option_id = clean_int(json_body(), "option_id", required=True, minimum=1)

    if _poll_is_closed(poll):
        raise conflict("This poll is closed.")
    option = query_one("SELECT 1 AS x FROM poll_options WHERE id = %s AND poll_id = %s", (option_id, poll_id))
    if not option:
        raise bad_request("That option does not belong to this poll.", {"option_id": "Choose an option from this poll."})

    # One atomic statement: first vote inserts, a re-vote just changes option_id (PRIMARY KEY poll_id+user_id).
    execute("INSERT INTO poll_votes (poll_id, user_id, option_id) VALUES (%s,%s,%s) "
            "ON DUPLICATE KEY UPDATE option_id = VALUES(option_id), voted_at = CURRENT_TIMESTAMP",
            (poll_id, me, option_id))
    return ok(_polls_payload([poll], me)[0])


@bp.post("/polls/<int:poll_id>/close")
@jwt_required()
def close_poll(poll_id):
    me = uid()
    poll = _get_poll_row(poll_id)
    member = require_member(poll["team_id"], me)
    if member["role"] not in IS_MANAGER and poll["created_by"] != me:
        raise forbidden("Only the poll creator or a team owner/admin can close this poll.")
    if _poll_is_closed(poll):
        raise conflict("This poll is already closed.")
    with transaction():
        execute("UPDATE polls SET status = 'closed' WHERE id = %s", (poll_id,))
        log_activity(poll["team_id"], me, "poll_closed", f'Closed poll "{poll["question"]}"')
    return ok(_polls_payload([_get_poll_row(poll_id)], me)[0])


# ----------------------------------------------------------- announcements --
def _announcement_dict(row):
    return {"id": row["id"], "team_id": row["team_id"], "title": row["title"], "body": row["body"],
            "author": _user(row["author_id"], row["author_name"]), "created_at": iso(row["created_at"])}


ANNOUNCEMENT_SELECT = ("SELECT a.*, u.name AS author_name FROM announcements a "
                       "JOIN users u ON u.user_id = a.author_id")


@bp.get("/teams/<int:team_id>/announcements")
@jwt_required()
def list_announcements(team_id):
    require_member(team_id)
    rows = query(ANNOUNCEMENT_SELECT + " WHERE a.team_id = %s ORDER BY a.created_at DESC, a.id DESC", (team_id,))
    return ok([_announcement_dict(r) for r in rows])


@bp.post("/teams/<int:team_id>/announcements")
@jwt_required()
def post_announcement(team_id):
    me = uid()
    member = require_member(team_id, me)
    if member["role"] not in IS_MANAGER:
        raise forbidden("Only team owners and admins can post announcements.")
    data = json_body()
    title = clean_str(data, "title", required=True, max_len=200)
    body = clean_str(data, "body", required=True, max_len=5000)
    with transaction():
        new_id = execute("INSERT INTO announcements (team_id, author_id, title, body) VALUES (%s,%s,%s,%s)",
                         (team_id, me, title, body))
        notify_team(team_id, "announcement", title, body, exclude_user_id=me)
        log_activity(team_id, me, "announcement_posted", f'Posted announcement "{title}"')
    return created(_announcement_dict(query_one(ANNOUNCEMENT_SELECT + " WHERE a.id = %s", (new_id,))))


@bp.delete("/announcements/<int:announcement_id>")
@jwt_required()
def delete_announcement(announcement_id):
    me = uid()
    row = query_one("SELECT * FROM announcements WHERE id = %s", (announcement_id,))
    if not row:
        raise not_found("Announcement")
    member = require_member(row["team_id"], me)
    if member["role"] not in IS_MANAGER:
        raise forbidden("Only team owners and admins can delete announcements.")
    with transaction():
        execute("DELETE FROM announcements WHERE id = %s", (announcement_id,))
        log_activity(row["team_id"], me, "announcement_deleted", f'Deleted announcement "{row["title"]}"')
    return ok({"deleted": True})


# ---------------------------------------------------------------- activity --
def _activity_dict(row, with_team=False):
    item = {"id": row["id"], "team_id": row["team_id"],
            "user": _user(row["user_id"], row["user_name"]) if row["user_id"] else None,
            "action": row["action"], "detail": row["detail"], "created_at": iso(row["created_at"])}
    if with_team:
        item["team"] = {"id": row["team_id"], "name": row["team_name"]}
    return item


ACTIVITY_SELECT = ("SELECT l.*, u.name AS user_name, tm.name AS team_name FROM activity_log l "
                   "JOIN teams tm ON tm.id = l.team_id LEFT JOIN users u ON u.user_id = l.user_id")


@bp.get("/teams/<int:team_id>/activity")
@jwt_required()
def list_activity(team_id):
    require_member(team_id)
    limit = clean_int(request.args, "limit", minimum=1, maximum=200) or 50
    rows = query(ACTIVITY_SELECT + " WHERE l.team_id = %s ORDER BY l.created_at DESC, l.id DESC LIMIT %s",
                 (team_id, limit))
    return ok([_activity_dict(r) for r in rows])


# ----------------------------------------------------------------- summary --
@bp.get("/workspace/summary")
@jwt_required()
def workspace_summary():
    me = uid()
    team_ids = [m["team_id"] for m in query("SELECT team_id FROM team_members WHERE user_id = %s", (me,))]
    if not team_ids:
        return ok({"my_tasks": [], "upcoming_deadlines": [], "open_polls": [], "recent_activity": []})
    marks = _placeholders(team_ids)
    today = date.today()

    my_tasks = query(TASK_SELECT + f" WHERE t.assignee_id = %s AND t.status <> 'done' AND t.team_id IN ({marks})"
                     + TASK_ORDER + " LIMIT 50", (me, *team_ids))
    upcoming = query(TASK_SELECT + f" WHERE t.status <> 'done' AND t.due_date BETWEEN %s AND %s "
                     f"AND t.team_id IN ({marks}) ORDER BY t.due_date, t.id LIMIT 50",
                     (today, today + timedelta(days=7), *team_ids))
    polls = query(POLL_SELECT + f" WHERE p.status = 'open' AND (p.closes_at IS NULL OR p.closes_at > %s) "
                  f"AND p.team_id IN ({marks}) ORDER BY p.id DESC LIMIT 20", (datetime.now(), *team_ids))
    activity = query(ACTIVITY_SELECT + f" WHERE l.team_id IN ({marks}) ORDER BY l.created_at DESC, l.id DESC LIMIT 15",
                     tuple(team_ids))

    return ok({
        "my_tasks": [_task_dict(r, True) for r in my_tasks],
        "upcoming_deadlines": [_task_dict(r, True) for r in upcoming],
        "open_polls": _polls_payload(polls, me, True),
        "recent_activity": [_activity_dict(r, True) for r in activity],
    })
