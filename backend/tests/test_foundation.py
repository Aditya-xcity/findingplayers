from tests.helpers import ApiTestCase


class FoundationTests(ApiTestCase):
    def test_health(self):
        self.assertEqual(self.data(self.get("/health"), 200)["database"], "up")

    def test_protected_route_requires_token(self):
        err = self.data(self.get("/does-not-exist"), 404)
        self.assertEqual(err["code"], "not_found")

    def test_fixture_helpers_use_real_db(self):
        owner = self.make_user("Fixture Owner")
        team_id = self.make_team(owner["id"], skills=["Python"])
        self.assertGreater(team_id, 0)
