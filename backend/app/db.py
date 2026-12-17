"""Tiny PyMySQL layer. One connection per request, always parameterized SQL.

    rows = query("SELECT * FROM teams WHERE owner_id = %s", (uid,))   # list of dicts
    row  = query_one("SELECT * FROM teams WHERE id = %s", (tid,))     # dict or None
    new_id = execute("INSERT INTO ...", (...))                        # lastrowid
    with transaction():                                               # all-or-nothing
        execute(...); execute(...)

Never build SQL with f-strings / % formatting from user input - pass values in `params`.
"""
from contextlib import contextmanager

import pymysql
import pymysql.cursors
from flask import g

from .config import Config


def get_conn():
    if "db_conn" not in g:
        g.db_conn = pymysql.connect(
            host=Config.DB_HOST,
            port=Config.DB_PORT,
            user=Config.DB_USER,
            password=Config.DB_PASSWORD,
            database=Config.DB_NAME,
            charset="utf8mb4",
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=True,
        )
    return g.db_conn


def close_conn(_exc=None):
    conn = g.pop("db_conn", None)
    if conn is not None:
        conn.close()


def query(sql, params=()):
    with get_conn().cursor() as cur:
        cur.execute(sql, params)
        return list(cur.fetchall())


def query_one(sql, params=()):
    rows = query(sql, params)
    return rows[0] if rows else None


def execute(sql, params=()):
    """Run INSERT/UPDATE/DELETE. Returns lastrowid. Use execute_count() if you need rows affected."""
    with get_conn().cursor() as cur:
        cur.execute(sql, params)
        return cur.lastrowid


def execute_count(sql, params=()):
    with get_conn().cursor() as cur:
        return cur.execute(sql, params)


@contextmanager
def transaction():
    """Group statements (including notify()/log_activity()) into one commit; rolls back on any exception."""
    conn = get_conn()
    conn.begin()
    try:
        yield
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
