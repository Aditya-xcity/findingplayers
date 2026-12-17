"""Settings read from environment variables (backend/.env is loaded for local dev)."""
import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")


class Config:
    DB_HOST = os.getenv("DB_HOST", "127.0.0.1")
    DB_PORT = int(os.getenv("DB_PORT", "3306"))
    DB_USER = os.getenv("DB_USER", "root")
    DB_PASSWORD = os.getenv("DB_PASSWORD", "")
    DB_NAME = os.getenv("DB_NAME", "teamforge_db")

    JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "")
    JWT_EXPIRES_HOURS = int(os.getenv("JWT_EXPIRES_HOURS", "12"))

    CORS_ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()]
    HOST = os.getenv("HOST", "127.0.0.1")
    PORT = int(os.getenv("PORT", "5000"))

    @classmethod
    def validate(cls):
        """Fail fast on an unsafe configuration instead of running with a guessable secret."""
        if len(cls.JWT_SECRET_KEY) < 32:
            raise RuntimeError(
                "JWT_SECRET_KEY is missing or shorter than 32 characters. "
                "Copy backend/.env.example to backend/.env and set it "
                "(python -c \"import secrets; print(secrets.token_hex(32))\")."
            )
