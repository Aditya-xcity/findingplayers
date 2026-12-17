"""Auth endpoint tests (real database, real API calls)."""
import uuid

from app.db import query_one
from tests.helpers import ApiTestCase

PASSWORD = "Secret123"


class AuthTests(ApiTestCase):
    def new_email(self):
        return f"auth.{uuid.uuid4().hex[:10]}@example.test"

    def register(self, email=None, password=PASSWORD, name="Auth Tester"):
        email = email or self.new_email()
        r = self.post("/auth/register", json={"name": name, "email": email, "password": password})
        return r, email

    def registered_user(self):
        r, email = self.register()
        d = self.data(r, 201)
        return {"id": d["user"]["id"], "email": email, "token": d["token"],
                "headers": {"Authorization": f"Bearer {d['token']}"}}

    # ---- register ----
    def test_register_success(self):
        r, email = self.register(email=" " + self.new_email().upper() + " ")
        d = self.data(r, 201)
        self.assertTrue(d["token"])
        self.assertEqual(set(d["user"]), {"id", "name", "email", "initials", "role", "availability"})
        self.assertEqual(d["user"]["initials"], "AT")
        self.assertEqual(d["user"]["email"], email.strip().lower())
        self.assertNotIn("password_hash", d["user"])

    def test_register_duplicate_email(self):
        _, email = self.register()
        r, _ = self.register(email=email.upper())
        self.assertEqual(self.data(r, 409)["code"], "conflict")

    def test_register_weak_passwords(self):
        for pw in ("short1", "onlyletters", "12345678", "x" * 129 + "1"):
            r, _ = self.register(password=pw)
            err = self.data(r, 400)
            self.assertEqual(err["code"], "validation_error", pw)
            self.assertIn("password", err["fields"])

    def test_register_invalid_email_and_name(self):
        r, _ = self.register(email="not-an-email")
        self.assertIn("email", self.data(r, 400)["fields"])
        r, _ = self.register(name="A")
        self.assertIn("name", self.data(r, 400)["fields"])

    def test_password_is_hashed_in_db(self):
        r, email = self.register()
        self.data(r, 201)
        row = query_one("SELECT password_hash FROM users WHERE email = %s", (email,))
        self.assertNotEqual(row["password_hash"], PASSWORD)
        self.assertNotIn(PASSWORD, row["password_hash"])

    # ---- login ----
    def test_login_success(self):
        _, email = self.register()
        d = self.data(self.post("/auth/login", json={"email": email.upper(), "password": PASSWORD}), 200)
        self.assertTrue(d["token"])
        self.assertEqual(d["user"]["email"], email)

    def test_login_failures_look_identical(self):
        _, email = self.register()
        wrong = self.post("/auth/login", json={"email": email, "password": "Wrong12345"})
        unknown = self.post("/auth/login", json={"email": self.new_email(), "password": "Wrong12345"})
        a, b = self.data(wrong, 401), self.data(unknown, 401)
        self.assertEqual(a["code"], "invalid_credentials")
        self.assertEqual(a, b)

    def test_login_sql_injection_input(self):
        r = self.post("/auth/login", json={"email": "' OR '1'='1' --", "password": "x' OR '1'='1"})
        self.assertEqual(self.data(r, 401)["code"], "invalid_credentials")
        r, _ = self.register(email="a'; DROP TABLE users; --@example.test")
        self.assertIn(r.status_code, (201, 400))
        self.assertIsNotNone(query_one("SELECT COUNT(*) AS n FROM users"))  # table still there

    def test_login_rate_limit(self):
        email = self.new_email()
        for _ in range(10):
            self.assertEqual(self.post("/auth/login", json={"email": email, "password": "Wrong12345"}).status_code, 401)
        r = self.post("/auth/login", json={"email": email, "password": "Wrong12345"})
        self.assertEqual(self.data(r, 429)["code"], "rate_limited")

    # ---- me / logout ----
    def test_me_with_and_without_token(self):
        user = self.registered_user()
        d = self.data(self.get("/auth/me", user), 200)
        self.assertEqual(d["id"], user["id"])
        self.assertNotIn("password_hash", d)
        self.assertEqual(self.data(self.get("/auth/me"), 401)["code"], "unauthorized")
        bad = {"headers": {"Authorization": "Bearer garbage"}}
        self.assertEqual(self.data(self.get("/auth/me", bad), 401)["code"], "invalid_token")

    def test_logout_revokes_token(self):
        user = self.registered_user()
        self.data(self.post("/auth/logout", user), 200)
        self.assertEqual(self.data(self.get("/auth/me", user), 401)["code"], "token_revoked")

    # ---- change password ----
    def test_change_password(self):
        user = self.registered_user()
        path = "/auth/change-password"
        r = self.post(path, user, {"current_password": "Wrong12345", "new_password": "NewSecret456"})
        self.assertIn("current_password", self.data(r, 400)["fields"])
        r = self.post(path, user, {"current_password": PASSWORD, "new_password": PASSWORD})
        self.assertIn("new_password", self.data(r, 400)["fields"])
        r = self.post(path, user, {"current_password": PASSWORD, "new_password": "weak"})
        self.assertIn("new_password", self.data(r, 400)["fields"])
        self.data(self.post(path, user, {"current_password": PASSWORD, "new_password": "NewSecret456"}), 200)
        old = self.post("/auth/login", json={"email": user["email"], "password": PASSWORD})
        self.assertEqual(old.status_code, 401)
        new = self.post("/auth/login", json={"email": user["email"], "password": "NewSecret456"})
        self.assertEqual(new.status_code, 200)

    # ---- delete account ----
    def test_delete_account(self):
        user = self.registered_user()
        r = self.client.open("/api/auth/account", method="DELETE", headers=user["headers"], json={"password": "Wrong12345"})
        self.assertEqual(r.status_code, 400)
        r = self.client.open("/api/auth/account", method="DELETE", headers=user["headers"], json={"password": PASSWORD})
        self.assertEqual(r.status_code, 200)
        self.assertIsNone(query_one("SELECT 1 AS x FROM users WHERE user_id = %s", (user["id"],)))
        self.assertEqual(self.post("/auth/login", json={"email": user["email"], "password": PASSWORD}).status_code, 401)

    def test_delete_account_blocked_for_team_owner(self):
        user = self.registered_user()
        self.make_team(user["id"])
        r = self.client.open("/api/auth/account", method="DELETE", headers=user["headers"], json={"password": PASSWORD})
        err = self.data(r, 409)
        self.assertEqual(err["code"], "conflict")
        self.assertIn("team", err["message"].lower())
        self.assertIsNotNone(query_one("SELECT 1 AS x FROM users WHERE user_id = %s", (user["id"],)))
