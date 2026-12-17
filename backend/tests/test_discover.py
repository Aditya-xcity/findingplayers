"""Tests for routes/discover.py (real database, Flask test client, fixtures via direct SQL)."""
import unittest
import uuid

from app.db import execute, query, query_one
from tests.helpers import ApiTestCase


def tag():
    """Short unique text so searches only find this test's own rows."""
    return uuid.uuid4().hex[:8]


class DiscoverTestCase(ApiTestCase):
    def setUp(self):
        self.t = tag()
        self.s1, self.s2, self.s3 = f"Alpha{self.t}", f"Beta{self.t}", f"Gamma{self.t}"
        self.owner = self.make_user("Owner Person")
        self.viewer = self.make_user("Viewer Person", availability="available")
        self.add_user_skills(self.viewer["id"], [self.s1])

    def team(self, **kw):
        kw.setdefault("name", f"Team {self.t} {tag()}")
        return self.make_team(self.owner["id"], **kw)

    def teams(self, user=None, **params):
        r = self.get("/discover/teams", user or self.viewer, query_string=params)
        return self.data(r, 200)

    def members(self, user=None, **params):
        r = self.get("/discover/members", user or self.viewer, query_string=params)
        return self.data(r, 200)

    def notifications(self, user_id, type_):
        return query("SELECT * FROM notifications WHERE user_id = %s AND type = %s", (user_id, type_))


class TeamSearchTests(DiscoverTestCase):
    def test_requires_login(self):
        self.assertEqual(self.get("/discover/teams").status_code, 401)
        self.assertEqual(self.get("/discover/members").status_code, 401)
        self.assertEqual(self.get("/discover/emergency").status_code, 401)
        self.assertEqual(self.post("/teams/1/applications").status_code, 401)

    def test_search_by_name_event_description_and_skill(self):
        tid = self.team(skills=[self.s2])
        execute("UPDATE teams SET event_name = %s, description = %s WHERE id = %s",
                (f"Event{self.t}", f"About Desc{self.t}", tid))
        for q in (self.t, f"Event{self.t}", f"Desc{self.t}", self.s2):
            self.assertIn(tid, [x["id"] for x in self.teams(q=q)], q)
        self.assertEqual(self.teams(q=f"nomatch{self.t}"), [])

    def test_card_shape(self):
        tid = self.team(capacity=5, skills=[self.s1, self.s2])
        self.make_requirement(tid, "Backend", self.s3, slots=2)
        self.make_requirement(tid, "Designer", "", slots=1)
        card = self.teams(q=self.t)[0]
        self.assertEqual(card["id"], tid)
        self.assertEqual((card["member_count"], card["open_slots"], card["open_roles"]), (1, 4, 3))
        self.assertEqual(sorted(card["skills"]), sorted([self.s1, self.s2]))
        self.assertEqual(card["owner"]["id"], self.owner["id"])
        self.assertEqual(card["owner"]["initials"], "OP")
        self.assertEqual(card["viewer"], {"is_member": False, "role": None,
                                          "application_status": None, "invitation_status": None})

    def test_skill_filter_is_any_match(self):
        a = self.team(skills=[self.s1])
        b = self.team(skills=[self.s2])
        c = self.team(skills=[self.s3])
        ids = [x["id"] for x in self.teams(q=self.t, skills=f"{self.s1},{self.s2}")]
        self.assertIn(a, ids)
        self.assertIn(b, ids)
        self.assertNotIn(c, ids)

    def test_event_type_availability_and_role_filters(self):
        hack = self.team(event_type="Hackathon")
        full = self.team(capacity=1)
        closed = self.team(is_recruiting=0)
        with_role = self.team()
        self.make_requirement(with_role, f"Wizard{self.t}", "x", 1)
        ids = lambda **p: [x["id"] for x in self.teams(q=self.t, **p)]
        self.assertEqual(ids(event_type="Hackathon"), [hack])
        open_ids = ids(availability="open")
        self.assertIn(hack, open_ids)
        self.assertNotIn(full, open_ids)
        self.assertNotIn(closed, open_ids)
        self.assertEqual(ids(availability="full"), [full])
        self.assertEqual(ids(role=f"wizard{self.t}"), [with_role])

    def test_closed_requirement_does_not_count_or_match_role(self):
        tid = self.team()
        rid = self.make_requirement(tid, f"Closed{self.t}", "x", 3)
        execute("UPDATE team_requirements SET is_open = 0 WHERE id = %s", (rid,))
        self.assertEqual(self.teams(q=self.t, role=f"Closed{self.t}"), [])
        self.assertEqual(self.teams(q=self.t)[0]["open_roles"], 0)

    def test_like_wildcards_are_escaped(self):
        self.team(name=f"Plain {self.t}")
        self.assertEqual(self.teams(q=f"%{self.t}"), [])
        self.assertEqual(self.teams(q=f"P_ain {self.t}"), [])

    def test_sort_new_and_match(self):
        old = self.team(skills=[self.s1])           # needs exactly what the viewer has -> high score
        new = self.team(skills=[self.s2])           # no overlap -> low score
        execute("UPDATE teams SET created_at = created_at - INTERVAL 1 DAY WHERE id = %s", (old,))
        self.assertEqual([x["id"] for x in self.teams(q=self.t, sort="new")], [new, old])
        self.assertEqual([x["id"] for x in self.teams(q=self.t, sort="match")], [old, new])

    def test_excludes_own_and_joined_teams(self):
        mine = self.make_team(self.viewer["id"], name=f"Mine {self.t}")
        joined = self.team()
        self.add_member(joined, self.viewer["id"])
        other = self.team()
        ids = [x["id"] for x in self.teams(q=self.t)]
        self.assertIn(other, ids)
        self.assertNotIn(mine, ids)
        self.assertNotIn(joined, ids)

    def test_match_score_values(self):
        # needed = {s1, s2} (team skills) + {s3} (open requirement) -> viewer has only s1 -> 33
        tid = self.team(skills=[self.s1, self.s2], event_type="Hackathon")
        self.make_requirement(tid, "Dev", self.s3, 1)
        execute("UPDATE users SET availability = 'busy' WHERE user_id = %s", (self.viewer["id"],))
        self.assertEqual(self.teams(q=self.t)[0]["match_score"], 33)
        # available: +5
        execute("UPDATE users SET availability = 'available' WHERE user_id = %s", (self.viewer["id"],))
        self.assertEqual(self.teams(q=self.t)[0]["match_score"], 38)
        # preferred event mentions Hackathon: +10
        execute("UPDATE users SET preferred_events = 'Hackathon, Research' WHERE user_id = %s", (self.viewer["id"],))
        self.assertEqual(self.teams(q=self.t)[0]["match_score"], 48)
        # all skills known -> capped at 100
        self.add_user_skills(self.viewer["id"], [self.s2, self.s3])
        self.assertEqual(self.teams(q=self.t)[0]["match_score"], 100)

    def test_match_score_zero_when_nothing_needed(self):
        self.team()
        self.assertEqual(self.teams(q=self.t)[0]["match_score"], 0)

    def test_viewer_relation_block(self):
        tid = self.team()
        execute("INSERT INTO applications (team_id, user_id, status) VALUES (%s,%s,'rejected')", (tid, self.viewer["id"]))
        execute("INSERT INTO invitations (team_id, user_id, invited_by) VALUES (%s,%s,%s)", (tid, self.viewer["id"], self.owner["id"]))
        v = self.teams(q=self.t)[0]["viewer"]
        self.assertEqual((v["application_status"], v["invitation_status"]), ("rejected", "pending"))

    def test_validation_errors(self):
        for params in ({"event_type": "Party"}, {"availability": "maybe"}, {"sort": "random"}):
            self.assertEqual(self.get("/discover/teams", self.viewer, query_string=params).status_code, 400, params)


class MemberSearchTests(DiscoverTestCase):
    def person(self, name, **fields):
        return self.make_user(f"{name} {self.t}", **fields)

    def test_privacy_hidden_users_never_listed(self):
        hidden = self.person("Hidden", is_discoverable=0)
        shown = self.person("Shown")
        ids = [p["id"] for p in self.members(q=self.t)]
        self.assertIn(shown["id"], ids)
        self.assertNotIn(hidden["id"], ids)
        self.assertNotIn(self.viewer["id"], [p["id"] for p in self.members()])

    def test_search_filters_and_person_shape(self):
        ann = self.person("Ann", course="Computer Science", experience_level="advanced", bio="loves robots")
        self.add_user_skills(ann["id"], [self.s2])
        execute("INSERT INTO user_interests (user_id, interest) VALUES (%s,%s)", (ann["id"], f"Robotics{self.t}"))
        bob = self.person("Bob", availability="busy")
        self.add_user_skills(bob["id"], [self.s3])

        by_q = {p["id"] for p in self.members(q=self.s2)}
        self.assertEqual(by_q, {ann["id"]})
        self.assertEqual({p["id"] for p in self.members(q=f"Robotics{self.t}")}, {ann["id"]})
        self.assertEqual({p["id"] for p in self.members(q=f"{self.t}", experience="advanced")}, {ann["id"]})
        self.assertEqual({p["id"] for p in self.members(q=f"{self.t}", available="1")}, {ann["id"]})
        self.assertEqual({p["id"] for p in self.members(skills=f"{self.s2},{self.s3}")}, {ann["id"], bob["id"]})
        self.assertEqual({p["id"] for p in self.members(interest=f"robotics{self.t}")}, {ann["id"]})

        card = self.members(q=self.s2)[0]
        for key in ("id", "name", "initials", "course", "location", "bio", "availability", "experience_level",
                    "skills", "interests", "match_score", "github_url"):
            self.assertIn(key, card)
        self.assertEqual(card["skills"], [self.s2])
        self.assertEqual(card["interests"], [f"Robotics{self.t}"])

    def test_sort_by_name(self):
        z = self.person("Zed")
        a = self.person("Abe")
        ids = [p["id"] for p in self.members(q=self.t, sort="name")]
        self.assertEqual(ids, [a["id"], z["id"]])

    def test_match_score_is_against_my_teams(self):
        # my team needs s2 + s3; candidate has s2 only -> 50, +5 available = 55
        self.make_team(self.viewer["id"], name=f"Mine {self.t}", skills=[self.s2, self.s3])
        cand = self.person("Cand")
        self.add_user_skills(cand["id"], [self.s2])
        self.assertEqual(self.members(q=self.t)[0]["match_score"], 55)

    def test_match_score_zero_without_managed_team(self):
        cand = self.person("Cand")
        self.add_user_skills(cand["id"], [self.s1])
        self.assertEqual(self.members(q=self.t)[0]["match_score"], 0)

    def test_limit_applies_after_scoring_and_ties_are_deterministic(self):
        # many low-scoring people sort BEFORE the best match alphabetically; the best must still make a limit-3 list
        self.make_team(self.viewer["id"], name=f"Mine {self.t}", skills=[self.s2, self.s3])
        for i in range(8):
            self.add_user_skills(self.person(f"Aaa{i}")["id"], [self.s2])          # score 50+5
        best = self.person("Zzz Best")
        self.add_user_skills(best["id"], [self.s2, self.s3])                       # score 100
        top = self.data(self.get("/discover/recommendations", self.viewer, query_string={"limit": 3}), 200)["members"]
        self.assertEqual(top[0]["id"], best["id"])
        self.assertEqual(len(top), 3)
        # ties (score 55) come back by name then id, identically on every call
        again = self.data(self.get("/discover/recommendations", self.viewer, query_string={"limit": 3}), 200)["members"]
        self.assertEqual([p["id"] for p in top], [p["id"] for p in again])
        self.assertEqual([p["name"] for p in top[1:]], sorted(p["name"] for p in top[1:]))

    def test_recommendations(self):
        mine = self.make_team(self.viewer["id"], name=f"Mine {self.t}", skills=[self.s2])
        good_team = self.team(skills=[self.s1])
        none_team = self.team(skills=[self.s3])
        cand = self.person("Cand")
        self.add_user_skills(cand["id"], [self.s2])
        data = self.data(self.get("/discover/recommendations", self.viewer, query_string={"limit": 20}), 200)
        team_ids = [t["id"] for t in data["teams"]]
        self.assertIn(good_team, team_ids)
        self.assertNotIn(mine, team_ids)
        if none_team in team_ids:  # (the shared DB may push it out of the top 20)
            self.assertLess(team_ids.index(good_team), team_ids.index(none_team))
        self.assertIn(cand["id"], [p["id"] for p in data["members"]])
        self.assertEqual(self.get("/discover/recommendations", self.viewer, query_string={"limit": 0}).status_code, 400)


class ApplyTests(DiscoverTestCase):
    def apply(self, tid, user=None, **body):
        return self.post(f"/teams/{tid}/applications", user or self.viewer, body)

    def test_apply_happy_path_notifies_owner_and_admins(self):
        tid = self.team(skills=[self.s1])
        admin = self.make_user("Admin Person")
        self.add_member(tid, admin["id"], "admin")
        data = self.data(self.apply(tid, message="Hi!"), 201)
        self.assertEqual(data["status"], "pending")
        self.assertEqual(data["team"]["id"], tid)
        self.assertEqual(data["applicant"]["id"], self.viewer["id"])
        self.assertEqual(data["applicant"]["skills"], [self.s1])
        self.assertEqual(data["message"], "Hi!")
        for u in (self.owner, admin):
            notes = self.notifications(u["id"], "application")
            self.assertEqual(len(notes), 1)
            self.assertEqual(notes[0]["team_id"], tid)
        self.assertEqual(self.notifications(self.viewer["id"], "application"), [])
        # card now shows the pending state
        self.assertEqual(self.teams(q=self.t)[0]["viewer"]["application_status"], "pending")

    def test_apply_without_body_works(self):
        tid = self.team()
        self.data(self.client.post(f"/api/teams/{tid}/applications", headers=self.viewer["headers"]), 201)

    def test_duplicate_pending_is_409(self):
        tid = self.team()
        self.data(self.apply(tid), 201)
        err = self.data(self.apply(tid), 409)
        self.assertIn("pending", err["message"])

    def test_member_full_and_not_recruiting_are_409(self):
        member_team = self.team()
        self.add_member(member_team, self.viewer["id"])
        self.assertIn("already a member", self.data(self.apply(member_team), 409)["message"])
        self.assertIn("full", self.data(self.apply(self.team(capacity=1)), 409)["message"])
        self.assertIn("not recruiting", self.data(self.apply(self.team(is_recruiting=0)), 409)["message"])

    def test_unknown_team_404_and_bad_input_400(self):
        self.assertEqual(self.apply(999999999).status_code, 404)
        tid = self.team()
        self.assertEqual(self.apply(tid, message="x" * 1001).status_code, 400)
        self.assertEqual(self.apply(tid, requirement_id="abc").status_code, 400)
        other_req = self.make_requirement(self.team())  # a role that belongs to a different team
        self.assertEqual(self.apply(tid, requirement_id=other_req).status_code, 400)
        self.assertEqual(self.apply(tid, emergency_id=999999999).status_code, 400)

    def test_reapply_after_rejection_resets_same_row(self):
        tid = self.team()
        first = self.data(self.apply(tid, message="one"), 201)
        execute("UPDATE applications SET status = 'rejected', decided_by = %s WHERE id = %s", (self.owner["id"], first["id"]))
        again = self.data(self.apply(tid, message="two"), 201)
        self.assertEqual(again["id"], first["id"])
        self.assertEqual((again["status"], again["message"]), ("pending", "two"))
        row = query_one("SELECT decided_by FROM applications WHERE id = %s", (first["id"],))
        self.assertIsNone(row["decided_by"])
        self.assertEqual(query_one("SELECT COUNT(*) AS n FROM applications WHERE team_id = %s", (tid,))["n"], 1)

    def test_reapply_after_withdrawn(self):
        tid = self.team()
        first = self.data(self.apply(tid), 201)
        execute("UPDATE applications SET status = 'withdrawn' WHERE id = %s", (first["id"],))
        self.assertEqual(self.data(self.apply(tid), 201)["status"], "pending")

    def test_apply_for_a_role(self):
        tid = self.team()
        rid = self.make_requirement(tid, "Backend", "Python", 1)
        self.assertEqual(self.data(self.apply(tid, requirement_id=rid), 201)["requirement_id"], rid)


class InviteTests(DiscoverTestCase):
    def invite(self, tid, user, target_id, **extra):
        return self.post(f"/teams/{tid}/invitations", user, {"user_id": target_id, **extra})

    def test_owner_and_admin_can_invite_and_invitee_is_notified(self):
        tid = self.team()
        admin = self.make_user("Admin Person")
        self.add_member(tid, admin["id"], "admin")
        data = self.data(self.invite(tid, self.owner, self.viewer["id"], message="Join us"), 201)
        self.assertEqual(data["status"], "pending")
        self.assertEqual(data["invited_user"]["id"], self.viewer["id"])
        self.assertEqual(data["invited_by"]["id"], self.owner["id"])
        self.assertEqual(len(self.notifications(self.viewer["id"], "invitation")), 1)
        other = self.make_user("Other Person")
        self.data(self.invite(tid, admin, other["id"]), 201)

    def test_plain_member_and_outsider_cannot_invite(self):
        tid = self.team()
        member = self.make_user("Plain Member")
        self.add_member(tid, member["id"], "member")
        self.assertEqual(self.invite(tid, member, self.viewer["id"]).status_code, 403)
        self.assertEqual(self.invite(tid, self.viewer, member["id"]).status_code, 403)
        self.assertEqual(self.invite(999999999, self.owner, self.viewer["id"]).status_code, 404)

    def test_duplicate_and_already_member_are_409(self):
        tid = self.team()
        self.data(self.invite(tid, self.owner, self.viewer["id"]), 201)
        self.assertIn("pending", self.data(self.invite(tid, self.owner, self.viewer["id"]), 409)["message"])
        member = self.make_user("Plain Member")
        self.add_member(tid, member["id"])
        self.assertIn("already a member", self.data(self.invite(tid, self.owner, member["id"]), 409)["message"])

    def test_reinvite_after_decline_resets_row(self):
        tid = self.team()
        first = self.data(self.invite(tid, self.owner, self.viewer["id"]), 201)
        execute("UPDATE invitations SET status = 'declined' WHERE id = %s", (first["id"],))
        again = self.data(self.invite(tid, self.owner, self.viewer["id"]), 201)
        self.assertEqual((again["id"], again["status"]), (first["id"], "pending"))

    def test_validation(self):
        tid = self.team()
        self.assertEqual(self.post(f"/teams/{tid}/invitations", self.owner, {}).status_code, 400)
        self.assertEqual(self.invite(tid, self.owner, "abc").status_code, 400)
        self.assertEqual(self.invite(tid, self.owner, self.owner["id"]).status_code, 400)
        self.assertEqual(self.invite(tid, self.owner, 999999999).status_code, 404)
        self.assertEqual(self.post(f"/teams/{tid}/invitations", self.owner).status_code, 400)


class EmergencyTests(DiscoverTestCase):
    FUTURE = "2099-01-01 10:00"

    def emergency(self, tid, user=None, **extra):
        body = {"title": f"Need help {self.t}", "role_needed": "Developer", "deadline": self.FUTURE}
        body.update(extra)
        return self.post(f"/teams/{tid}/emergency", user or self.owner, body)

    def test_create_list_and_shape(self):
        tid = self.team(event_type="Hackathon")
        data = self.data(self.emergency(tid, skills=[self.s1, self.s2], slots=2, description="Soon"), 201)
        self.assertEqual(data["status"], "open")
        self.assertEqual(data["slots"], 2)
        self.assertEqual(data["skills"], [self.s1, self.s2])
        self.assertEqual(data["team"]["id"], tid)
        self.assertEqual(data["created_by"]["id"], self.owner["id"])
        self.assertEqual(data["viewer"], {"application_status": None})
        act = query_one("SELECT * FROM activity_log WHERE team_id = %s AND action = 'emergency_posted'", (tid,))
        self.assertIsNotNone(act)

        listed = self.data(self.get("/discover/emergency", self.viewer, query_string={"q": self.t}), 200)
        self.assertEqual([e["id"] for e in listed], [data["id"]])
        by_skill = self.data(self.get("/discover/emergency", self.viewer, query_string={"skills": self.s2}), 200)
        self.assertIn(data["id"], [e["id"] for e in by_skill])
        other = self.data(self.get("/discover/emergency", self.viewer, query_string={"skills": self.s3, "q": self.t}), 200)
        self.assertEqual(other, [])

    def test_expired_and_closed_not_listed(self):
        tid = self.team()
        expired = self.data(self.emergency(tid), 201)["id"]
        execute("UPDATE emergency_requests SET deadline = NOW() - INTERVAL 1 HOUR WHERE id = %s", (expired,))
        closed = self.data(self.emergency(tid), 201)["id"]
        execute("UPDATE emergency_requests SET status = 'closed' WHERE id = %s", (closed,))
        live = self.data(self.emergency(tid), 201)["id"]
        ids = [e["id"] for e in self.data(self.get("/discover/emergency", self.viewer, query_string={"q": self.t}), 200)]
        self.assertEqual(ids, [live])

    def test_own_team_requests_hidden_from_discover_but_in_mine(self):
        tid = self.team()
        eid = self.data(self.emergency(tid), 201)["id"]
        self.assertNotIn(eid, [e["id"] for e in self.data(self.get("/discover/emergency", self.owner), 200)])
        mine = self.data(self.get("/emergency/mine", self.owner), 200)
        self.assertIn(eid, [e["id"] for e in mine])
        self.assertNotIn(eid, [e["id"] for e in self.data(self.get("/emergency/mine", self.viewer), 200)])

    def test_permissions(self):
        tid = self.team()
        member = self.make_user("Plain Member")
        self.add_member(tid, member["id"])
        self.assertEqual(self.emergency(tid, member).status_code, 403)
        self.assertEqual(self.emergency(tid, self.viewer).status_code, 403)
        self.assertEqual(self.emergency(999999999).status_code, 404)
        admin = self.make_user("Admin Person")
        self.add_member(tid, admin["id"], "admin")
        self.data(self.emergency(tid, admin), 201)

    def test_validation_errors(self):
        tid = self.team()
        self.assertEqual(self.post(f"/teams/{tid}/emergency", self.owner, {}).status_code, 400)
        self.assertEqual(self.emergency(tid, title="").status_code, 400)
        self.assertEqual(self.emergency(tid, role_needed="").status_code, 400)
        self.assertEqual(self.emergency(tid, deadline="not a date").status_code, 400)
        self.assertEqual(self.emergency(tid, deadline="2001-01-01 10:00").status_code, 400)
        self.assertEqual(self.emergency(tid, slots=0).status_code, 400)
        self.assertEqual(self.emergency(tid, slots=21).status_code, 400)
        self.assertEqual(self.emergency(tid, skills="a" * 300).status_code, 400)
        self.assertEqual(self.emergency(tid, skills=["x" * 30 + str(i) for i in range(10)]).status_code, 400)

    def test_notification_fan_out(self):
        tid = self.team()
        match = self.make_user("Match Person", availability="available")
        self.add_user_skills(match["id"], [self.s2])
        busy = self.make_user("Busy Person", availability="busy")
        self.add_user_skills(busy["id"], [self.s2])
        hidden = self.make_user("Hidden Person", is_discoverable=0)
        self.add_user_skills(hidden["id"], [self.s2])
        nomatch = self.make_user("Nomatch Person")
        self.add_user_skills(nomatch["id"], [self.s3])
        teammate = self.make_user("Team Mate")
        self.add_user_skills(teammate["id"], [self.s2])
        self.add_member(tid, teammate["id"])
        self.data(self.emergency(tid, skills=[self.s2]), 201)
        self.assertEqual(len(self.notifications(match["id"], "team")), 1)
        for u in (busy, hidden, nomatch, teammate, self.owner):
            self.assertEqual(self.notifications(u["id"], "team"), [], u["email"])

    def test_notification_fan_out_capped_at_20(self):
        tid = self.team()
        for i in range(22):
            u = self.make_user(f"Fan {i}", availability="available")
            self.add_user_skills(u["id"], [self.s3])
        self.data(self.emergency(tid, skills=[self.s3]), 201)
        n = query_one("SELECT COUNT(*) AS n FROM notifications WHERE team_id = %s AND type = 'team'", (tid,))["n"]
        self.assertEqual(n, 20)

    def test_apply_through_emergency_and_viewer_status(self):
        tid = self.team()
        eid = self.data(self.emergency(tid), 201)["id"]
        data = self.data(self.post(f"/teams/{tid}/applications", self.viewer, {"emergency_id": eid}), 201)
        self.assertEqual(data["emergency_id"], eid)
        listed = self.data(self.get("/discover/emergency", self.viewer, query_string={"q": self.t}), 200)
        self.assertEqual(listed[0]["viewer"]["application_status"], "pending")

    def test_close(self):
        tid = self.team()
        eid = self.data(self.emergency(tid), 201)["id"]
        self.assertEqual(self.post(f"/emergency/{eid}/close", self.viewer).status_code, 403)
        member = self.make_user("Plain Member")
        self.add_member(tid, member["id"])
        self.assertEqual(self.post(f"/emergency/{eid}/close", member).status_code, 403)
        self.assertEqual(self.data(self.post(f"/emergency/{eid}/close", self.owner), 200)["status"], "closed")
        self.assertEqual(self.post(f"/emergency/{eid}/close", self.owner).status_code, 409)
        self.assertEqual(self.post("/emergency/999999999/close", self.owner).status_code, 404)
        self.assertEqual(self.get("/discover/emergency", self.viewer, query_string={"q": self.t}).get_json()["data"], [])


if __name__ == "__main__":
    unittest.main()
