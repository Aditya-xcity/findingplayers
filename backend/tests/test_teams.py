"""Tests for team management (routes/teams.py and routes/requests.py). Real MySQL, no mocks.
Applications / invitations / emergency rows are inserted with SQL so these tests do not need other workers' endpoints."""
import threading

from app.db import execute, query, query_one
from tests.helpers import ApiTestCase


class TeamTestCase(ApiTestCase):
    def setUp(self):
        self.owner = self.make_user("Owner")
        self.admin = self.make_user("Admin")
        self.member = self.make_user("Member")
        self.outsider = self.make_user("Outsider")
        self.team_id = self.make_team(self.owner["id"], capacity=4, skills=["Python"])
        self.add_member(self.team_id, self.admin["id"], "admin")
        self.add_member(self.team_id, self.member["id"], "member")

    def make_application(self, user, team_id=None, requirement_id=None, emergency_id=None):
        return execute("INSERT INTO applications (team_id, user_id, requirement_id, emergency_id, message) "
                       "VALUES (%s,%s,%s,%s,'hi')", (team_id or self.team_id, user["id"], requirement_id, emergency_id))

    def make_invitation(self, user, requirement_id=None):
        return execute("INSERT INTO invitations (team_id, user_id, invited_by, requirement_id) VALUES (%s,%s,%s,%s)",
                       (self.team_id, user["id"], self.owner["id"], requirement_id))

    def role_of(self, user):
        row = query_one("SELECT role FROM team_members WHERE team_id=%s AND user_id=%s", (self.team_id, user["id"]))
        return row["role"] if row else None

    def notifications(self, user, type_=None):
        return query("SELECT * FROM notifications WHERE user_id=%s" + (" AND type=%s" if type_ else ""),
                     (user["id"], type_) if type_ else (user["id"],))


class TestCreateAndView(TeamTestCase):
    def test_create_team(self):
        body = {"name": "Brand New", "event_type": "Hackathon", "event_name": "SIH", "description": "Build things",
                "capacity": 5, "skills": ["React", "python", "React"]}
        d = self.data(self.post("/teams", self.outsider, body), 201)
        self.assertEqual(d["my_role"], "owner")
        self.assertEqual(d["member_count"], 1)
        self.assertEqual(d["open_slots"], 4)
        self.assertEqual(sorted(s.lower() for s in d["skills"]), ["python", "react"])
        self.assertTrue(d["permissions"]["can_delete"])
        act = query_one("SELECT * FROM activity_log WHERE team_id=%s AND action='team_created'", (d["id"],))
        self.assertIsNotNone(act)

    def test_validation(self):
        ok_body = {"name": "Valid", "event_type": "Project", "description": "d", "capacity": 4}
        bad = [{"name": "x"}, {"event_type": "Party"}, {"capacity": 1}, {"capacity": 51}, {"capacity": "abc"},
               {"description": ""}, {"description": "x" * 2001}, {"name": "n" * 121}]
        for change in bad:
            r = self.post("/teams", self.owner, {**ok_body, **change})
            self.assertEqual(r.status_code, 400, change)
        self.assertEqual(self.post("/teams", self.owner, ok_body).status_code, 201)

    def test_requires_login(self):
        self.assertEqual(self.client.post("/api/teams", json={}).status_code, 401)

    def test_detail_public_but_members_only_for_members(self):
        d = self.data(self.get(f"/teams/{self.team_id}", self.outsider), 200)
        self.assertIsNone(d["my_role"])
        self.assertFalse(d["permissions"]["can_edit"])
        self.assertEqual(len(d["members"]), 3)
        self.assertIsNone(d["members"][0]["joined_at"])  # names only
        d = self.data(self.get(f"/teams/{self.team_id}", self.member), 200)
        self.assertEqual(d["my_role"], "member")
        self.assertIsNotNone(d["members"][0]["joined_at"])
        self.assertEqual(self.get("/teams/99999999", self.owner).status_code, 404)

    def test_detail_lists_open_emergency(self):
        execute("INSERT INTO emergency_requests (team_id, created_by, title, role_needed, slots, deadline) "
                "VALUES (%s,%s,'Need help','Dev',1, NOW() + INTERVAL 2 DAY)", (self.team_id, self.owner["id"]))
        d = self.data(self.get(f"/teams/{self.team_id}", self.outsider), 200)
        self.assertEqual(len(d["emergency"]), 1)
        self.assertEqual(d["emergency"][0]["title"], "Need help")

    def test_mine_scopes(self):
        other = self.make_team(self.admin["id"], name="Admin's team")
        created = self.data(self.get("/teams/mine?scope=created", self.admin), 200)
        joined = self.data(self.get("/teams/mine?scope=joined", self.admin), 200)
        everything = self.data(self.get("/teams/mine", self.admin), 200)
        self.assertEqual([t["id"] for t in created], [other])
        self.assertEqual([t["id"] for t in joined], [self.team_id])
        self.assertEqual({t["id"] for t in everything}, {other, self.team_id})
        self.assertEqual(joined[0]["viewer"]["role"], "admin")
        self.assertEqual(self.get("/teams/mine?scope=nope", self.admin).status_code, 400)
        self.assertEqual(self.data(self.get("/teams/mine", self.outsider), 200), [])


class TestEditDelete(TeamTestCase):
    def test_edit_permissions(self):
        self.assertEqual(self.put(f"/teams/{self.team_id}", self.member, {"name": "Hacked"}).status_code, 403)
        self.assertEqual(self.put(f"/teams/{self.team_id}", self.outsider, {"name": "Hacked"}).status_code, 403)
        d = self.data(self.put(f"/teams/{self.team_id}", self.admin,
                               {"name": "Renamed", "skills": ["Go"], "is_recruiting": False}), 200)
        self.assertEqual(d["name"], "Renamed")
        self.assertEqual(d["skills"], ["Go"])
        self.assertFalse(d["is_recruiting"])

    def test_capacity_shrink_rule(self):
        r = self.put(f"/teams/{self.team_id}", self.owner, {"capacity": 2})  # 3 members
        self.assertEqual(r.status_code, 400)
        self.assertEqual(self.put(f"/teams/{self.team_id}", self.owner, {"capacity": 3}).status_code, 200)

    def test_delete_rules_and_cascade(self):
        self.make_requirement(self.team_id)
        app_id = self.make_application(self.outsider)
        self.assertEqual(self.delete(f"/teams/{self.team_id}", self.admin).status_code, 403)
        self.assertEqual(self.delete(f"/teams/{self.team_id}", self.member).status_code, 403)
        self.assertEqual(self.delete(f"/teams/{self.team_id}", self.owner).status_code, 200)
        for table in ("team_members", "team_skills", "team_requirements", "applications", "activity_log"):
            self.assertEqual(query_one(f"SELECT COUNT(*) AS n FROM {table} WHERE team_id=%s", (self.team_id,))["n"], 0, table)
        self.assertIsNone(query_one("SELECT id FROM applications WHERE id=%s", (app_id,)))
        self.assertEqual(self.get(f"/teams/{self.team_id}", self.owner).status_code, 404)
        self.assertTrue(self.notifications(self.member, "team"))  # told about the deletion


class TestLeaveTransfer(TeamTestCase):
    def test_leave(self):
        self.assertEqual(self.post(f"/teams/{self.team_id}/leave", self.owner).status_code, 409)
        self.assertEqual(self.post(f"/teams/{self.team_id}/leave", self.outsider).status_code, 403)
        self.assertEqual(self.post(f"/teams/{self.team_id}/leave", self.member).status_code, 200)
        self.assertIsNone(self.role_of(self.member))

    def test_transfer(self):
        self.assertEqual(self.post(f"/teams/{self.team_id}/transfer", self.admin, {"user_id": self.member["id"]}).status_code, 403)
        self.assertEqual(self.post(f"/teams/{self.team_id}/transfer", self.owner, {"user_id": self.outsider["id"]}).status_code, 400)
        self.assertEqual(self.post(f"/teams/{self.team_id}/transfer", self.owner, {"user_id": self.owner["id"]}).status_code, 400)
        d = self.data(self.post(f"/teams/{self.team_id}/transfer", self.owner, {"user_id": self.member["id"]}), 200)
        self.assertEqual(d["owner"]["id"], self.member["id"])
        self.assertEqual(self.role_of(self.member), "owner")
        self.assertEqual(self.role_of(self.owner), "admin")
        self.assertEqual(self.post(f"/teams/{self.team_id}/leave", self.owner).status_code, 200)  # no longer owner


class TestMembers(TeamTestCase):
    def test_list(self):
        d = self.data(self.get(f"/teams/{self.team_id}/members", self.member), 200)
        self.assertEqual([m["role"] for m in d], ["owner", "admin", "member"])

    def test_role_and_title_rules(self):
        url = f"/teams/{self.team_id}/members/"
        # owner changes role + title
        d = self.data(self.patch(url + str(self.member["id"]), self.owner, {"role": "admin", "title": "Lead"}), 200)
        self.assertEqual((d["role"], d["title"]), ("admin", "Lead"))
        self.assertTrue(self.notifications(self.member, "team"))
        self.assertEqual(self.patch(url + str(self.member["id"]), self.owner, {"role": "member"}).status_code, 200)
        # owner role cannot be changed / assigned
        self.assertEqual(self.patch(url + str(self.owner["id"]), self.owner, {"role": "member"}).status_code, 403)
        self.assertEqual(self.patch(url + str(self.member["id"]), self.owner, {"role": "owner"}).status_code, 400)
        # admin: title of members only
        self.assertEqual(self.patch(url + str(self.member["id"]), self.admin, {"title": "Tester"}).status_code, 200)
        self.assertEqual(self.patch(url + str(self.member["id"]), self.admin, {"role": "admin"}).status_code, 403)
        self.assertEqual(self.patch(url + str(self.owner["id"]), self.admin, {"title": "Boss"}).status_code, 403)
        # member / outsider: nothing
        self.assertEqual(self.patch(url + str(self.member["id"]), self.member, {"title": "x"}).status_code, 403)
        self.assertEqual(self.patch(url + str(self.member["id"]), self.outsider, {"title": "x"}).status_code, 403)
        self.assertEqual(self.patch(url + "99999999", self.owner, {"title": "x"}).status_code, 404)
        self.assertEqual(self.patch(url + str(self.member["id"]), self.owner, {}).status_code, 400)

    def test_remove_rules(self):
        url = f"/teams/{self.team_id}/members/"
        extra = self.make_user("Extra")
        self.add_member(self.team_id, extra["id"], "admin")
        self.assertEqual(self.delete(url + str(self.owner["id"]), self.admin).status_code, 403)
        self.assertEqual(self.delete(url + str(extra["id"]), self.admin).status_code, 403)  # other admin
        self.assertEqual(self.delete(url + str(self.member["id"]), self.member).status_code, 403)
        self.assertEqual(self.delete(url + str(self.owner["id"]), self.owner).status_code, 400)  # self
        self.assertEqual(self.delete(url + str(self.member["id"]), self.admin).status_code, 200)
        self.assertIsNone(self.role_of(self.member))
        self.assertTrue(self.notifications(self.member, "team"))
        self.assertEqual(self.delete(url + str(extra["id"]), self.owner).status_code, 200)  # owner removes an admin


class TestRequirements(TeamTestCase):
    def test_crud(self):
        base = f"/teams/{self.team_id}/requirements"
        self.assertEqual(self.post(base, self.member, {"role_title": "QA"}).status_code, 403)
        self.assertEqual(self.post(base, self.admin, {"role_title": ""}).status_code, 400)
        self.assertEqual(self.post(base, self.admin, {"role_title": "QA", "slots": 99}).status_code, 400)
        r = self.data(self.post(base, self.admin, {"role_title": "Backend", "skills": ["Flask", "SQL"], "slots": 2}), 201)
        self.assertEqual(r["skills"], ["Flask", "SQL"])
        self.assertTrue(r["is_open"])
        self.assertEqual(query_one("SELECT skills FROM team_requirements WHERE id=%s", (r["id"],))["skills"], "Flask, SQL")
        r2 = self.data(self.post(base, self.owner, {"role_title": "UI", "skills": "Figma, CSS"}), 201)
        self.assertEqual(r2["skills"], ["Figma", "CSS"])
        # anyone logged in can read
        self.assertEqual(len(self.data(self.get(base, self.outsider), 200)), 2)
        # update (partial) + toggle
        u = self.data(self.put(f"{base}/{r['id']}", self.admin, {"is_open": False, "slots": 3}), 200)
        self.assertEqual((u["role_title"], u["slots"], u["is_open"]), ("Backend", 3, False))
        self.assertEqual(self.put(f"{base}/{r['id']}", self.member, {"slots": 1}).status_code, 403)
        # requirement of another team is not reachable through this team
        other_team = self.make_team(self.outsider["id"])
        self.assertEqual(self.put(f"/teams/{other_team}/requirements/{r['id']}", self.outsider, {"slots": 1}).status_code, 404)
        self.assertEqual(self.delete(f"{base}/{r['id']}", self.member).status_code, 403)
        self.assertEqual(self.delete(f"{base}/{r['id']}", self.owner).status_code, 200)
        self.assertEqual(len(self.data(self.get(base, self.owner), 200)), 1)


class TestApplications(TeamTestCase):
    def test_accept_happy_path(self):
        applicant = self.make_user("Applicant")
        req = self.make_requirement(self.team_id, slots=2)
        app_id = self.make_application(applicant, requirement_id=req)
        # permissions
        self.assertEqual(self.post(f"/applications/{app_id}/accept", self.member).status_code, 403)
        self.assertEqual(self.post(f"/applications/{app_id}/accept", applicant).status_code, 403)
        self.assertEqual(self.get(f"/teams/{self.team_id}/applications", self.member).status_code, 403)
        listed = self.data(self.get(f"/teams/{self.team_id}/applications?status=pending", self.admin), 200)
        self.assertEqual([a["id"] for a in listed], [app_id])
        self.assertEqual(listed[0]["applicant"]["id"], applicant["id"])

        d = self.data(self.post(f"/applications/{app_id}/accept", self.admin), 200)
        self.assertEqual(d["status"], "accepted")
        self.assertEqual(self.role_of(applicant), "member")
        self.assertEqual(query_one("SELECT slots, is_open FROM team_requirements WHERE id=%s", (req,))["slots"], 1)
        self.assertTrue(self.notifications(applicant, "application"))
        self.assertTrue(query_one("SELECT id FROM activity_log WHERE team_id=%s AND action='member_joined' AND user_id=%s",
                                  (self.team_id, applicant["id"])))
        self.assertTrue(self.notifications(self.owner, "team"))  # team was told
        self.assertEqual(query_one("SELECT decided_by FROM applications WHERE id=%s", (app_id,))["decided_by"], self.admin["id"])

    def test_last_slot_closes_requirement_and_emergency(self):
        applicant = self.make_user("Applicant")
        req = self.make_requirement(self.team_id, slots=1)
        em = execute("INSERT INTO emergency_requests (team_id, created_by, title, role_needed, slots, deadline) "
                     "VALUES (%s,%s,'Urgent','Dev',1, NOW() + INTERVAL 1 DAY)", (self.team_id, self.owner["id"]))
        app_id = self.make_application(applicant, requirement_id=req, emergency_id=em)
        self.data(self.post(f"/applications/{app_id}/accept", self.owner), 200)
        self.assertEqual(query_one("SELECT is_open FROM team_requirements WHERE id=%s", (req,))["is_open"], 0)
        e = query_one("SELECT slots, status FROM emergency_requests WHERE id=%s", (em,))
        self.assertEqual((e["slots"], e["status"]), (0, "filled"))

    def test_accept_when_full(self):
        self.add_member(self.team_id, self.make_user("Fourth")["id"])  # capacity 4 reached
        applicant = self.make_user("Applicant")
        app_id = self.make_application(applicant)
        r = self.post(f"/applications/{app_id}/accept", self.owner)
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.get_json()["error"]["message"], "Team is full")
        self.assertEqual(query_one("SELECT status FROM applications WHERE id=%s", (app_id,))["status"], "pending")
        self.assertIsNone(self.role_of(applicant))

    def test_accept_twice_and_reject_after_accept(self):
        applicant = self.make_user("Applicant")
        app_id = self.make_application(applicant)
        self.assertEqual(self.post(f"/applications/{app_id}/accept", self.owner).status_code, 200)
        self.assertEqual(self.post(f"/applications/{app_id}/accept", self.owner).status_code, 409)
        self.assertEqual(self.post(f"/applications/{app_id}/reject", self.owner).status_code, 409)
        self.assertEqual(self.post(f"/applications/{app_id}/withdraw", applicant).status_code, 409)
        self.assertEqual(self.post("/applications/99999999/accept", self.owner).status_code, 404)

    def test_reject(self):
        applicant = self.make_user("Applicant")
        app_id = self.make_application(applicant)
        self.assertEqual(self.post(f"/applications/{app_id}/reject", self.member).status_code, 403)
        d = self.data(self.post(f"/applications/{app_id}/reject", self.admin), 200)
        self.assertEqual(d["status"], "rejected")
        self.assertIsNone(self.role_of(applicant))
        self.assertTrue(self.notifications(applicant, "application"))
        self.assertEqual(self.post(f"/applications/{app_id}/reject", self.admin).status_code, 409)

    def test_withdraw_and_mine(self):
        applicant = self.make_user("Applicant")
        app_id = self.make_application(applicant)
        self.assertEqual(self.post(f"/applications/{app_id}/withdraw", self.owner).status_code, 403)
        mine = self.data(self.get("/applications/mine", applicant), 200)
        self.assertEqual([(a["id"], a["status"]) for a in mine], [(app_id, "pending")])
        self.assertEqual(mine[0]["team"]["id"], self.team_id)
        d = self.data(self.post(f"/applications/{app_id}/withdraw", applicant), 200)
        self.assertEqual(d["status"], "withdrawn")
        self.assertTrue(self.notifications(self.owner, "application"))
        self.assertEqual(self.post(f"/applications/{app_id}/accept", self.owner).status_code, 409)

    def test_concurrent_accepts_fill_only_one_slot(self):
        team_id = self.make_team(self.owner["id"], capacity=2)  # owner + 1 free slot
        users = [self.make_user("Racer"), self.make_user("Racer")]
        app_ids = [execute("INSERT INTO applications (team_id, user_id) VALUES (%s,%s)", (team_id, u["id"])) for u in users]
        results = []
        barrier = threading.Barrier(2)

        def accept(app_id):
            client = self.app.test_client()  # own request context -> own DB connection
            barrier.wait()
            r = client.post(f"/api/applications/{app_id}/accept", headers=self.owner["headers"], json={})
            results.append(r.status_code)

        threads = [threading.Thread(target=accept, args=(a,)) for a in app_ids]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(sorted(results), [200, 409])
        n = query_one("SELECT COUNT(*) AS n FROM team_members WHERE team_id=%s", (team_id,))["n"]
        self.assertEqual(n, 2)


class TestInvitations(TeamTestCase):
    def test_accept(self):
        invitee = self.make_user("Invitee")
        req = self.make_requirement(self.team_id, slots=2)
        inv = self.make_invitation(invitee, requirement_id=req)
        self.assertEqual(self.post(f"/invitations/{inv}/accept", self.owner).status_code, 403)  # not the invitee
        mine = self.data(self.get("/invitations/mine?status=pending", invitee), 200)
        self.assertEqual([i["id"] for i in mine], [inv])
        sent = self.data(self.get(f"/teams/{self.team_id}/invitations", self.admin), 200)
        self.assertEqual([i["id"] for i in sent], [inv])
        self.assertEqual(self.get(f"/teams/{self.team_id}/invitations", self.member).status_code, 403)

        d = self.data(self.post(f"/invitations/{inv}/accept", invitee), 200)
        self.assertEqual(d["status"], "accepted")
        self.assertEqual(self.role_of(invitee), "member")
        self.assertEqual(query_one("SELECT slots FROM team_requirements WHERE id=%s", (req,))["slots"], 1)
        self.assertTrue(self.notifications(self.owner, "invitation"))
        self.assertTrue(query_one("SELECT id FROM activity_log WHERE team_id=%s AND action='member_joined'", (self.team_id,)))
        self.assertEqual(self.post(f"/invitations/{inv}/accept", invitee).status_code, 409)

    def test_accept_when_full(self):
        self.add_member(self.team_id, self.make_user("Fourth")["id"])
        invitee = self.make_user("Invitee")
        inv = self.make_invitation(invitee)
        r = self.post(f"/invitations/{inv}/accept", invitee)
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.get_json()["error"]["message"], "Team is full")

    def test_decline(self):
        invitee = self.make_user("Invitee")
        inv = self.make_invitation(invitee)
        self.assertEqual(self.post(f"/invitations/{inv}/decline", self.member).status_code, 403)
        d = self.data(self.post(f"/invitations/{inv}/decline", invitee), 200)
        self.assertEqual(d["status"], "declined")
        self.assertIsNone(self.role_of(invitee))
        self.assertTrue(self.notifications(self.owner, "invitation"))
        self.assertEqual(self.post(f"/invitations/{inv}/decline", invitee).status_code, 409)

    def test_revoke(self):
        invitee = self.make_user("Invitee")
        inv = self.make_invitation(invitee)
        self.assertEqual(self.post(f"/invitations/{inv}/revoke", self.member).status_code, 403)
        self.assertEqual(self.post(f"/invitations/{inv}/revoke", invitee).status_code, 403)
        d = self.data(self.post(f"/invitations/{inv}/revoke", self.admin), 200)
        self.assertEqual(d["status"], "revoked")
        self.assertTrue(self.notifications(invitee, "invitation"))
        self.assertEqual(self.post(f"/invitations/{inv}/accept", invitee).status_code, 409)
