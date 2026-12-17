"""Profile & settings: own profile, availability, privacy, notification preferences, projects,
public profile (GET /users/<id>) and skill autocomplete."""
from flask import Blueprint, request
from flask_jwt_extended import jwt_required

from ..db import execute, execute_count, query, query_one, transaction
from ..utils import (bad_request, clean_bool, clean_enum, clean_int, clean_str, clean_url, created,
                     get_or_create_skill_ids, initials, iso, json_body, not_found, ok, uid)

bp = Blueprint("profile", __name__, url_prefix="/api")

LEVELS = ("beginner", "intermediate", "advanced")
AVAILABILITY = ("available", "busy")
PREF_KEYS = ("applications", "invitations", "tasks", "polls", "announcements")


# ---------------------------------------------------------------- helpers --
def _skills_of(user_id):
    return query(
        "SELECT s.name, us.proficiency FROM user_skills us JOIN skills s ON s.id = us.skill_id "
        "WHERE us.user_id = %s ORDER BY s.name", (user_id,))


def _interests_of(user_id):
    return [r["interest"] for r in query(
        "SELECT interest FROM user_interests WHERE user_id = %s ORDER BY interest", (user_id,))]


def _project(row):
    return {"id": row["id"], "title": row["title"], "description": row["description"],
            "project_url": row["project_url"]}


def _projects_of(user_id):
    rows = query("SELECT id, title, description, project_url FROM user_projects "
                 "WHERE user_id = %s ORDER BY id", (user_id,))
    return [_project(r) for r in rows]


def _own_profile(user_id):
    u = query_one("SELECT * FROM users WHERE user_id = %s", (user_id,))
    if not u:
        raise not_found("User")
    return {
        "id": u["user_id"], "name": u["name"], "email": u["email"], "initials": initials(u["name"]),
        "course": u["course"], "location": u["location"], "bio": u["bio"],
        "github_url": u["github_url"], "linkedin_url": u["linkedin_url"], "portfolio_url": u["portfolio_url"],
        "experience_level": u["experience_level"], "exp_yrs": u["exp_yrs"],
        "achievements": u["achievements"], "preferred_events": u["preferred_events"],
        "availability": u["availability"],
        "is_discoverable": bool(u["is_discoverable"]), "show_email": bool(u["show_email"]),
        "skills": _skills_of(user_id), "interests": _interests_of(user_id), "projects": _projects_of(user_id),
    }


def _clean_skills(data):
    """[{name, proficiency}] (plain strings allowed too) -> de-duplicated list of (name, proficiency)."""
    raw = data.get("skills")
    if not isinstance(raw, list):
        raise bad_request("skills must be a list.", {"skills": "Must be a list."})
    if len(raw) > 40:
        raise bad_request("Too many skills.", {"skills": "At most 40 skills."})
    out, seen = [], set()
    for item in raw:
        if isinstance(item, str):
            item = {"name": item}
        if not isinstance(item, dict):
            raise bad_request("Invalid skill.", {"skills": "Each skill needs a name."})
        name = clean_str(item, "name", max_len=80)
        if name is None:
            continue
        level = clean_enum(item, "proficiency", LEVELS, default="beginner")
        if name.lower() not in seen:
            seen.add(name.lower())
            out.append((name, level))
    return out


def _clean_interests(data):
    raw = data.get("interests")
    if not isinstance(raw, list):
        raise bad_request("interests must be a list.", {"interests": "Must be a list."})
    out, seen = [], set()
    for item in raw:
        if not isinstance(item, str):
            raise bad_request("interests must be text.", {"interests": "Must contain text only."})
        item = item.strip()
        if len(item) > 80:
            raise bad_request("Interest too long.", {"interests": "Items must be at most 80 characters."})
        if item and item.lower() not in seen:
            seen.add(item.lower())
            out.append(item)
    if len(out) > 30:
        raise bad_request("Too many interests.", {"interests": "At most 30 interests."})
    return out


def _clean_project(data, creating):
    title = clean_str(data, "title", required=True, max_len=150)
    return title, clean_str(data, "description", max_len=2000), clean_url(data, "project_url")


# ---------------------------------------------------------------- profile --
@bp.get("/profile")
@jwt_required()
def get_profile():
    return ok(_own_profile(uid()))


@bp.put("/profile")
@jwt_required()
def update_profile():
    me, data = uid(), json_body()
    updates = {}  # column -> value, only for fields that were sent
    if "name" in data:
        updates["name"] = clean_str(data, "name", required=True, max_len=100, min_len=2)
    for field, max_len in (("course", 120), ("location", 120), ("bio", 2000),
                           ("achievements", 2000), ("preferred_events", 255)):
        if field in data:
            updates[field] = clean_str(data, field, max_len=max_len)
    for field in ("github_url", "linkedin_url", "portfolio_url"):
        if field in data:
            updates[field] = clean_url(data, field)
    if "experience_level" in data:
        updates["experience_level"] = clean_enum(data, "experience_level", LEVELS, required=True)
    if "availability" in data:
        updates["availability"] = clean_enum(data, "availability", AVAILABILITY, required=True)
    if "exp_yrs" in data:
        updates["exp_yrs"] = clean_int(data, "exp_yrs", required=True, minimum=0, maximum=50)
    skills = _clean_skills(data) if "skills" in data else None
    interests = _clean_interests(data) if "interests" in data else None

    with transaction():
        if updates:
            cols = ", ".join(f"{c} = %s" for c in updates)  # column names come from the code above, not the user
            execute(f"UPDATE users SET {cols} WHERE user_id = %s", (*updates.values(), me))
        if skills is not None:
            execute("DELETE FROM user_skills WHERE user_id = %s", (me,))
            ids = get_or_create_skill_ids([name for name, _ in skills])
            for skill_id, (_, level) in zip(ids, skills):
                execute("INSERT INTO user_skills (user_id, skill_id, proficiency) VALUES (%s,%s,%s)",
                        (me, skill_id, level))
        if interests is not None:
            execute("DELETE FROM user_interests WHERE user_id = %s", (me,))
            for interest in interests:
                execute("INSERT INTO user_interests (user_id, interest) VALUES (%s,%s)", (me, interest))
    return ok(_own_profile(me))


@bp.patch("/profile/availability")
@jwt_required()
def set_availability():
    value = clean_enum(json_body(), "availability", AVAILABILITY, required=True)
    execute("UPDATE users SET availability = %s WHERE user_id = %s", (value, uid()))
    return ok({"availability": value})


# ---------------------------------------------------------------- privacy --
def _privacy(user_id):
    u = query_one("SELECT is_discoverable, show_email FROM users WHERE user_id = %s", (user_id,))
    return {"is_discoverable": bool(u["is_discoverable"]), "show_email": bool(u["show_email"])}


@bp.get("/profile/privacy")
@jwt_required()
def get_privacy():
    return ok(_privacy(uid()))


@bp.put("/profile/privacy")
@jwt_required()
def set_privacy():
    me, data = uid(), json_body()
    current = _privacy(me)
    discoverable = clean_bool(data, "is_discoverable", current["is_discoverable"])
    show_email = clean_bool(data, "show_email", current["show_email"])
    execute("UPDATE users SET is_discoverable = %s, show_email = %s WHERE user_id = %s",
            (int(discoverable), int(show_email), me))
    return ok(_privacy(me))


# ------------------------------------------------- notification preferences --
def _prefs(user_id):
    row = query_one("SELECT * FROM notification_prefs WHERE user_id = %s", (user_id,))
    return {k: bool(row[k]) if row else True for k in PREF_KEYS}  # no row = everything on


@bp.get("/profile/notification-preferences")
@jwt_required()
def get_prefs():
    return ok(_prefs(uid()))


@bp.put("/profile/notification-preferences")
@jwt_required()
def set_prefs():
    me, data = uid(), json_body()
    current = _prefs(me)
    new = {k: clean_bool(data, k, current[k]) for k in PREF_KEYS}
    execute(
        "INSERT INTO notification_prefs (user_id, applications, invitations, tasks, polls, announcements) "
        "VALUES (%s,%s,%s,%s,%s,%s) ON DUPLICATE KEY UPDATE applications=VALUES(applications), "
        "invitations=VALUES(invitations), tasks=VALUES(tasks), polls=VALUES(polls), "
        "announcements=VALUES(announcements)",
        (me, *[int(new[k]) for k in PREF_KEYS]))
    return ok(_prefs(me))


# --------------------------------------------------------------- projects --
def _own_project_or_404(project_id):
    row = query_one("SELECT id, title, description, project_url FROM user_projects WHERE id = %s AND user_id = %s",
                    (project_id, uid()))
    if not row:
        raise not_found("Project")
    return row


@bp.post("/profile/projects")
@jwt_required()
def add_project():
    title, description, url = _clean_project(json_body(), True)
    new_id = execute("INSERT INTO user_projects (user_id, title, description, project_url) VALUES (%s,%s,%s,%s)",
                     (uid(), title, description, url))
    return created(_project(_own_project_or_404(new_id)))


@bp.put("/profile/projects/<int:project_id>")
@jwt_required()
def update_project(project_id):
    _own_project_or_404(project_id)
    title, description, url = _clean_project(json_body(), False)
    execute("UPDATE user_projects SET title = %s, description = %s, project_url = %s WHERE id = %s",
            (title, description, url, project_id))
    return ok(_project(_own_project_or_404(project_id)))


@bp.delete("/profile/projects/<int:project_id>")
@jwt_required()
def delete_project(project_id):
    _own_project_or_404(project_id)
    execute("DELETE FROM user_projects WHERE id = %s", (project_id,))
    return ok({"deleted": True})


# ----------------------------------------------------------- public profile --
@bp.get("/users/<int:user_id>")
@jwt_required()
def public_profile(user_id):
    me = uid()
    u = query_one("SELECT * FROM users WHERE user_id = %s", (user_id,))
    if u and user_id != me and not u["is_discoverable"]:
        # hidden users are only visible to people who share a team with them
        shared = query_one(
            "SELECT 1 AS x FROM team_members a JOIN team_members b ON a.team_id = b.team_id "
            "WHERE a.user_id = %s AND b.user_id = %s LIMIT 1", (me, user_id))
        if not shared:
            u = None  # same answer as "no such user": do not reveal existence
    if not u:
        raise not_found("User")
    return ok({
        "id": u["user_id"], "name": u["name"], "initials": initials(u["name"]),
        "course": u["course"], "location": u["location"], "bio": u["bio"],
        "availability": u["availability"], "experience_level": u["experience_level"],
        "exp_yrs": u["exp_yrs"], "achievements": u["achievements"],
        "preferred_events": u["preferred_events"],
        "skills": _skills_of(user_id), "interests": _interests_of(user_id), "projects": _projects_of(user_id),
        "github_url": u["github_url"], "linkedin_url": u["linkedin_url"], "portfolio_url": u["portfolio_url"],
        "email": u["email"] if (u["show_email"] or user_id == me) else None,
    })


# ----------------------------------------------------------------- skills --
@bp.get("/skills")
@jwt_required()
def skills_autocomplete():
    q = (request.args.get("q") or "").strip()[:80]
    # escape LIKE wildcards so a typed % or _ is matched literally
    like = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    rows = query("SELECT id, name FROM skills WHERE name LIKE %s ORDER BY name LIMIT 20", (f"%{like}%",))
    return ok(rows)
