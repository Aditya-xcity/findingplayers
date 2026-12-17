"""Shared test helpers (lead-owned; read-only for workers).

Tests use a REAL MySQL server through Flask's test client - nothing is mocked - but NEVER the development
database: each test process builds its own throw-away database `teamforge_test_<pid>` from database/schema.sql
and drops it again when the process exits (atexit). The database therefore starts empty, so results are
deterministic and test accounts can never pile up in the development data.
Fixtures are inserted with direct SQL so a worker's tests never depend on another worker's endpoints.

Run from the backend folder:   python -m unittest discover -s tests -v

    class MyTests(ApiTestCase):
        def test_something(self):
            owner = self.make_user("Owner")                  # {"id":.., "email":.., "headers": {"Authorization": "Bearer .."}}
            team_id = self.make_team(owner["id"], skills=["Python"])
            r = self.client.get(f"/api/teams/{team_id}", headers=owner["headers"])
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.get_json()["data"]["id"], team_id)
"""
import atexit
import os
import re
import unittest
import uuid
from pathlib import Path

import pymysql
from flask_jwt_extended import create_access_token
from werkzeug.security import generate_password_hash

from app.config import Config

# ---- isolated test database (must run BEFORE the app opens any connection) ----
# TF_TEST_DB is set after the first import in this process, so importing this module twice never rebuilds or re-guards.
_ALREADY_BUILT = os.environ.get("TF_TEST_DB")
if _ALREADY_BUILT:
    TEST_DB = _ALREADY_BUILT
else:
    TEST_DB = os.getenv("TEST_DB_NAME") or f"teamforge_test_{os.getpid()}"
    if TEST_DB == Config.DB_NAME:
        raise RuntimeError("Refusing to run tests against the development database.")
Config.DB_NAME = TEST_DB


def _connect(database=None):
    return pymysql.connect(host=Config.DB_HOST, port=Config.DB_PORT, user=Config.DB_USER, password=Config.DB_PASSWORD,
                           database=database, charset="utf8mb4", autocommit=True)


def _schema_statements():
    """CREATE TABLE statements from schema.sql, WITHOUT its DROP/CREATE/USE DATABASE lines (so it can only hit the test DB)."""
    text = Path(__file__).resolve().parents[2].joinpath("database", "schema.sql").read_text(encoding="utf-8")
    lines = [line.split("--")[0] for line in text.splitlines()]  # drop comments (none of our SQL strings contain "--")
    text = "\n".join(lines)
    statements = [st.strip() for st in text.split(";") if st.strip()]
    return [st for st in statements if st.upper().startswith("CREATE TABLE")]


def _build_test_db():
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute(f"DROP DATABASE IF EXISTS `{TEST_DB}`")
            cur.execute(f"CREATE DATABASE `{TEST_DB}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
    finally:
        conn.close()
    conn = _connect(TEST_DB)
    try:
        with conn.cursor() as cur:
            for statement in _schema_statements():
                cur.execute(statement)
    finally:
        conn.close()


def _drop_test_db():
    conn = _connect()
    try:
        with conn.cursor() as cur:
            cur.execute(f"DROP DATABASE IF EXISTS `{TEST_DB}`")
    finally:
        conn.close()


if not _ALREADY_BUILT:
    _build_test_db()
    os.environ["TF_TEST_DB"] = TEST_DB
    atexit.register(_drop_test_db)

from app import create_app  # noqa: E402  (imported after Config.DB_NAME was switched)
from app.db import execute, query, query_one  # noqa: E402

TEST_PASSWORD = "Password123!"
_PW_HASH = generate_password_hash(TEST_PASSWORD)  # hashed once: hashing is deliberately slow


class ApiTestCase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app()
        cls.client = cls.app.test_client()
        cls._ctx = cls.app.app_context()  # lets tests call query()/execute() directly
        cls._ctx.push()

    @classmethod
    def tearDownClass(cls):
        cls._ctx.pop()

    # ---- fixtures (direct SQL) ----
    def make_user(self, name="Test User", **fields):
        email = f"{name.lower().replace(' ', '.')}.{uuid.uuid4().hex[:8]}@example.test"
        cols = {"name": name, "email": email, "password_hash": _PW_HASH}
        cols.update(fields)
        user_id = execute(
            f"INSERT INTO users ({', '.join(cols)}) VALUES ({', '.join(['%s'] * len(cols))})", tuple(cols.values()))
        token = create_access_token(identity=str(user_id))
        return {"id": user_id, "name": name, "email": email, "password": TEST_PASSWORD,
                "headers": {"Authorization": f"Bearer {token}"}}

    def add_user_skills(self, user_id, skills, proficiency="intermediate"):
        for s in skills:
            row = query_one("SELECT id FROM skills WHERE name = %s", (s,))
            sid = row["id"] if row else execute("INSERT INTO skills (name) VALUES (%s)", (s,))
            execute("INSERT IGNORE INTO user_skills (user_id, skill_id, proficiency) VALUES (%s,%s,%s)", (user_id, sid, proficiency))

    def make_team(self, owner_id, name=None, event_type="Project", capacity=4, skills=(), is_recruiting=1, description="Test team"):
        name = name or f"Team {uuid.uuid4().hex[:6]}"
        team_id = execute(
            "INSERT INTO teams (name, event_type, description, capacity, is_recruiting, owner_id) VALUES (%s,%s,%s,%s,%s,%s)",
            (name, event_type, description, capacity, is_recruiting, owner_id))
        execute("INSERT INTO team_members (team_id, user_id, role) VALUES (%s,%s,'owner')", (team_id, owner_id))
        for s in skills:
            row = query_one("SELECT id FROM skills WHERE name = %s", (s,))
            sid = row["id"] if row else execute("INSERT INTO skills (name) VALUES (%s)", (s,))
            execute("INSERT IGNORE INTO team_skills (team_id, skill_id) VALUES (%s,%s)", (team_id, sid))
        return team_id

    def add_member(self, team_id, user_id, role="member"):
        execute("INSERT INTO team_members (team_id, user_id, role) VALUES (%s,%s,%s)", (team_id, user_id, role))

    def make_requirement(self, team_id, role_title="Developer", skills="Python", slots=1):
        return execute("INSERT INTO team_requirements (team_id, role_title, skills, slots) VALUES (%s,%s,%s,%s)",
                       (team_id, role_title, skills, slots))

    # ---- request shortcuts ----
    def get(self, path, user=None, **kw):
        return self.client.get("/api" + path, headers=(user or {}).get("headers"), **kw)

    def post(self, path, user=None, json=None):
        return self.client.post("/api" + path, headers=(user or {}).get("headers"), json=json if json is not None else {})

    def put(self, path, user=None, json=None):
        return self.client.put("/api" + path, headers=(user or {}).get("headers"), json=json if json is not None else {})

    def patch(self, path, user=None, json=None):
        return self.client.patch("/api" + path, headers=(user or {}).get("headers"), json=json if json is not None else {})

    def delete(self, path, user=None):
        return self.client.delete("/api" + path, headers=(user or {}).get("headers"))

    def data(self, response, expected_status=None):
        """Return payload['data'] after asserting the envelope (and optionally the HTTP status)."""
        body = response.get_json()
        if expected_status is not None:
            self.assertEqual(response.status_code, expected_status, body)
        self.assertIn("ok", body)
        return body.get("data") if body["ok"] else body["error"]
