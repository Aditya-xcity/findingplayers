"""Flask application factory.

Route modules live in app/routes/*.py. Each one just defines `bp = Blueprint(...)`;
they are discovered and registered automatically (so nobody needs to edit this file).
"""
import importlib
import pkgutil
from datetime import date, datetime, timedelta
from decimal import Decimal

import pymysql
from flask import Flask, jsonify
from flask.json.provider import DefaultJSONProvider
from flask_cors import CORS
from flask_jwt_extended import JWTManager
from werkzeug.exceptions import HTTPException

from . import routes
from .config import Config
from .db import close_conn, query_one
from .utils import ApiError


class IsoJSONProvider(DefaultJSONProvider):
    """Dates as ISO-8601 strings, Decimal as float (the default gives RFC-822 dates)."""

    @staticmethod
    def default(o):
        if isinstance(o, (datetime, date)):
            return o.isoformat()
        if isinstance(o, Decimal):
            return float(o)
        return DefaultJSONProvider.default(o)


def _error(status, code, message, fields=None):
    body = {"code": code, "message": message}
    if fields:
        body["fields"] = fields
    return jsonify({"ok": False, "error": body}), status


def create_app():
    Config.validate()

    app = Flask(__name__)
    app.json = IsoJSONProvider(app)
    app.config["JWT_SECRET_KEY"] = Config.JWT_SECRET_KEY
    app.config["JWT_ACCESS_TOKEN_EXPIRES"] = timedelta(hours=Config.JWT_EXPIRES_HOURS)
    app.config["MAX_CONTENT_LENGTH"] = 1 * 1024 * 1024  # 1 MB request bodies are plenty for JSON

    CORS(app, resources={r"/api/*": {"origins": Config.CORS_ORIGINS}},
         allow_headers=["Content-Type", "Authorization"], max_age=600)

    jwt = JWTManager(app)

    @jwt.token_in_blocklist_loader
    def _is_revoked(_header, payload):
        return query_one("SELECT 1 AS x FROM token_blocklist WHERE jti = %s", (payload["jti"],)) is not None

    @jwt.unauthorized_loader
    def _missing(reason):
        return _error(401, "unauthorized", "Please log in to continue.")

    @jwt.invalid_token_loader
    def _invalid(reason):
        return _error(401, "invalid_token", "Your session is invalid. Please log in again.")

    @jwt.expired_token_loader
    def _expired(_header, _payload):
        return _error(401, "token_expired", "Your session has expired. Please log in again.")

    @jwt.revoked_token_loader
    def _revoked(_header, _payload):
        return _error(401, "token_revoked", "You have been logged out. Please log in again.")

    app.teardown_appcontext(close_conn)

    @app.errorhandler(ApiError)
    def _api_error(e):
        return _error(e.status, e.code, e.message, e.fields)

    @app.errorhandler(HTTPException)
    def _http_error(e):
        return _error(e.code, e.name.lower().replace(" ", "_"), e.description)

    @app.errorhandler(pymysql.err.IntegrityError)
    def _integrity(e):
        app.logger.warning("Integrity error: %s", e)
        return _error(409, "conflict", "That conflicts with existing data (duplicate or invalid reference).")

    @app.errorhandler(pymysql.err.MySQLError)
    def _db_error(e):
        app.logger.exception("Database error")
        return _error(503, "database_unavailable", "The database is unavailable right now. Please try again.")

    @app.errorhandler(Exception)
    def _unexpected(e):
        app.logger.exception("Unhandled error")
        return _error(500, "server_error", "Something went wrong on our side.")

    @app.get("/api/health")
    def health():
        query_one("SELECT 1 AS ok")  # raises -> 503 if MySQL is down
        return jsonify({"ok": True, "data": {"status": "up", "database": "up"}})

    # auto-register every app/routes/*.py that defines `bp`
    for info in pkgutil.iter_modules(routes.__path__):
        module = importlib.import_module(f"{routes.__name__}.{info.name}")
        if hasattr(module, "bp"):
            app.register_blueprint(module.bp)

    return app
