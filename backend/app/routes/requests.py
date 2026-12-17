"""Applications (user -> team) and invitations (team -> user): list, accept, reject, withdraw, decline, revoke.

Creating them is done elsewhere (routes/discover.py). Accepting is the delicate part: it runs in ONE
transaction that locks the team row, so two people can never fill the same last slot.
"""
from flask import Blueprint, request
from flask_jwt_extended import jwt_required

from ..db import execute, execute_count, query, query_one, transaction
from ..utils import (bad_request, conflict, forbidden, get_membership, initials, log_activity, not_found, notify,
                     notify_team, ok, require_team_role, uid)

bp = Blueprint("requests", __name__, url_prefix="/api")

APP_STATUSES = ("pending", "accepted", "rejected", "withdrawn")
INV_STATUSES = ("pending", "accepted", "declined", "revoked")

APP_SQL = (
    "SELECT a.*, t.name AS team_name, u.name AS user_name, u.course AS user_course, r.role_title "
    "FROM applications a JOIN teams t ON t.id = a.team_id JOIN users u ON u.user_id = a.user_id "
    "LEFT JOIN team_requirements r ON r.id = a.requirement_id")
INV_SQL = (
    "SELECT i.*, t.name AS team_name, iu.name AS invitee_name, ib.name AS inviter_name "
    "FROM invitations i JOIN teams t ON t.id = i.team_id JOIN users iu ON iu.user_id = i.user_id "
    "JOIN users ib ON ib.user_id = i.invited_by")


# ------------------------------------------------------------- serializers --
def brief(user_id, name):
    return {"id": user_id, "name": name, "initials": initials(name)}


def team_brief(row):
    return {"id": row["team_id"], "name": row["team_name"], "initials": initials(row["team_name"])}


def application_dict(row):
    skills = query("SELECT s.name FROM user_skills us JOIN skills s ON s.id = us.skill_id "
                   "WHERE us.user_id = %s ORDER BY s.name", (row["user_id"],))
    applicant = brief(row["user_id"], row["user_name"])
    applicant["course"] = row["user_course"]
    applicant["skills"] = [s["name"] for s in skills]
    return {"id": row["id"], "team": team_brief(row), "applicant": applicant, "message": row["message"],
            "status": row["status"], "requirement_id": row["requirement_id"], "requirement_title": row["role_title"],
            "emergency_id": row["emergency_id"], "created_at": row["created_at"]}


def invitation_dict(row):
    return {"id": row["id"], "team": team_brief(row), "invited_user": brief(row["user_id"], row["invitee_name"]),
            "invited_by": brief(row["invited_by"], row["inviter_name"]), "message": row["message"],
            "status": row["status"], "requirement_id": row["requirement_id"], "created_at": row["created_at"]}


def get_application_or_404(application_id):
    row = query_one(APP_SQL + " WHERE a.id = %s", (application_id,))
    if not row:
        raise not_found("Application")
    return row


def get_invitation_or_404(invitation_id):
    row = query_one(INV_SQL + " WHERE i.id = %s", (invitation_id,))
    if not row:
        raise not_found("Invitation")
    return row


def status_filter(allowed):
    status = request.args.get("status")
    if status and status not in allowed:
        raise bad_request("Invalid status filter.", {"status": f"Use one of {list(allowed)}."})
    return status


def set_status_if_pending(table, row_id, new_status, extra_sql="", extra_params=()):
    """Move a row from 'pending' to new_status. 409 if someone else already changed it."""
    changed = execute_count(f"UPDATE {table} SET status = %s{extra_sql} WHERE id = %s AND status = 'pending'",
                            (new_status, *extra_params, row_id))
    if not changed:
        raise conflict("This request is no longer pending.")


# ---------------------------------------------------------- joining a team --
def add_member_locked(team, user_id, requirement_id, emergency_id):
    """Add `user_id` to a team. Call ONLY inside `with transaction():` after locking the team row (FOR UPDATE).

    Checks capacity and duplicates, inserts the member, uses up one slot of the linked requirement /
    emergency request, tells the team and writes the activity log.
    """
    team_id = team["id"]
    count = query_one("SELECT COUNT(*) AS n FROM team_members WHERE team_id = %s FOR UPDATE", (team_id,))["n"]
    if count >= team["capacity"]:
        raise conflict("Team is full")
    if get_membership(team_id, user_id):
        raise conflict("That user is already a member of this team.")
    execute("INSERT INTO team_members (team_id, user_id, role) VALUES (%s, %s, 'member')", (team_id, user_id))
    # the user is in now: close any other pending application / invitation for this team
    execute("UPDATE applications SET status = 'accepted' WHERE team_id = %s AND user_id = %s AND status = 'pending'", (team_id, user_id))
    execute("UPDATE invitations SET status = 'accepted' WHERE team_id = %s AND user_id = %s AND status = 'pending'", (team_id, user_id))

    # use up one slot of the linked requirement (slots must stay >= 1, so the last slot closes it)
    if requirement_id:
        req = query_one("SELECT * FROM team_requirements WHERE id = %s AND team_id = %s FOR UPDATE",
                        (requirement_id, team_id))
        if req and req["is_open"]:
            if req["slots"] > 1:
                execute("UPDATE team_requirements SET slots = %s WHERE id = %s", (req["slots"] - 1, req["id"]))
            else:
                execute("UPDATE team_requirements SET is_open = 0 WHERE id = %s", (req["id"],))
    # same for an emergency request: 0 slots left means 'filled'
    if emergency_id:
        em = query_one("SELECT * FROM emergency_requests WHERE id = %s AND team_id = %s FOR UPDATE",
                       (emergency_id, team_id))
        if em and em["status"] == "open":
            left = max(em["slots"] - 1, 0)
            execute("UPDATE emergency_requests SET slots = %s, status = %s WHERE id = %s",
                    (left, "filled" if left == 0 else "open", em["id"]))

    name = query_one("SELECT name FROM users WHERE user_id = %s", (user_id,))["name"]
    notify_team(team_id, "team", f"{name} joined {team['name']}", None, exclude_user_id=user_id)
    log_activity(team_id, user_id, "member_joined", f"{name} joined the team")


# ------------------------------------------------------------- applications --
@bp.get("/teams/<int:team_id>/applications")
@jwt_required()
def team_applications(team_id):
    require_team_role(team_id, "owner", "admin")
    status = status_filter(APP_STATUSES)
    sql, params = APP_SQL + " WHERE a.team_id = %s", [team_id]
    if status:
        sql += " AND a.status = %s"
        params.append(status)
    rows = query(sql + " ORDER BY a.created_at DESC, a.id DESC", params)
    return ok([application_dict(r) for r in rows])


@bp.get("/applications/mine")
@jwt_required()
def my_applications():
    rows = query(APP_SQL + " WHERE a.user_id = %s ORDER BY a.updated_at DESC, a.id DESC", (uid(),))
    return ok([application_dict(r) for r in rows])


@bp.post("/applications/<int:application_id>/accept")
@jwt_required()
def accept_application(application_id):
    me = uid()
    row = get_application_or_404(application_id)
    require_team_role(row["team_id"], "owner", "admin")
    with transaction():
        team = query_one("SELECT * FROM teams WHERE id = %s FOR UPDATE", (row["team_id"],))  # lock first
        if not team:
            raise not_found("Team")
        fresh = query_one("SELECT * FROM applications WHERE id = %s FOR UPDATE", (application_id,))
        if not fresh or fresh["status"] != "pending":
            raise conflict("This application is no longer pending.")
        add_member_locked(team, fresh["user_id"], fresh["requirement_id"], fresh["emergency_id"])
        execute("UPDATE applications SET status = 'accepted', decided_by = %s WHERE id = %s", (me, application_id))
        notify(fresh["user_id"], "application", f"You joined {team['name']}",
               "Your application was accepted.", team["id"], "my-teams")
    return ok(application_dict(get_application_or_404(application_id)))


@bp.post("/applications/<int:application_id>/reject")
@jwt_required()
def reject_application(application_id):
    me = uid()
    row = get_application_or_404(application_id)
    require_team_role(row["team_id"], "owner", "admin")
    with transaction():
        set_status_if_pending("applications", application_id, "rejected", ", decided_by = %s", (me,))
        notify(row["user_id"], "application", f"Application to {row['team_name']} declined",
               "The team did not accept your application this time.", row["team_id"], "my-teams")
    return ok(application_dict(get_application_or_404(application_id)))


@bp.post("/applications/<int:application_id>/withdraw")
@jwt_required()
def withdraw_application(application_id):
    me = uid()
    row = get_application_or_404(application_id)
    if row["user_id"] != me:
        raise forbidden("You can only withdraw your own applications.")
    with transaction():
        set_status_if_pending("applications", application_id, "withdrawn")
        managers = query("SELECT user_id FROM team_members WHERE team_id = %s AND role IN ('owner','admin')",
                         (row["team_id"],))
        for m in managers:
            notify(m["user_id"], "application", f"{row['user_name']} withdrew their application",
                   f"Application to {row['team_name']} was withdrawn.", row["team_id"], "my-teams")
    return ok(application_dict(get_application_or_404(application_id)))


# -------------------------------------------------------------- invitations --
@bp.get("/invitations/mine")
@jwt_required()
def my_invitations():
    status = status_filter(INV_STATUSES)
    sql, params = INV_SQL + " WHERE i.user_id = %s", [uid()]
    if status:
        sql += " AND i.status = %s"
        params.append(status)
    rows = query(sql + " ORDER BY i.created_at DESC, i.id DESC", params)
    return ok([invitation_dict(r) for r in rows])


@bp.get("/teams/<int:team_id>/invitations")
@jwt_required()
def team_invitations(team_id):
    require_team_role(team_id, "owner", "admin")
    status = status_filter(INV_STATUSES)
    sql, params = INV_SQL + " WHERE i.team_id = %s", [team_id]
    if status:
        sql += " AND i.status = %s"
        params.append(status)
    rows = query(sql + " ORDER BY i.created_at DESC, i.id DESC", params)
    return ok([invitation_dict(r) for r in rows])


@bp.post("/invitations/<int:invitation_id>/accept")
@jwt_required()
def accept_invitation(invitation_id):
    me = uid()
    row = get_invitation_or_404(invitation_id)
    if row["user_id"] != me:
        raise forbidden("This invitation is not for you.")
    with transaction():
        team = query_one("SELECT * FROM teams WHERE id = %s FOR UPDATE", (row["team_id"],))  # lock first
        if not team:
            raise not_found("Team")
        fresh = query_one("SELECT * FROM invitations WHERE id = %s FOR UPDATE", (invitation_id,))
        if not fresh or fresh["status"] != "pending":
            raise conflict("This invitation is no longer pending.")
        add_member_locked(team, me, fresh["requirement_id"], None)
        execute("UPDATE invitations SET status = 'accepted' WHERE id = %s", (invitation_id,))
        notify(row["invited_by"], "invitation", f"{row['invitee_name']} accepted your invitation",
               f"They joined {team['name']}.", team["id"], "my-teams")
    return ok(invitation_dict(get_invitation_or_404(invitation_id)))


@bp.post("/invitations/<int:invitation_id>/decline")
@jwt_required()
def decline_invitation(invitation_id):
    row = get_invitation_or_404(invitation_id)
    if row["user_id"] != uid():
        raise forbidden("This invitation is not for you.")
    with transaction():
        set_status_if_pending("invitations", invitation_id, "declined")
        notify(row["invited_by"], "invitation", f"{row['invitee_name']} declined your invitation",
               f"Invitation to {row['team_name']} was declined.", row["team_id"], "my-teams")
    return ok(invitation_dict(get_invitation_or_404(invitation_id)))


@bp.post("/invitations/<int:invitation_id>/revoke")
@jwt_required()
def revoke_invitation(invitation_id):
    row = get_invitation_or_404(invitation_id)
    require_team_role(row["team_id"], "owner", "admin")
    with transaction():
        set_status_if_pending("invitations", invitation_id, "revoked")
        notify(row["user_id"], "invitation", f"Invitation to {row['team_name']} was withdrawn", None,
               row["team_id"], "my-teams")
    return ok(invitation_dict(get_invitation_or_404(invitation_id)))
