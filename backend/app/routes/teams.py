"""Team management: create / list / view / edit / delete teams, members and recruitment requirements.

Permissions follow the matrix in AI_LOGS/API_CONTRACTS.md (owner > admin > member > non-member).
Applications and invitations live in routes/requests.py.
"""
from flask import Blueprint, request
from flask_jwt_extended import jwt_required

from ..db import execute, query, query_one, transaction
from ..utils import (bad_request, clean_bool, clean_enum, clean_int, clean_str, clean_str_list, conflict, created,
                     forbidden, get_membership, get_or_create_skill_ids, get_team_or_404, initials, json_body,
                     log_activity, member_count, not_found, notify, notify_team, ok, require_member,
                     require_team_role, uid)

bp = Blueprint("teams", __name__, url_prefix="/api")

EVENT_TYPES = ("Hackathon", "Project", "Competition", "Research")


# ------------------------------------------------------------- serializers --
def brief(user_id, name):
    return {"id": user_id, "name": name, "initials": initials(name)}


def csv_to_list(text):
    return [s.strip() for s in text.split(",") if s.strip()] if text else []


def team_skill_names(team_id):
    rows = query("SELECT s.name FROM team_skills ts JOIN skills s ON s.id = ts.skill_id "
                 "WHERE ts.team_id = %s ORDER BY s.name", (team_id,))
    return [r["name"] for r in rows]


def team_summary(team, viewer_id):
    """The 'Team (list)' shape from the API contract."""
    team_id = team["id"]
    owner = query_one("SELECT user_id, name FROM users WHERE user_id = %s", (team["owner_id"],))
    count = member_count(team_id)
    open_roles = query_one("SELECT COALESCE(SUM(slots), 0) AS n FROM team_requirements WHERE team_id = %s AND is_open = 1",
                           (team_id,))["n"]
    membership = get_membership(team_id, viewer_id)
    application = query_one("SELECT status FROM applications WHERE team_id = %s AND user_id = %s", (team_id, viewer_id))
    invitation = query_one("SELECT status FROM invitations WHERE team_id = %s AND user_id = %s", (team_id, viewer_id))
    return {
        "id": team_id,
        "name": team["name"],
        "initials": initials(team["name"]),
        "event_type": team["event_type"],
        "event_name": team["event_name"],
        "description": team["description"],
        "capacity": team["capacity"],
        "member_count": count,
        "open_slots": max(team["capacity"] - count, 0),
        "is_recruiting": bool(team["is_recruiting"]),
        "open_roles": int(open_roles),
        "skills": team_skill_names(team_id),
        "owner": brief(owner["user_id"], owner["name"]),
        "viewer": {
            "is_member": membership is not None,
            "role": membership["role"] if membership else None,
            "application_status": application["status"] if application else None,
            "invitation_status": invitation["status"] if invitation else None,
        },
    }


def member_list(team_id, full):
    """Members of a team. Non-members only get names (full=False)."""
    rows = query(
        "SELECT u.user_id, u.name, u.availability, m.role, m.title, m.joined_at "
        "FROM team_members m JOIN users u ON u.user_id = m.user_id WHERE m.team_id = %s "
        "ORDER BY FIELD(m.role, 'owner', 'admin', 'member'), m.joined_at", (team_id,))
    out = []
    for r in rows:
        item = brief(r["user_id"], r["name"])
        item["role"] = r["role"]
        item["title"] = r["title"] if full else None
        item["availability"] = r["availability"] if full else None
        item["joined_at"] = r["joined_at"] if full else None
        out.append(item)
    return out


def requirement_dict(row):
    return {"id": row["id"], "team_id": row["team_id"], "role_title": row["role_title"],
            "skills": csv_to_list(row["skills"]), "slots": row["slots"], "is_open": bool(row["is_open"])}


def open_emergencies(team, viewer_id):
    rows = query(
        "SELECT e.*, u.name AS creator_name FROM emergency_requests e JOIN users u ON u.user_id = e.created_by "
        "WHERE e.team_id = %s AND e.status = 'open' AND e.deadline > NOW() ORDER BY e.deadline", (team["id"],))
    out = []
    for e in rows:
        app = query_one("SELECT status FROM applications WHERE emergency_id = %s AND user_id = %s", (e["id"], viewer_id))
        out.append({
            "id": e["id"],
            "team": {"id": team["id"], "name": team["name"], "initials": initials(team["name"]),
                     "event_type": team["event_type"], "event_name": team["event_name"]},
            "title": e["title"], "role_needed": e["role_needed"], "skills": csv_to_list(e["skills"]),
            "slots": e["slots"], "description": e["description"], "deadline": e["deadline"], "status": e["status"],
            "created_by": brief(e["created_by"], e["creator_name"]), "created_at": e["created_at"],
            "viewer": {"application_status": app["status"] if app else None},
        })
    return out


def team_detail(team_id, viewer_id):
    """The 'Team (detail)' shape: summary + members, requirements, open emergency requests, my role, permissions."""
    team = get_team_or_404(team_id)
    data = team_summary(team, viewer_id)
    role = data["viewer"]["role"]
    data["members"] = member_list(team_id, full=role is not None)
    data["requirements"] = [requirement_dict(r) for r in
                            query("SELECT * FROM team_requirements WHERE team_id = %s ORDER BY id", (team_id,))]
    data["emergency"] = open_emergencies(team, viewer_id)
    data["my_role"] = role
    is_manager = role in ("owner", "admin")
    data["permissions"] = {"can_edit": is_manager, "can_manage_members": is_manager, "can_delete": role == "owner"}
    return data


def set_team_skills(team_id, names):
    execute("DELETE FROM team_skills WHERE team_id = %s", (team_id,))
    for skill_id in get_or_create_skill_ids(names):
        execute("INSERT IGNORE INTO team_skills (team_id, skill_id) VALUES (%s, %s)", (team_id, skill_id))


# --------------------------------------------------------------- team CRUD --
def read_team_fields(data, partial=False):
    """Validate team fields. With partial=True only the keys present in `data` are checked (for PUT)."""
    def want(field):
        return not partial or field in data

    out = {}
    if want("name"):
        out["name"] = clean_str(data, "name", required=True, max_len=120, min_len=2)
    if want("event_type"):
        out["event_type"] = clean_enum(data, "event_type", EVENT_TYPES, required=True)
    if want("event_name"):
        out["event_name"] = clean_str(data, "event_name", max_len=150)
    if want("description"):
        out["description"] = clean_str(data, "description", required=True, max_len=2000)
    if want("capacity"):
        out["capacity"] = clean_int(data, "capacity", required=True, minimum=2, maximum=50)
    if want("is_recruiting"):
        out["is_recruiting"] = 1 if clean_bool(data, "is_recruiting", default=True) else 0
    if want("skills"):
        out["skills"] = clean_str_list(data, "skills")
    return out


@bp.post("/teams")
@jwt_required()
def create_team():
    me = uid()
    f = read_team_fields(json_body())
    with transaction():
        team_id = execute(
            "INSERT INTO teams (name, event_type, event_name, description, capacity, is_recruiting, owner_id) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s)",
            (f["name"], f["event_type"], f["event_name"], f["description"], f["capacity"], f["is_recruiting"], me))
        execute("INSERT INTO team_members (team_id, user_id, role) VALUES (%s, %s, 'owner')", (team_id, me))
        set_team_skills(team_id, f["skills"])
        log_activity(team_id, me, "team_created", f"Created team {f['name']}")
    return created(team_detail(team_id, me))


@bp.get("/teams/mine")
@jwt_required()
def my_teams():
    me = uid()
    scope = request.args.get("scope", "all")
    if scope not in ("joined", "created", "all"):
        raise bad_request("scope must be joined, created or all.", {"scope": "Use joined, created or all."})
    sql = ("SELECT t.* FROM teams t JOIN team_members m ON m.team_id = t.id WHERE m.user_id = %s")
    if scope == "created":
        sql += " AND m.role = 'owner'"
    elif scope == "joined":
        sql += " AND m.role <> 'owner'"
    sql += " ORDER BY t.created_at DESC, t.id DESC"
    return ok([team_summary(t, me) for t in query(sql, (me,))])


@bp.get("/teams/<int:team_id>")
@jwt_required()
def get_team(team_id):
    return ok(team_detail(team_id, uid()))


@bp.put("/teams/<int:team_id>")
@jwt_required()
def update_team(team_id):
    me = uid()
    require_team_role(team_id, "owner", "admin")
    f = read_team_fields(json_body(), partial=True)
    if "capacity" in f and f["capacity"] < member_count(team_id):
        raise bad_request("Capacity cannot be lower than the current number of members.",
                          {"capacity": f"Team already has {member_count(team_id)} members."})
    skills = f.pop("skills", None)
    with transaction():
        if f:  # column names come from read_team_fields (fixed list), values are parameters
            sets = ", ".join(f"{col} = %s" for col in f)
            execute(f"UPDATE teams SET {sets} WHERE id = %s", (*f.values(), team_id))
        if skills is not None:
            set_team_skills(team_id, skills)
        log_activity(team_id, me, "team_updated", "Updated team details")
    return ok(team_detail(team_id, me))


@bp.delete("/teams/<int:team_id>")
@jwt_required()
def delete_team(team_id):
    me = uid()
    team = get_team_or_404(team_id)
    require_team_role(team_id, "owner")
    others = [m["user_id"] for m in query("SELECT user_id FROM team_members WHERE team_id = %s", (team_id,))
              if m["user_id"] != me]
    with transaction():
        for user_id in others:  # team_id is not stored: the team is about to disappear
            notify(user_id, "team", f"Team {team['name']} was deleted", "The owner deleted this team.", None, "my-teams")
        execute("DELETE FROM teams WHERE id = %s", (team_id,))  # cascades members, tasks, polls ...
    return ok({"deleted": True})


@bp.post("/teams/<int:team_id>/leave")
@jwt_required()
def leave_team(team_id):
    me = uid()
    team = get_team_or_404(team_id)
    membership = require_member(team_id)
    if membership["role"] == "owner":
        raise conflict("The owner cannot leave. Transfer ownership or delete the team first.")
    me_row = query_one("SELECT name FROM users WHERE user_id = %s", (me,))
    with transaction():
        execute("DELETE FROM team_members WHERE team_id = %s AND user_id = %s", (team_id, me))
        log_activity(team_id, me, "member_left", f"{me_row['name']} left the team")
        notify_team(team_id, "team", f"{me_row['name']} left {team['name']}", None, exclude_user_id=me)
    return ok({"left": True})


@bp.post("/teams/<int:team_id>/transfer")
@jwt_required()
def transfer_team(team_id):
    me = uid()
    team = get_team_or_404(team_id)
    require_team_role(team_id, "owner")
    target = clean_int(json_body(), "user_id", required=True, minimum=1)
    if target == me:
        raise bad_request("You already own this team.", {"user_id": "Pick another member."})
    if not get_membership(team_id, target):
        raise bad_request("The new owner must be a member of the team.", {"user_id": "Not a member of this team."})
    new_owner = query_one("SELECT name FROM users WHERE user_id = %s", (target,))
    with transaction():
        execute("UPDATE team_members SET role = 'owner' WHERE team_id = %s AND user_id = %s", (team_id, target))
        execute("UPDATE team_members SET role = 'admin' WHERE team_id = %s AND user_id = %s", (team_id, me))
        execute("UPDATE teams SET owner_id = %s WHERE id = %s", (target, team_id))
        log_activity(team_id, me, "ownership_transferred", f"Ownership moved to {new_owner['name']}")
        notify(target, "team", f"You now own {team['name']}", "Ownership of the team was transferred to you.",
               team_id, "my-teams")
    return ok(team_detail(team_id, me))


# ----------------------------------------------------------------- members --
@bp.get("/teams/<int:team_id>/members")
@jwt_required()
def list_members(team_id):
    get_team_or_404(team_id)
    return ok(member_list(team_id, full=get_membership(team_id, uid()) is not None))


def get_member_or_404(team_id, user_id):
    row = get_membership(team_id, user_id)
    if not row:
        raise not_found("Member")
    return row


@bp.patch("/teams/<int:team_id>/members/<int:user_id>")
@jwt_required()
def update_member(team_id, user_id):
    me = uid()
    team = get_team_or_404(team_id)
    my_role = require_team_role(team_id, "owner", "admin")["role"]
    target = get_member_or_404(team_id, user_id)
    data = json_body()
    role = clean_enum(data, "role", ("admin", "member"))
    title_given = "title" in data
    title = clean_str(data, "title", max_len=80)
    if role is None and not title_given:
        raise bad_request("Nothing to update.", {"role": "Send role and/or title."})

    # admins: titles of plain members only. owners: everything except making someone else owner.
    if my_role == "admin":
        if role is not None:
            raise forbidden("Only the owner can change roles.")
        if target["role"] != "member":
            raise forbidden("Admins can only edit the title of regular members.")
    if role is not None and target["role"] == "owner":
        raise forbidden("The owner's role cannot be changed. Transfer ownership instead.")

    with transaction():
        if role is not None and role != target["role"]:
            execute("UPDATE team_members SET role = %s WHERE team_id = %s AND user_id = %s", (role, team_id, user_id))
            log_activity(team_id, me, "role_changed", f"Member role changed to {role}")
            if user_id != me:
                notify(user_id, "team", f"Your role in {team['name']} changed", f"You are now {role}.",
                       team_id, "my-teams")
        if title_given:
            execute("UPDATE team_members SET title = %s WHERE team_id = %s AND user_id = %s", (title, team_id, user_id))
            if user_id != me:
                notify(user_id, "team", f"Your title in {team['name']} changed",
                       f"Your title is now: {title}" if title else "Your title was cleared.", team_id, "my-teams")
    return ok(next(m for m in member_list(team_id, full=True) if m["id"] == user_id))


@bp.delete("/teams/<int:team_id>/members/<int:user_id>")
@jwt_required()
def remove_member(team_id, user_id):
    me = uid()
    team = get_team_or_404(team_id)
    my_role = require_team_role(team_id, "owner", "admin")["role"]
    target = get_member_or_404(team_id, user_id)
    if user_id == me:
        raise bad_request("Use 'Leave team' to remove yourself.")
    if target["role"] == "owner" or (my_role == "admin" and target["role"] != "member"):
        raise forbidden("You cannot remove that member.")
    name = query_one("SELECT name FROM users WHERE user_id = %s", (user_id,))["name"]
    with transaction():
        execute("DELETE FROM team_members WHERE team_id = %s AND user_id = %s", (team_id, user_id))
        log_activity(team_id, me, "member_removed", f"{name} was removed from the team")
        notify(user_id, "team", f"You were removed from {team['name']}", None, None, "my-teams")
    return ok({"removed": True})


# ------------------------------------------------------------ requirements --
def read_requirement(data, existing=None):
    """Validate requirement fields; on update, missing fields keep their current value."""
    if existing and "role_title" not in data:
        role_title = existing["role_title"]
    else:
        role_title = clean_str(data, "role_title", required=True, max_len=100)
    if existing and "skills" not in data:
        skills_csv = existing["skills"]
    else:
        skills_csv = ", ".join(clean_str_list(data, "skills", max_items=15)) or None
        if skills_csv and len(skills_csv) > 255:
            raise bad_request("Too many skills.", {"skills": "Keep the skill list under 255 characters."})
    if existing and "slots" not in data:
        slots = existing["slots"]
    else:
        slots = clean_int(data, "slots", minimum=1, maximum=20) or 1
    if existing and "is_open" not in data:
        is_open = existing["is_open"]
    else:
        is_open = 1 if clean_bool(data, "is_open", default=True) else 0
    return role_title, skills_csv, slots, is_open


def get_requirement_or_404(team_id, requirement_id):
    row = query_one("SELECT * FROM team_requirements WHERE id = %s AND team_id = %s", (requirement_id, team_id))
    if not row:
        raise not_found("Requirement")
    return row


@bp.get("/teams/<int:team_id>/requirements")
@jwt_required()
def list_requirements(team_id):
    get_team_or_404(team_id)
    rows = query("SELECT * FROM team_requirements WHERE team_id = %s ORDER BY id", (team_id,))
    return ok([requirement_dict(r) for r in rows])


@bp.post("/teams/<int:team_id>/requirements")
@jwt_required()
def add_requirement(team_id):
    me = uid()
    require_team_role(team_id, "owner", "admin")
    role_title, skills, slots, is_open = read_requirement(json_body())
    req_id = execute("INSERT INTO team_requirements (team_id, role_title, skills, slots, is_open) VALUES (%s,%s,%s,%s,%s)",
                     (team_id, role_title, skills, slots, is_open))
    log_activity(team_id, me, "requirement_added", f"Now looking for: {role_title}")
    return created(requirement_dict(get_requirement_or_404(team_id, req_id)))


@bp.put("/teams/<int:team_id>/requirements/<int:requirement_id>")
@jwt_required()
def update_requirement(team_id, requirement_id):
    require_team_role(team_id, "owner", "admin")
    existing = get_requirement_or_404(team_id, requirement_id)
    role_title, skills, slots, is_open = read_requirement(json_body(), existing)
    execute("UPDATE team_requirements SET role_title = %s, skills = %s, slots = %s, is_open = %s WHERE id = %s",
            (role_title, skills, slots, is_open, requirement_id))
    return ok(requirement_dict(get_requirement_or_404(team_id, requirement_id)))


@bp.delete("/teams/<int:team_id>/requirements/<int:requirement_id>")
@jwt_required()
def delete_requirement(team_id, requirement_id):
    require_team_role(team_id, "owner", "admin")
    get_requirement_or_404(team_id, requirement_id)
    execute("DELETE FROM team_requirements WHERE id = %s", (requirement_id,))
    return ok({"deleted": True})
