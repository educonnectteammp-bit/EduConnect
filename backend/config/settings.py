"""Typed application settings loaded from environment variables.

There is one Settings class with per-environment defaults and validation:
- development: readable logs, debug on, localhost CORS origins allowed.
- production: JSON logs, debug off, HTTPS-only CORS origins, TLS to the database,
  SECRET_KEY and DATABASE_URL required.
- testing: used by pytest; never reads a .env file.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
VALID_ENVS = ("development", "production", "testing")
VALID_SSL_MODES = ("disable", "allow", "prefer", "require", "verify-ca", "verify-full")
SECURE_SSL_MODES = ("require", "verify-ca", "verify-full")
VALID_LOG_LEVELS = ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL")
MIN_SECRET_KEY_LENGTH = 32


class ConfigError(RuntimeError):
    """Raised when the environment does not describe a valid configuration."""


def _to_bool(value: str | None, default: bool) -> bool:
    if value is None or value.strip() == "":
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _to_int(name: str, value: str | None, default: int, minimum: int = 0) -> int:
    if value is None or value.strip() == "":
        return default
    try:
        parsed = int(value)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer, got {value!r}") from exc
    if parsed < minimum:
        raise ConfigError(f"{name} must be >= {minimum}, got {parsed}")
    return parsed


def _split_csv(value: str | None) -> tuple[str, ...]:
    if not value:
        return ()
    return tuple(item.strip().rstrip("/") for item in value.split(",") if item.strip())


@dataclass(frozen=True)
class Settings:
    app_env: str
    debug: bool
    testing: bool
    secret_key: str
    database_url: str | None
    db_sslmode: str
    db_pool_min_size: int
    db_pool_max_size: int
    db_connect_timeout_seconds: int
    cors_origins: tuple[str, ...]
    log_level: str
    log_format: str
    host: str
    port: int
    api_version: str = "v1"
    service_name: str = "educonnect-api"
    app_version: str = "0.1.0"
    max_content_length: int = 2 * 1024 * 1024
    extra: Mapping[str, str] = field(default_factory=dict)

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def database_configured(self) -> bool:
        return bool(self.database_url)

    @property
    def api_prefix(self) -> str:
        return f"/api/{self.api_version}"

    def validate(self) -> Settings:
        errors: list[str] = []

        if self.app_env not in VALID_ENVS:
            errors.append(f"APP_ENV must be one of {VALID_ENVS}, got {self.app_env!r}")
        if self.db_sslmode not in VALID_SSL_MODES:
            errors.append(f"DB_SSLMODE must be one of {VALID_SSL_MODES}")
        if self.log_level not in VALID_LOG_LEVELS:
            errors.append(f"LOG_LEVEL must be one of {VALID_LOG_LEVELS}")
        if self.log_format not in ("json", "text"):
            errors.append("LOG_FORMAT must be 'json' or 'text'")
        if self.db_pool_max_size < max(1, self.db_pool_min_size):
            errors.append("DB_POOL_MAX_SIZE must be >= DB_POOL_MIN_SIZE and >= 1")
        if self.database_url:
            scheme = urlparse(self.database_url).scheme
            if scheme not in ("postgres", "postgresql"):
                errors.append("DATABASE_URL must be a postgresql:// connection URI")

        for origin in self.cors_origins:
            if origin == "*":
                errors.append("CORS_ORIGINS must list explicit origins; '*' is not allowed")
                continue
            parsed = urlparse(origin)
            if parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.path:
                errors.append(f"CORS origin {origin!r} must look like https://host[:port]")

        if self.is_production:
            if self.debug:
                errors.append("DEBUG must be off in production")
            if len(self.secret_key) < MIN_SECRET_KEY_LENGTH:
                errors.append(f"SECRET_KEY must be at least {MIN_SECRET_KEY_LENGTH} characters")
            if not self.database_url:
                errors.append("DATABASE_URL is required in production")
            if self.db_sslmode not in SECURE_SSL_MODES:
                errors.append(f"DB_SSLMODE must be one of {SECURE_SSL_MODES} in production")
            if not self.cors_origins:
                errors.append("CORS_ORIGINS is required in production")
            insecure = [o for o in self.cors_origins if not o.startswith("https://")]
            if insecure:
                errors.append(f"Production CORS origins must use https: {insecure}")

        if errors:
            raise ConfigError("Invalid configuration:\n  - " + "\n  - ".join(errors))
        return self


_ENV_DEFAULTS: dict[str, dict[str, str]] = {
    "development": {
        "DEBUG": "true",
        "DB_SSLMODE": "prefer",
        "LOG_LEVEL": "DEBUG",
        "LOG_FORMAT": "text",
        "CORS_ORIGINS": "http://localhost:5173,http://localhost:5174",
    },
    "testing": {
        "DEBUG": "false",
        "DB_SSLMODE": "prefer",
        "LOG_LEVEL": "WARNING",
        "LOG_FORMAT": "text",
        "CORS_ORIGINS": "http://localhost:5173",
    },
    "production": {
        "DEBUG": "false",
        "DB_SSLMODE": "require",
        "LOG_LEVEL": "INFO",
        "LOG_FORMAT": "json",
        "CORS_ORIGINS": "",
    },
}


def load_settings(
    environ: Mapping[str, str] | None = None, *, load_env_file: bool = True
) -> Settings:
    """Build validated Settings from the given mapping (defaults to os.environ).

    backend/.env is read only for development; it never overrides real env vars.
    """
    if environ is None:
        if load_env_file and os.environ.get("APP_ENV", "development") == "development":
            load_dotenv(BACKEND_DIR / ".env", override=False)
        environ = os.environ

    app_env = (environ.get("APP_ENV") or "development").strip().lower()
    defaults = _ENV_DEFAULTS.get(app_env, _ENV_DEFAULTS["development"])

    def get(name: str) -> str | None:
        value = environ.get(name)
        if value is None or value.strip() == "":
            return defaults.get(name)
        return value.strip()

    secret_key = get("SECRET_KEY") or ""
    if not secret_key and app_env != "production":
        # Development and tests get a per-process key; production must set one.
        import secrets

        secret_key = secrets.token_urlsafe(48)

    return Settings(
        app_env=app_env,
        debug=_to_bool(get("DEBUG"), default=False),
        testing=app_env == "testing",
        secret_key=secret_key,
        database_url=get("DATABASE_URL"),
        db_sslmode=(get("DB_SSLMODE") or "prefer").lower(),
        db_pool_min_size=_to_int("DB_POOL_MIN_SIZE", get("DB_POOL_MIN_SIZE"), 1),
        db_pool_max_size=_to_int("DB_POOL_MAX_SIZE", get("DB_POOL_MAX_SIZE"), 5, minimum=1),
        db_connect_timeout_seconds=_to_int(
            "DB_CONNECT_TIMEOUT_SECONDS", get("DB_CONNECT_TIMEOUT_SECONDS"), 5, minimum=1
        ),
        cors_origins=_split_csv(get("CORS_ORIGINS")),
        log_level=(get("LOG_LEVEL") or "INFO").upper(),
        log_format=(get("LOG_FORMAT") or "text").lower(),
        host=get("HOST") or "127.0.0.1",
        port=_to_int("PORT", get("PORT"), 5000, minimum=1),
    ).validate()
