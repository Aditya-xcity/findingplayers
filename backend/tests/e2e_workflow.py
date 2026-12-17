"""End-to-end API workflow against a RUNNING backend over real HTTP (no mocks, no test client).

    python tests/e2e_workflow.py http://127.0.0.1:5001/api run       # steps 1-17 + negative cases, saves state
    (restart the backend)
    python tests/e2e_workflow.py http://127.0.0.1:5001/api verify    # step 18: data survived the restart

Point it at a THROW-AWAY database (see AI_LOGS/TEST_REPORT.md) - it registers new users every run.
"""
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = sys.argv[1].rstrip("/")
MODE = sys.argv[2] if len(sys.argv) > 2 else "run"
STATE = Path(__file__).with_name("_e2e_state.json")
results = []


def call(method, path, token=None, body=None):
    req = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def check(name, cond, detail=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"   -> {detail}"))
    return cond


def data(resp):
    return resp[1].get("data")


if MODE == "run":
    stamp = str(int(time.time()))
    pw = "Sup3rSecret!"
    # 1-2 register two users, login as the first
    s1, r1 = call("POST", "/auth/register", body={"name": "Leader One", "email": f"leader{stamp}@example.test", "password": pw})
    s2, r2 = call("POST", "/auth/register", body={"name": "Joiner Two", "email": f"joiner{stamp}@example.test", "password": pw})
    check("1 register two users", s1 == 201 and s2 == 201, (r1, r2))
    s, r = call("POST", "/auth/login", body={"email": f"leader{stamp}@example.test", "password": pw})
    check("2 login as first user", s == 200 and data((s, r))["token"])
    t1, u1 = data((s, r))["token"], data((s, r))["user"]
    s, r = call("POST", "/auth/login", body={"email": f"joiner{stamp}@example.test", "password": pw})
    t2, u2 = data((s, r))["token"], data((s, r))["user"]
    # profile of user 2 (skills) so matching has something to score
    s, _ = call("PUT", "/profile", t2, {"skills": [{"name": "Python", "proficiency": "advanced"}, {"name": "Flask", "proficiency": "intermediate"}],
                                      "interests": ["Hackathons"], "bio": "Backend dev", "course": "CS"})
    check("17a edit profile (user 2)", s == 200, _)
    # 3 create team, 4 recruitment requirements
    s, r = call("POST", "/teams", t1, {"name": f"E2E Crew {stamp}", "event_type": "Hackathon", "event_name": "E2E Hack",
                                       "description": "End to end team", "capacity": 3, "skills": ["Python", "Flask"]})
    team = data((s, r))
    check("3 create team", s == 201 and team["my_role"] == "owner", r)
    s, r = call("POST", f"/teams/{team['id']}/requirements", t1, {"role_title": "Backend dev", "skills": ["Python", "Flask"], "slots": 1})
    req = data((s, r))
    check("4 publish recruitment requirement", s == 201 and req["slots"] == 1, r)
    # 5-6 second user discovers the team
    s, r = call("GET", "/discover/teams?q=E2E%20Crew", t2)
    found = [t for t in data((s, r)) if t["id"] == team["id"]]
    check("5-6 discover the team with a match score", s == 200 and found and found[0]["match_score"] > 0, r)
    check("6b discovered card shows the open role", found and found[0]["open_roles"] == 1, found)
    # 7 apply (+ duplicate)
    s, r = call("POST", f"/teams/{team['id']}/applications", t2, {"message": "Let me in", "requirement_id": req["id"]})
    app = data((s, r))
    check("7 apply to join", s == 201 and app["status"] == "pending", r)
    s, r = call("POST", f"/teams/{team['id']}/applications", t2, {"message": "again"})
    check("7b duplicate application rejected (409)", s == 409, (s, r))
    # 8 leader receives notification
    s, r = call("GET", "/notifications?unread=1", t1)
    check("8 leader notified of application", s == 200 and any(n["type"] == "application" for n in data((s, r))["items"]), r)
    s, r = call("GET", "/notifications/unread-count", t1)
    check("8b unread count > 0", data((s, r))["unread_count"] >= 1, r)
    # unauthorized: joiner cannot accept
    s, r = call("POST", f"/applications/{app['id']}/accept", t2)
    check("9a non-manager cannot accept (403)", s == 403, (s, r))
    # 9 accept, 10 membership
    s, r = call("POST", f"/applications/{app['id']}/accept", t1)
    check("9 leader accepts application", s == 200 and data((s, r))["status"] == "accepted", r)
    s, r = call("GET", f"/teams/{team['id']}", t2)
    check("10 second user is a member", s == 200 and data((s, r))["my_role"] == "member" and len(data((s, r))["members"]) == 2, r)
    s, r = call("GET", f"/teams/{team['id']}/requirements", t2)
    check("10b requirement slot used up (closed)", data((s, r))[0]["is_open"] is False, r)
    s, r = call("GET", "/notifications?unread=1", t2)
    check("10c applicant notified of acceptance", any(n["type"] == "application" for n in data((s, r))["items"]), r)
    # 11 task create+assign, 12 progress
    s, r = call("POST", f"/teams/{team['id']}/tasks", t1, {"title": "Build API", "assignee_id": u2["id"], "priority": "high", "due_date": "2030-01-01"})
    task = data((s, r))
    check("11 create and assign task", s == 201 and task["assignee"]["id"] == u2["id"], r)
    s, r = call("PATCH", f"/tasks/{task['id']}/status", t2, {"status": "in_progress"})
    check("12 assignee updates progress", s == 200 and data((s, r))["status"] == "in_progress", r)
    s, r = call("PATCH", f"/tasks/{task['id']}/status", t2, {"status": "done"})
    check("12b mark done sets completed_at", data((s, r))["completed_at"], r)
    s, r = call("GET", f"/teams/{team['id']}/dashboard", t1)
    check("12c dashboard reflects progress", data((s, r))["counts"]["done"] == 1 and data((s, r))["completion_percent"] == 100, r)
    # 13-15 poll, both vote, results
    s, r = call("POST", f"/teams/{team['id']}/polls", t1, {"question": "Which stack?", "options": ["Flask", "Node"]})
    poll = data((s, r))
    check("13 create poll", s == 201 and len(poll["options"]) == 2, r)
    s, r = call("POST", f"/polls/{poll['id']}/vote", t1, {"option_id": poll["options"][0]["id"]})
    s, r = call("POST", f"/polls/{poll['id']}/vote", t2, {"option_id": poll["options"][0]["id"]})
    check("14 both members vote", s == 200, r)
    s, r = call("GET", f"/teams/{team['id']}/polls", t1)
    p = data((s, r))[0]
    check("15 poll results correct (2 votes, 100%)", p["total_votes"] == 2 and p["options"][0]["votes"] == 2 and p["options"][0]["percent"] == 100, p)
    s, r = call("POST", f"/polls/{poll['id']}/vote", t1, {"option_id": 99999999})
    check("15b invalid option rejected (400)", s == 400, (s, r))
    # 16 emergency request
    s, r = call("POST", f"/teams/{team['id']}/emergency", t1, {"title": "Need tester tonight", "role_needed": "Tester", "slots": 1,
                                                                "deadline": "2030-01-01 10:00", "skills": ["Testing"]})
    check("16 publish emergency request", s == 201, r)
    s, r = call("GET", "/discover/emergency", t2)
    check("16b emergency visible in Discover", s == 200, r)
    # 17 edit profile (user 1)
    s, r = call("PUT", "/profile", t1, {"bio": "Leads E2E", "github_url": "https://github.com/leader"})
    check("17 edit profile (user 1)", s == 200 and data((s, r))["github_url"].endswith("leader"), r)
    # negative cases
    s, _ = call("POST", "/teams", None, {"name": "x"})
    check("N1 unauthenticated -> 401", s == 401)
    s, r = call("POST", "/auth/register", body={"name": "A", "email": "bad", "password": "x"})
    check("N2 invalid registration -> 400 with field errors", s == 400 and r["error"].get("fields"), r)
    s, r = call("POST", "/auth/login", body={"email": f"leader{stamp}@example.test", "password": "wrongpass1"})
    check("N3 wrong password -> 401", s == 401, r)
    s, r = call("POST", "/teams", t1, {"name": "", "event_type": "Nope", "description": "", "capacity": 99})
    check("N4 invalid team -> 400", s == 400, r)
    s, r = call("DELETE", f"/teams/{team['id']}", t2)
    check("N5 member cannot delete team (403)", s == 403, r)
    s, r = call("GET", "/teams/99999999", t1)
    check("N6 unknown team -> 404", s == 404, r)
    s, r = call("POST", f"/teams/{team['id']}/tasks", t1, {"title": "x", "assignee_id": 99999999})
    check("N7 assign to non-member -> 400", s == 400, r)
    s, r = call("POST", "/auth/logout", t2)
    s2_, r2_ = call("GET", "/auth/me", t2)
    check("N8 token revoked after logout (401)", s2_ == 401, r2_)
    STATE.write_text(json.dumps({"stamp": stamp, "team_id": team["id"], "task_id": task["id"], "poll_id": poll["id"],
                                 "leader_email": f"leader{stamp}@example.test", "pw": pw}))

else:  # verify persistence after a backend restart
    st = json.loads(STATE.read_text())
    s, r = call("POST", "/auth/login", body={"email": st["leader_email"], "password": st["pw"]})
    check("18a login still works after restart", s == 200, r)
    tok = data((s, r))["token"]
    s, r = call("GET", f"/teams/{st['team_id']}", tok)
    check("18b team + members persisted", s == 200 and len(data((s, r))["members"]) == 2, r)
    s, r = call("GET", f"/teams/{st['team_id']}/tasks", tok)
    check("18c task persisted as done", data((s, r))[0]["status"] == "done", r)
    s, r = call("GET", f"/teams/{st['team_id']}/polls", tok)
    check("18d poll votes persisted", data((s, r))[0]["total_votes"] == 2, r)
    s, r = call("GET", f"/teams/{st['team_id']}/activity", tok)
    check("18e activity history persisted", s == 200 and len(data((s, r))) >= 4, r)

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed" + (f"; FAILED: {failed}" if failed else ""))
sys.exit(1 if failed else 0)
