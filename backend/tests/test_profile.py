"""Tests for profile, privacy, notification preferences, projects, public profile, skills, notifications."""
import uuid

from app.db import execute, query_one
from app.utils import notify
from tests.helpers import ApiTestCase


class ProfileTests(ApiTestCase):
    def test_requires_token(self):
        for method, path in [("get", "/profile"), ("put", "/profile"), ("get", "/notifications"),
                             ("get", "/skills"), ("get", "/users/1"), ("get", "/notifications/unread-count")]:
            r = getattr(self.client, method)("/api" + path)
            self.assertEqual(r.status_code, 401, path)

    def test_profile_round_trip(self):
        u = self.make_user("Round Trip")
        p = self.data(self.get("/profile", u), 200)
        self.assertEqual(p["email"], u["email"])
        self.assertEqual(p["skills"], [])
        tag = uuid.uuid4().hex[:6]
        body = {"name": "Round Tripper", "course": "CSE", "location": "Dehradun", "bio": "Hi",
                "github_url": "https://github.com/x", "experience_level": "advanced", "exp_yrs": 3,
                "achievements": "Won it", "preferred_events": "Hackathon",
                "skills": [{"name": f"Zed{tag}", "proficiency": "advanced"}, {"name": f"Yak{tag}"}],
                "interests": ["AI", "Web", "ai"]}
        self.data(self.put("/profile", u, body), 200)
        p = self.data(self.get("/profile", u), 200)  # re-GET proves persistence
        self.assertEqual(p["name"], "Round Tripper")
        self.assertEqual(p["initials"], "RT")
        self.assertEqual(p["exp_yrs"], 3)
        self.assertEqual({s["name"]: s["proficiency"] for s in p["skills"]},
                         {f"Zed{tag}": "advanced", f"Yak{tag}": "beginner"})
        self.assertEqual(p["interests"], ["AI", "Web"])
        # replacement: new list wins, other fields untouched
        self.data(self.put("/profile", u, {"skills": [{"name": f"Zed{tag}", "proficiency": "beginner"}], "interests": []}), 200)
        p = self.data(self.get("/profile", u), 200)
        self.assertEqual(p["skills"], [{"name": f"Zed{tag}", "proficiency": "beginner"}])
        self.assertEqual(p["interests"], [])
        self.assertEqual(p["course"], "CSE")
        # email is not editable here
        self.put("/profile", u, {"email": "hacker@example.test"})
        self.assertEqual(self.data(self.get("/profile", u))["email"], u["email"])

    def test_validation(self):
        u = self.make_user("Valid Ator")
        cases = [{"github_url": "not-a-url"}, {"experience_level": "godlike"}, {"availability": "away"},
                 {"bio": "x" * 2001}, {"exp_yrs": 51}, {"exp_yrs": -1}, {"name": "A"},
                 {"skills": [{"name": "Py", "proficiency": "wizard"}]}, {"skills": "Python"}, {"interests": [1]}]
        for body in cases:
            r = self.put("/profile", u, body)
            self.assertEqual(r.status_code, 400, body)
            self.assertEqual(r.get_json()["error"]["code"], "validation_error")
        self.assertIn("github_url", self.put("/profile", u, {"github_url": "ftp://x"}).get_json()["error"]["fields"])

    def test_availability(self):
        u = self.make_user("Avail Able")
        self.assertEqual(self.data(self.patch("/profile/availability", u, {"availability": "busy"}), 200),
                         {"availability": "busy"})
        self.assertEqual(self.data(self.get("/profile", u))["availability"], "busy")
        self.assertEqual(self.patch("/profile/availability", u, {"availability": "nope"}).status_code, 400)
        self.assertEqual(self.patch("/profile/availability", u, {}).status_code, 400)

    def test_privacy_and_public_profile(self):
        hidden = self.make_user("Hidden Person")
        viewer = self.make_user("Random Viewer")
        mate = self.make_user("Team Mate")
        self.assertEqual(self.data(self.get("/profile/privacy", hidden)), {"is_discoverable": True, "show_email": False})
        # visible by default, email hidden
        pub = self.data(self.get(f"/users/{hidden['id']}", viewer), 200)
        self.assertIsNone(pub["email"])
        self.assertNotIn("password_hash", pub)
        # show email
        self.data(self.put("/profile/privacy", hidden, {"show_email": True}), 200)
        self.assertEqual(self.data(self.get(f"/users/{hidden['id']}", viewer))["email"], hidden["email"])
        # hide from discovery
        r = self.put("/profile/privacy", hidden, {"is_discoverable": False})
        self.assertEqual(self.data(r, 200), {"is_discoverable": False, "show_email": True})
        r = self.get(f"/users/{hidden['id']}", viewer)
        self.assertEqual(r.status_code, 404)
        self.assertEqual(r.get_json()["error"]["message"], self.get("/users/999999999", viewer).get_json()["error"]["message"])
        self.assertEqual(self.get(f"/users/{hidden['id']}", hidden).status_code, 200)  # self
        team = self.make_team(hidden["id"])
        self.add_member(team, mate["id"])
        self.assertEqual(self.get(f"/users/{hidden['id']}", mate).status_code, 200)  # teammate
        self.assertEqual(self.get(f"/users/{hidden['id']}", viewer).status_code, 404)
        self.assertEqual(self.put("/profile/privacy", hidden, {"show_email": "yes"}).status_code, 400)

    def test_notification_prefs_and_notify(self):
        u = self.make_user("Pref Person")
        defaults = {k: True for k in ("applications", "invitations", "tasks", "polls", "announcements")}
        self.assertEqual(self.data(self.get("/profile/notification-preferences", u)), defaults)
        r = self.put("/profile/notification-preferences", u, {"tasks": False})
        self.assertEqual(self.data(r, 200), {**defaults, "tasks": False})
        self.assertEqual(self.data(self.get("/profile/notification-preferences", u))["tasks"], False)
        self.put("/profile/notification-preferences", u, {"polls": False})  # second call = update of the same row
        got = self.data(self.get("/profile/notification-preferences", u))
        self.assertEqual((got["tasks"], got["polls"], got["applications"]), (False, False, True))
        self.assertEqual(self.put("/profile/notification-preferences", u, {"tasks": "no"}).status_code, 400)
        # notify() honours the prefs
        self.assertIsNone(notify(u["id"], "task", "Skipped task"))
        self.assertIsNotNone(notify(u["id"], "announcement", "Kept announcement"))
        self.assertIsNotNone(notify(u["id"], "system", "System always"))
        titles = [i["title"] for i in self.data(self.get("/notifications", u))["items"]]
        self.assertIn("Kept announcement", titles)
        self.assertNotIn("Skipped task", titles)

    def _add_notifs(self, user, n):
        ids = [execute("INSERT INTO notifications (user_id, type, title, link_tab) VALUES (%s,'system',%s,'profile')",
                       (user["id"], f"N{i}")) for i in range(n)]
        return ids

    def test_notifications_flow(self):
        u = self.make_user("Notif User")
        other = self.make_user("Notif Other")
        ids = self._add_notifs(u, 4)
        other_ids = self._add_notifs(other, 1)
        d = self.data(self.get("/notifications", u), 200)
        self.assertEqual(d["unread_count"], 4)
        self.assertEqual([i["title"] for i in d["items"]], ["N3", "N2", "N1", "N0"])  # newest first
        self.assertEqual(len(self.data(self.get("/notifications?limit=2", u))["items"]), 2)
        self.assertEqual(self.get("/notifications?limit=0", u).status_code, 400)
        self.assertEqual(self.get("/notifications?limit=101", u).status_code, 400)
        # mark one read
        n = self.data(self.post(f"/notifications/{ids[0]}/read", u), 200)
        self.assertTrue(n["is_read"])
        self.assertEqual(self.data(self.get("/notifications/unread-count", u)), {"unread_count": 3})
        self.assertEqual(len(self.data(self.get("/notifications?unread=1", u))["items"]), 3)
        # cross-user isolation
        self.assertEqual(self.post(f"/notifications/{other_ids[0]}/read", u).status_code, 404)
        self.assertEqual(self.delete(f"/notifications/{other_ids[0]}", u).status_code, 404)
        self.assertEqual(self.data(self.get("/notifications", other))["unread_count"], 1)
        self.assertEqual(self.post("/notifications/999999999/read", u).status_code, 404)
        # read all, delete
        self.assertEqual(self.data(self.post("/notifications/read-all", u), 200), {"updated": 3})
        self.assertEqual(self.data(self.get("/notifications/unread-count", u))["unread_count"], 0)
        self.assertEqual(self.delete(f"/notifications/{ids[1]}", u).status_code, 200)
        self.assertEqual(len(self.data(self.get("/notifications", u))["items"]), 3)
        self.assertEqual(self.delete(f"/notifications/{ids[1]}", u).status_code, 404)

    def test_projects_crud_and_ownership(self):
        u = self.make_user("Proj Owner")
        other = self.make_user("Proj Other")
        p = self.data(self.post("/profile/projects", u, {"title": "Cool App", "description": "d",
                                                         "project_url": "https://example.com"}), 201)
        pid = p["id"]
        self.assertEqual(self.data(self.get("/profile", u))["projects"][0]["title"], "Cool App")
        self.assertEqual(self.post("/profile/projects", u, {"title": ""}).status_code, 400)
        self.assertEqual(self.post("/profile/projects", u, {"title": "X", "project_url": "nope"}).status_code, 400)
        r = self.put(f"/profile/projects/{pid}", u, {"title": "Cooler App", "project_url": ""})
        self.assertEqual(self.data(r, 200)["title"], "Cooler App")
        self.assertIsNone(self.data(r)["project_url"])
        # others cannot touch it
        self.assertEqual(self.put(f"/profile/projects/{pid}", other, {"title": "Hack"}).status_code, 404)
        self.assertEqual(self.delete(f"/profile/projects/{pid}", other).status_code, 404)
        self.assertEqual(self.delete(f"/profile/projects/{pid}", u).status_code, 200)
        self.assertEqual(self.data(self.get("/profile", u))["projects"], [])
        self.assertEqual(self.get(f"/users/{u['id']}", other).status_code, 200)

    def test_skills_autocomplete(self):
        u = self.make_user("Skill Seeker")
        tag = uuid.uuid4().hex[:6]
        self.put("/profile", u, {"skills": [f"Rust{tag}", f"Super rust{tag}"]})
        names = [s["name"] for s in self.data(self.get(f"/skills?q=rust{tag}", u), 200)]
        self.assertEqual(sorted(names), [f"Rust{tag}", f"Super rust{tag}"])
        self.assertLessEqual(len(self.data(self.get("/skills", u))), 20)
        # wildcard characters are literal: "%" / "_" must not match everything
        self.assertEqual(self.data(self.get("/skills?q=%25", u)), [])
        self.assertEqual(self.data(self.get("/skills?q=_", u)), [])
        self.assertEqual(self.data(self.get("/skills?q=" + "%25" + tag, u)), [])
        # public profile lists skills with proficiency
        pub = self.data(self.get(f"/users/{u['id']}", self.make_user("Peek Er")))
        self.assertEqual({s["name"] for s in pub["skills"]}, {f"Rust{tag}", f"Super rust{tag}"})
        self.assertIsNotNone(query_one("SELECT 1 AS x FROM skills WHERE name = %s", (f"Rust{tag}",)))
