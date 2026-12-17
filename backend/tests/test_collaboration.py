"""Tests for tasks, dashboard, polls, announcements, activity and the workspace summary."""
from datetime import date, datetime, timedelta

from app.db import execute, query, query_one
from tests.helpers import ApiTestCase


class CollaborationTests(ApiTestCase):
    def setUp(self):
        # owner + admin + two members in one team, plus an outsider
        self.owner = self.make_user("Olivia Owner")
        self.admin = self.make_user("Adam Admin")
        self.m1 = self.make_user("Mia Member")
        self.m2 = self.make_user("Max Member")
        self.outsider = self.make_user("Otto Outsider")
        self.team = self.make_team(self.owner["id"])
        self.add_member(self.team, self.admin["id"], "admin")
        self.add_member(self.team, self.m1["id"])
        self.add_member(self.team, self.m2["id"])

    # ---- helpers ----
    def new_task(self, user, **fields):
        body = {"title": "Write docs"}
        body.update(fields)
        return self.data(self.post(f"/teams/{self.team}/tasks", user, body), 201)

    def new_poll(self, user, options=("Red", "Blue"), question="Colour?"):
        return self.data(self.post(f"/teams/{self.team}/polls", user, {"question": question, "options": list(options)}), 201)

    def activity_actions(self):
        return [r["action"] for r in query("SELECT action FROM activity_log WHERE team_id = %s ORDER BY id", (self.team,))]

    def notif_count(self, user, type_):
        return query_one("SELECT COUNT(*) AS n FROM notifications WHERE user_id = %s AND type = %s AND team_id = %s",
                         (user["id"], type_, self.team))["n"]

    # ---- auth / not found ----
    def test_requires_token(self):
        for method, path in [("get", f"/teams/{self.team}/tasks"), ("post", f"/teams/{self.team}/polls"),
                             ("get", f"/teams/{self.team}/dashboard"), ("get", "/workspace/summary"),
                             ("delete", "/tasks/1"), ("post", "/polls/1/vote")]:
            r = getattr(self, method)(path)
            self.assertEqual(r.status_code, 401, path)

    def test_unknown_ids_404(self):
        u = self.owner
        self.assertEqual(self.get("/teams/99999999/tasks", u).status_code, 404)
        self.assertEqual(self.put("/tasks/99999999", u, {"title": "x"}).status_code, 404)
        self.assertEqual(self.patch("/tasks/99999999/status", u, {"status": "done"}).status_code, 404)
        self.assertEqual(self.delete("/tasks/99999999", u).status_code, 404)
        self.assertEqual(self.post("/polls/99999999/vote", u, {"option_id": 1}).status_code, 404)
        self.assertEqual(self.post("/polls/99999999/close", u).status_code, 404)
        self.assertEqual(self.delete("/announcements/99999999", u).status_code, 404)

    # ---- non-member is blocked everywhere ----
    def test_non_member_forbidden_everywhere(self):
        o = self.outsider
        task = self.new_task(self.owner)
        poll = self.new_poll(self.owner)
        ann = self.data(self.post(f"/teams/{self.team}/announcements", self.owner, {"title": "Hi", "body": "All"}), 201)
        t = self.team
        checks = [
            self.get(f"/teams/{t}/tasks", o), self.post(f"/teams/{t}/tasks", o, {"title": "x"}),
            self.put(f"/tasks/{task['id']}", o, {"title": "x"}),
            self.patch(f"/tasks/{task['id']}/status", o, {"status": "done"}),
            self.delete(f"/tasks/{task['id']}", o), self.get(f"/teams/{t}/dashboard", o),
            self.get(f"/teams/{t}/polls", o), self.post(f"/teams/{t}/polls", o, {"question": "q", "options": ["a", "b"]}),
            self.post(f"/polls/{poll['id']}/vote", o, {"option_id": poll["options"][0]["id"]}),
            self.post(f"/polls/{poll['id']}/close", o), self.get(f"/teams/{t}/announcements", o),
            self.post(f"/teams/{t}/announcements", o, {"title": "x", "body": "y"}),
            self.delete(f"/announcements/{ann['id']}", o), self.get(f"/teams/{t}/activity", o),
        ]
        for r in checks:
            self.assertEqual(r.status_code, 403, r.request.path)

    # ---- tasks ----
    def test_task_lifecycle(self):
        task = self.new_task(self.owner, title="Build API", assignee_id=self.m1["id"], priority="high",
                             due_date=(date.today() + timedelta(days=2)).isoformat())
        self.assertEqual(task["status"], "todo")
        self.assertEqual(task["assignee"]["id"], self.m1["id"])
        self.assertEqual(task["priority"], "high")
        self.assertFalse(task["is_overdue"])
        self.assertIsNone(task["completed_at"])
        self.assertEqual(self.notif_count(self.m1, "task"), 1)  # assignee notified

        # assignee may change status; done sets completed_at and notifies the creator
        done = self.data(self.patch(f"/tasks/{task['id']}/status", self.m1, {"status": "done"}), 200)
        self.assertEqual(done["status"], "done")
        self.assertIsNotNone(done["completed_at"])
        self.assertEqual(self.notif_count(self.owner, "task"), 1)

        # moving back clears completed_at
        back = self.data(self.patch(f"/tasks/{task['id']}/status", self.m1, {"status": "in_progress"}), 200)
        self.assertIsNone(back["completed_at"])

        # reassign notifies the new assignee
        self.data(self.put(f"/tasks/{task['id']}", self.owner, {"assignee_id": self.m2["id"]}), 200)
        self.assertEqual(self.notif_count(self.m2, "task"), 1)

        self.assertEqual(self.delete(f"/tasks/{task['id']}", self.owner).status_code, 200)
        self.assertEqual(self.get(f"/teams/{self.team}/tasks", self.owner).get_json()["data"], [])

        actions = self.activity_actions()
        for a in ("task_created", "task_status", "task_updated", "task_deleted"):
            self.assertIn(a, actions)

    def test_overdue_flag(self):
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        task = self.new_task(self.owner, due_date=yesterday)
        self.assertTrue(task["is_overdue"])
        done = self.data(self.patch(f"/tasks/{task['id']}/status", self.owner, {"status": "done"}), 200)
        self.assertFalse(done["is_overdue"])

    def test_assignee_must_be_member(self):
        r = self.post(f"/teams/{self.team}/tasks", self.owner, {"title": "x", "assignee_id": self.outsider["id"]})
        self.assertEqual(r.status_code, 400)
        task = self.new_task(self.owner)
        r = self.put(f"/tasks/{task['id']}", self.owner, {"assignee_id": self.outsider["id"]})
        self.assertEqual(r.status_code, 400)

    def test_task_validation(self):
        self.assertEqual(self.post(f"/teams/{self.team}/tasks", self.owner, {"title": ""}).status_code, 400)
        self.assertEqual(self.post(f"/teams/{self.team}/tasks", self.owner, {"title": "x", "priority": "urgent"}).status_code, 400)
        self.assertEqual(self.post(f"/teams/{self.team}/tasks", self.owner, {"title": "x", "due_date": "31/12/2026"}).status_code, 400)
        task = self.new_task(self.owner)
        self.assertEqual(self.patch(f"/tasks/{task['id']}/status", self.owner, {"status": "nope"}).status_code, 400)

    def test_task_permission_matrix(self):
        by_owner = self.new_task(self.owner, title="Owner task", assignee_id=self.m1["id"])
        by_m1 = self.new_task(self.m1, title="Mia task")

        # a plain member cannot edit/delete someone else's task, even if assigned to it
        self.assertEqual(self.put(f"/tasks/{by_owner['id']}", self.m1, {"title": "hack"}).status_code, 403)
        self.assertEqual(self.delete(f"/tasks/{by_owner['id']}", self.m1).status_code, 403)
        # ...but the assignee may change status
        self.assertEqual(self.patch(f"/tasks/{by_owner['id']}/status", self.m1, {"status": "in_progress"}).status_code, 200)
        # an unrelated member may not
        self.assertEqual(self.patch(f"/tasks/{by_owner['id']}/status", self.m2, {"status": "done"}).status_code, 403)
        # the creator may edit and delete their own task
        self.assertEqual(self.put(f"/tasks/{by_m1['id']}", self.m1, {"title": "Renamed"}).status_code, 200)
        # owner and admin may edit/delete anyone's
        self.assertEqual(self.put(f"/tasks/{by_m1['id']}", self.admin, {"priority": "low"}).status_code, 200)
        self.assertEqual(self.delete(f"/tasks/{by_m1['id']}", self.admin).status_code, 200)
        self.assertEqual(self.delete(f"/tasks/{by_owner['id']}", self.admin).status_code, 200)

    def test_task_filters(self):
        self.new_task(self.owner, title="A", assignee_id=self.m1["id"], priority="high")
        b = self.new_task(self.owner, title="B", assignee_id=self.m2["id"], priority="low")
        self.patch(f"/tasks/{b['id']}/status", self.owner, {"status": "done"})
        base = f"/teams/{self.team}/tasks"
        titles = lambda r: sorted(t["title"] for t in r.get_json()["data"])
        self.assertEqual(titles(self.get(base + "?status=done", self.owner)), ["B"])
        self.assertEqual(titles(self.get(base + "?priority=high", self.owner)), ["A"])
        self.assertEqual(titles(self.get(base + "?assignee_id=me", self.m1)), ["A"])
        self.assertEqual(titles(self.get(base + f"?assignee_id={self.m2['id']}", self.owner)), ["B"])
        # open tasks come before done tasks
        order = [t["title"] for t in self.get(base, self.owner).get_json()["data"]]
        self.assertEqual(order, ["A", "B"])

    # ---- dashboard ----
    def test_dashboard_numbers(self):
        today = date.today()
        t1 = self.new_task(self.owner, title="t1", assignee_id=self.m1["id"], due_date=(today + timedelta(days=3)).isoformat())
        t2 = self.new_task(self.owner, title="t2", assignee_id=self.m1["id"])
        self.new_task(self.owner, title="t3", assignee_id=self.m2["id"], due_date=(today - timedelta(days=2)).isoformat())
        self.new_task(self.owner, title="t4", due_date=(today + timedelta(days=30)).isoformat())
        self.patch(f"/tasks/{t2['id']}/status", self.m1, {"status": "done"})
        self.patch(f"/tasks/{t1['id']}/status", self.m1, {"status": "in_progress"})
        self.new_poll(self.owner)

        d = self.data(self.get(f"/teams/{self.team}/dashboard", self.m2), 200)
        self.assertEqual(d["counts"], {"todo": 2, "in_progress": 1, "done": 1, "total": 4, "overdue": 1})
        self.assertEqual(d["completion_percent"], 25)
        self.assertEqual(d["member_count"], 4)
        self.assertEqual(d["open_polls"], 1)
        self.assertEqual([t["title"] for t in d["upcoming"]], ["t1"])  # only the one due within 7 days
        load = {m["user"]["id"]: (m["assigned"], m["done"]) for m in d["by_member"]}
        self.assertEqual(load[self.m1["id"]], (2, 1))
        self.assertEqual(load[self.m2["id"]], (1, 0))
        self.assertEqual(load[self.owner["id"]], (0, 0))

    def test_dashboard_empty_team(self):
        d = self.data(self.get(f"/teams/{self.team}/dashboard", self.owner), 200)
        self.assertEqual(d["counts"]["total"], 0)
        self.assertEqual(d["completion_percent"], 0)

    # ---- polls ----
    def test_poll_validation(self):
        url = f"/teams/{self.team}/polls"
        self.assertEqual(self.post(url, self.owner, {"question": "q", "options": ["only"]}).status_code, 400)
        self.assertEqual(self.post(url, self.owner, {"question": "q", "options": ["a", "A"]}).status_code, 400)
        self.assertEqual(self.post(url, self.owner, {"question": "q", "options": [str(i) for i in range(9)]}).status_code, 400)
        self.assertEqual(self.post(url, self.owner, {"question": "q", "options": ["a", "x" * 151]}).status_code, 400)
        self.assertEqual(self.post(url, self.owner, {"question": "", "options": ["a", "b"]}).status_code, 400)
        self.assertEqual(self.post(url, self.owner, {"question": "q" * 256, "options": ["a", "b"]}).status_code, 400)
        self.assertEqual(self.post(url, self.owner, {"question": "q", "options": "a,b"}).status_code, 400)
        past = (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d %H:%M")
        self.assertEqual(self.post(url, self.owner, {"question": "q", "options": ["a", "b"], "closes_at": past}).status_code, 400)
        # 8 options is fine
        self.assertEqual(self.post(url, self.owner, {"question": "q", "options": [str(i) for i in range(8)]}).status_code, 201)

    def test_poll_create_notifies_and_logs(self):
        self.new_poll(self.m1)
        self.assertEqual(self.notif_count(self.owner, "poll"), 1)
        self.assertEqual(self.notif_count(self.m1, "poll"), 0)  # creator is not notified
        self.assertIn("poll_created", self.activity_actions())

    def test_vote_and_revote(self):
        poll = self.new_poll(self.owner, ("Red", "Blue"))
        red, blue = [o["id"] for o in poll["options"]]
        self.assertIsNone(poll["my_vote_option_id"])
        self.assertEqual(poll["total_votes"], 0)

        p = self.data(self.post(f"/polls/{poll['id']}/vote", self.m1, {"option_id": red}), 200)
        self.assertEqual(p["my_vote_option_id"], red)
        self.assertEqual(p["total_votes"], 1)
        # revote changes the vote, still one row
        p = self.data(self.post(f"/polls/{poll['id']}/vote", self.m1, {"option_id": blue}), 200)
        self.assertEqual(p["my_vote_option_id"], blue)
        self.assertEqual(p["total_votes"], 1)
        rows = query("SELECT * FROM poll_votes WHERE poll_id = %s AND user_id = %s", (poll["id"], self.m1["id"]))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["option_id"], blue)

    def test_two_users_results_and_percent(self):
        poll = self.new_poll(self.owner, ("Red", "Blue", "Green"))
        red, blue, green = [o["id"] for o in poll["options"]]
        for user, opt in ((self.m1, red), (self.m2, red), (self.admin, blue)):
            self.post(f"/polls/{poll['id']}/vote", user, {"option_id": opt})
        polls = self.data(self.get(f"/teams/{self.team}/polls", self.m1), 200)
        p = polls[0]
        self.assertEqual(p["total_votes"], 3)
        res = {o["label"]: (o["votes"], o["percent"]) for o in p["options"]}
        self.assertEqual(res, {"Red": (2, 67), "Blue": (1, 33), "Green": (0, 0)})
        self.assertEqual(p["my_vote_option_id"], red)
        # another viewer sees their own vote
        other = self.data(self.get(f"/teams/{self.team}/polls", self.admin), 200)[0]
        self.assertEqual(other["my_vote_option_id"], blue)

    def test_vote_rules(self):
        poll = self.new_poll(self.owner)
        other_poll = self.new_poll(self.owner, ("X", "Y"), "Other?")
        foreign_option = other_poll["options"][0]["id"]
        self.assertEqual(self.post(f"/polls/{poll['id']}/vote", self.m1, {"option_id": foreign_option}).status_code, 400)
        self.assertEqual(self.post(f"/polls/{poll['id']}/vote", self.m1, {}).status_code, 400)

    def test_vote_on_closed_poll(self):
        poll = self.new_poll(self.m1)
        opt = poll["options"][0]["id"]
        # a different plain member cannot close it; creator can
        self.assertEqual(self.post(f"/polls/{poll['id']}/close", self.m2).status_code, 403)
        closed = self.data(self.post(f"/polls/{poll['id']}/close", self.m1), 200)
        self.assertEqual(closed["status"], "closed")
        self.assertEqual(self.post(f"/polls/{poll['id']}/vote", self.m2, {"option_id": opt}).status_code, 409)
        self.assertEqual(self.post(f"/polls/{poll['id']}/close", self.m1).status_code, 409)
        self.assertIn("poll_closed", self.activity_actions())

    def test_admin_can_close_any_poll(self):
        poll = self.new_poll(self.m1)
        self.assertEqual(self.post(f"/polls/{poll['id']}/close", self.admin).status_code, 200)

    def test_vote_after_closes_at_is_409(self):
        poll = self.new_poll(self.owner)
        execute("UPDATE polls SET closes_at = %s WHERE id = %s", (datetime.now() - timedelta(minutes=5), poll["id"]))
        r = self.post(f"/polls/{poll['id']}/vote", self.m1, {"option_id": poll["options"][0]["id"]})
        self.assertEqual(r.status_code, 409)
        listed = self.data(self.get(f"/teams/{self.team}/polls", self.m1), 200)[0]
        self.assertEqual(listed["status"], "closed")

    # ---- announcements ----
    def test_announcements(self):
        url = f"/teams/{self.team}/announcements"
        self.assertEqual(self.post(url, self.m1, {"title": "Hi", "body": "x"}).status_code, 403)
        self.assertEqual(self.post(url, self.owner, {"title": "", "body": "x"}).status_code, 400)
        first = self.data(self.post(url, self.owner, {"title": "First", "body": "One"}), 201)
        second = self.data(self.post(url, self.admin, {"title": "Second", "body": "Two"}), 201)
        self.assertEqual(second["author"]["id"], self.admin["id"])
        self.assertEqual(self.notif_count(self.m1, "announcement"), 2)
        listed = self.data(self.get(url, self.m1), 200)
        self.assertEqual([a["title"] for a in listed], ["Second", "First"])  # newest first
        self.assertEqual(self.delete(f"/announcements/{first['id']}", self.m1).status_code, 403)
        self.assertEqual(self.delete(f"/announcements/{first['id']}", self.admin).status_code, 200)
        self.assertEqual(len(self.data(self.get(url, self.m1), 200)), 1)
        self.assertIn("announcement_posted", self.activity_actions())

    # ---- activity ----
    def test_activity_order_and_limit(self):
        self.new_task(self.owner, title="one")
        self.new_task(self.owner, title="two")
        self.new_poll(self.owner)
        items = self.data(self.get(f"/teams/{self.team}/activity", self.m1), 200)
        self.assertEqual([i["action"] for i in items], ["poll_created", "task_created", "task_created"])
        self.assertIn("two", items[1]["detail"])  # newest first
        self.assertEqual(items[0]["user"]["id"], self.owner["id"])
        self.assertEqual(len(self.data(self.get(f"/teams/{self.team}/activity?limit=2", self.m1), 200)), 2)
        self.assertEqual(self.get(f"/teams/{self.team}/activity?limit=0", self.m1).status_code, 400)
        self.assertEqual(self.get(f"/teams/{self.team}/activity?limit=201", self.m1).status_code, 400)

    # ---- summary ----
    def test_workspace_summary_across_teams(self):
        other_owner = self.make_user("Other Owner")
        team2 = self.make_team(other_owner["id"], name="Second team")
        self.add_member(team2, self.m1["id"])

        t1 = self.new_task(self.owner, title="In team 1", assignee_id=self.m1["id"],
                           due_date=(date.today() + timedelta(days=1)).isoformat())
        t2 = self.data(self.post(f"/teams/{team2}/tasks", other_owner,
                                 {"title": "In team 2", "assignee_id": self.m1["id"]}), 201)
        self.new_task(self.owner, title="Not mine", assignee_id=self.m2["id"])
        self.new_poll(self.owner)
        self.data(self.post(f"/teams/{team2}/polls", other_owner, {"question": "Q2", "options": ["a", "b"]}), 201)

        s = self.data(self.get("/workspace/summary", self.m1), 200)
        self.assertEqual(sorted(t["title"] for t in s["my_tasks"]), ["In team 1", "In team 2"])
        self.assertEqual({t["team"]["id"] for t in s["my_tasks"]}, {self.team, team2})
        self.assertEqual([t["id"] for t in s["upcoming_deadlines"]], [t1["id"]])
        self.assertEqual(sorted(p["question"] for p in s["open_polls"]), ["Colour?", "Q2"])
        self.assertTrue(all("team" in p for p in s["open_polls"]))
        self.assertTrue(len(s["recent_activity"]) >= 4)
        self.assertTrue(all("team" in a for a in s["recent_activity"]))

        # a user with no teams gets empty lists, not an error
        empty = self.data(self.get("/workspace/summary", self.outsider), 200)
        self.assertEqual(empty, {"my_tasks": [], "upcoming_deadlines": [], "open_polls": [], "recent_activity": []})
        # and does not see other teams' data
        self.assertNotIn(t2["id"], [t["id"] for t in empty["my_tasks"]])


if __name__ == "__main__":
    import unittest
    unittest.main()
