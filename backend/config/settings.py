"""Typed application settings loaded from environment variables.

There is one Settings class with per-environment defaults and validation:
- development: readable logs, debug on, localhost CORS origins allowed.
- production: JSON logs, debug off, HTTPS-only CORS origins, TLS to the database,
  SECRET_KEY and DATABASE_URL required.
- testing: used by pytest; never reads a .env file.
"""

from __future__ import annotations

import os
import re
import tempfile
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
EMAIL_RE = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")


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
    # Supabase Auth. The service-role key is backend-only and never sent to a client.
    supabase_url: str | None = None
    supabase_anon_key: str | None = None
    supabase_service_role_key: str | None = None
    # Legacy HS256 JWT secret; when unset, tokens are verified with the project's JWKS.
    supabase_jwt_secret: str | None = None
    # Frontend base URLs, used for password-reset links.
    staff_app_url: str = "http://localhost:5173"
    portal_app_url: str = "http://localhost:5174"
    # Number of reverse proxies in front of the API (Render: 1). Used for client IPs.
    trusted_proxy_count: int = 0
    ratelimit_storage_uri: str = "memory://"
    login_rate_limit: str = "10 per minute;50 per hour"
    api_version: str = "v1"
    service_name: str = "educonnect-api"
    app_version: str = "0.1.0"
    max_content_length: int = 2 * 1024 * 1024
    # File storage (ADR-031): "supabase" (private bucket, service-role key, backend only)
    # or "local" (a folder on this machine; development and tests only).
    storage_backend: str = "local"
    storage_bucket: str = "educonnect-private"
    local_storage_dir: str = ""
    # Notification delivery (ADR-035, ADR-036). Providers: "brevo" / "meta" (real),
    # "mock" (development and tests only; refused in production) or "disabled".
    notify_email_provider: str = "mock"
    brevo_api_key: str | None = None
    brevo_api_url: str = "https://api.brevo.com/v3"
    brevo_sender_email: str | None = None
    brevo_sender_name: str = "EduConnect"
    brevo_reply_to: str | None = None
    # Token Brevo sends with each webhook (auth type bearer), checked on every callback.
    brevo_webhook_secret: str | None = None
    notify_whatsapp_provider: str = "mock"
    whatsapp_access_token: str | None = None
    whatsapp_phone_number_id: str | None = None
    whatsapp_business_account_id: str | None = None
    whatsapp_app_secret: str | None = None
    whatsapp_verify_token: str | None = None
    whatsapp_api_url: str = "https://graph.facebook.com"
    whatsapp_api_version: str = "v27.0"
    # Expo push for the mobile app (ADR-053): "expo" (needs no secret; an access token
    # is optional and only required if "enhanced push security" is on for the Expo
    # project), "mock" (development and tests) or "disabled".
    notify_push_provider: str = "mock"
    expo_access_token: str | None = None
    expo_push_url: str = "https://exp.host/--/api/v2/push/send"
    # Queue processing (services/notifications/worker.py).
    notify_max_attempts: int = 5
    notify_batch_size: int = 50
    notify_poll_seconds: int = 5
    # Run the worker and scheduled jobs inside the web process (services/background.py).
    run_background_jobs: bool = False
    notify_lease_seconds: int = 120
    notify_http_timeout_seconds: int = 15
    notify_email_rate_per_second: int = 10
    notify_whatsapp_rate_per_second: int = 20
    notify_push_rate_per_second: int = 50
    # EduConnect AI (S-81). The key is backend-only: never sent to a client, never logged.
    # With no key or no model the assistant reports "not set up" and answers 503.
    groq_api_key: str | None = field(default=None, repr=False)
    groq_model: str | None = None
    groq_base_url: str = "https://api.groq.com/openai/v1"
    groq_timeout_seconds: int = 20
    extra: Mapping[str, str] = field(default_factory=dict)

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def database_configured(self) -> bool:
        return bool(self.database_url)

    @property
    def auth_configured(self) -> bool:
        return bool(self.supabase_url and self.supabase_anon_key and self.supabase_service_role_key)

    @property
    def ai_configured(self) -> bool:
        return bool(self.groq_api_key and self.groq_model)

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

        if self.supabase_url:
            parsed = urlparse(self.supabase_url)
            if parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.path:
                errors.append("SUPABASE_URL must look like https://<project-ref>.supabase.co")
        for name, url in (
            ("STAFF_APP_URL", self.staff_app_url),
            ("PORTAL_APP_URL", self.portal_app_url),
        ):
            parsed = urlparse(url)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                errors.append(f"{name} must be an absolute http(s) URL")

        if self.storage_backend not in ("supabase", "local"):
            errors.append("STORAGE_BACKEND must be 'supabase' or 'local'")
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]", self.storage_bucket):
            errors.append("STORAGE_BUCKET must be 3-63 lowercase letters, digits, '.', '_' or '-'")
        if self.storage_backend == "supabase" and not self.auth_configured:
            errors.append(
                "STORAGE_BACKEND=supabase needs SUPABASE_URL, SUPABASE_ANON_KEY and "
                "SUPABASE_SERVICE_ROLE_KEY"
            )

        errors.extend(self._notification_errors())

        if self.is_production:
            if self.storage_backend != "supabase":
                errors.append("STORAGE_BACKEND must be 'supabase' in production")
            if not self.auth_configured:
                errors.append(
                    "SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are "
                    "required in production"
                )
            if self.supabase_url and not self.supabase_url.startswith("https://"):
                errors.append("SUPABASE_URL must use https in production")
            for name, url in (
                ("STAFF_APP_URL", self.staff_app_url),
                ("PORTAL_APP_URL", self.portal_app_url),
            ):
                if not url.startswith("https://"):
                    errors.append(f"{name} must use https in production")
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

    def _notification_errors(self) -> list[str]:
        errors: list[str] = []
        if self.notify_email_provider not in ("brevo", "mock", "disabled"):
            errors.append("NOTIFY_EMAIL_PROVIDER must be 'brevo', 'mock' or 'disabled'")
        if self.notify_whatsapp_provider not in ("meta", "mock", "disabled"):
            errors.append("NOTIFY_WHATSAPP_PROVIDER must be 'meta', 'mock' or 'disabled'")
        if self.notify_push_provider not in ("expo", "mock", "disabled"):
            errors.append("NOTIFY_PUSH_PROVIDER must be 'expo', 'mock' or 'disabled'")
        if self.notify_email_provider == "brevo":
            if not self.brevo_api_key:
                errors.append("NOTIFY_EMAIL_PROVIDER=brevo needs BREVO_API_KEY")
            if not self.brevo_sender_email or not EMAIL_RE.fullmatch(self.brevo_sender_email):
                errors.append("NOTIFY_EMAIL_PROVIDER=brevo needs a valid BREVO_SENDER_EMAIL")
            if self.brevo_reply_to and not EMAIL_RE.fullmatch(self.brevo_reply_to):
                errors.append("BREVO_REPLY_TO must be an email address")
        if self.notify_whatsapp_provider == "meta":
            for name, value in (
                ("WHATSAPP_ACCESS_TOKEN", self.whatsapp_access_token),
                ("WHATSAPP_PHONE_NUMBER_ID", self.whatsapp_phone_number_id),
                ("WHATSAPP_BUSINESS_ACCOUNT_ID", self.whatsapp_business_account_id),
                ("WHATSAPP_APP_SECRET", self.whatsapp_app_secret),
                ("WHATSAPP_VERIFY_TOKEN", self.whatsapp_verify_token),
            ):
                if not value:
                    errors.append(f"NOTIFY_WHATSAPP_PROVIDER=meta needs {name}")
            for name, value in (
                ("WHATSAPP_PHONE_NUMBER_ID", self.whatsapp_phone_number_id),
                ("WHATSAPP_BUSINESS_ACCOUNT_ID", self.whatsapp_business_account_id),
            ):
                if value and not value.isdigit():
                    errors.append(f"{name} must be the numeric id from Meta")
        if not re.fullmatch(r"v\d{1,3}\.\d", self.whatsapp_api_version):
            errors.append("WHATSAPP_API_VERSION must look like v27.0")
        for name, url in (
            ("BREVO_API_URL", self.brevo_api_url),
            ("WHATSAPP_API_URL", self.whatsapp_api_url),
            ("EXPO_PUSH_URL", self.expo_push_url),
        ):
            parsed = urlparse(url)
            if parsed.scheme not in ("http", "https") or not parsed.netloc:
                errors.append(f"{name} must be an absolute http(s) URL")
        parsed_groq = urlparse(self.groq_base_url)
        if parsed_groq.scheme not in ("http", "https") or not parsed_groq.netloc:
            errors.append("GROQ_BASE_URL must be an absolute http(s) URL")
        if self.groq_model is not None and not re.fullmatch(
            r"[A-Za-z0-9._:/-]{1,100}", self.groq_model
        ):
            errors.append("GROQ_MODEL must be a model id such as openai/gpt-oss-120b")
        if not 1 <= self.notify_max_attempts <= 10:
            errors.append("NOTIFY_MAX_ATTEMPTS must be between 1 and 10")
        if self.is_production:
            for name, value in (
                ("NOTIFY_EMAIL_PROVIDER", self.notify_email_provider),
                ("NOTIFY_WHATSAPP_PROVIDER", self.notify_whatsapp_provider),
                ("NOTIFY_PUSH_PROVIDER", self.notify_push_provider),
            ):
                if value == "mock":
                    errors.append(f"{name}=mock is for development and tests only")
            if self.notify_email_provider == "brevo" and not self.brevo_webhook_secret:
                errors.append("BREVO_WEBHOOK_SECRET is required in production")
            for name, url in (
                ("BREVO_API_URL", self.brevo_api_url),
                ("WHATSAPP_API_URL", self.whatsapp_api_url),
                ("EXPO_PUSH_URL", self.expo_push_url),
                ("GROQ_BASE_URL", self.groq_base_url),
            ):
                if not url.startswith("https://"):
                    errors.append(f"{name} must use https in production")
        return errors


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
        "TRUSTED_PROXY_COUNT": "1",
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
        supabase_url=(get("SUPABASE_URL") or "").rstrip("/") or None,
        supabase_anon_key=get("SUPABASE_ANON_KEY"),
        supabase_service_role_key=get("SUPABASE_SERVICE_ROLE_KEY"),
        supabase_jwt_secret=get("SUPABASE_JWT_SECRET"),
        staff_app_url=(get("STAFF_APP_URL") or "http://localhost:5173").rstrip("/"),
        portal_app_url=(get("PORTAL_APP_URL") or "http://localhost:5174").rstrip("/"),
        trusted_proxy_count=_to_int("TRUSTED_PROXY_COUNT", get("TRUSTED_PROXY_COUNT"), 0),
        ratelimit_storage_uri=get("RATELIMIT_STORAGE_URI") or "memory://",
        login_rate_limit=get("LOGIN_RATE_LIMIT") or "10 per minute;50 per hour",
        storage_backend=(
            get("STORAGE_BACKEND") or ("supabase" if app_env == "production" else "local")
        ).lower(),
        storage_bucket=get("STORAGE_BUCKET") or "educonnect-private",
        local_storage_dir=get("LOCAL_STORAGE_DIR") or _default_storage_dir(app_env),
        # Production uses a real provider once its credentials are set, otherwise the
        # channel is disabled; development and tests default to the mock providers.
        notify_email_provider=(
            get("NOTIFY_EMAIL_PROVIDER")
            or (
                ("brevo" if get("BREVO_API_KEY") else "disabled")
                if app_env == "production"
                else "mock"
            )
        ).lower(),
        brevo_api_key=get("BREVO_API_KEY"),
        brevo_api_url=(get("BREVO_API_URL") or "https://api.brevo.com/v3").rstrip("/"),
        brevo_sender_email=get("BREVO_SENDER_EMAIL"),
        brevo_sender_name=get("BREVO_SENDER_NAME") or "EduConnect",
        brevo_reply_to=get("BREVO_REPLY_TO"),
        brevo_webhook_secret=get("BREVO_WEBHOOK_SECRET"),
        notify_whatsapp_provider=(
            get("NOTIFY_WHATSAPP_PROVIDER")
            or (
                ("meta" if get("WHATSAPP_ACCESS_TOKEN") else "disabled")
                if app_env == "production"
                else "mock"
            )
        ).lower(),
        whatsapp_access_token=get("WHATSAPP_ACCESS_TOKEN"),
        whatsapp_phone_number_id=get("WHATSAPP_PHONE_NUMBER_ID"),
        whatsapp_business_account_id=get("WHATSAPP_BUSINESS_ACCOUNT_ID"),
        whatsapp_app_secret=get("WHATSAPP_APP_SECRET"),
        whatsapp_verify_token=get("WHATSAPP_VERIFY_TOKEN"),
        whatsapp_api_url=(get("WHATSAPP_API_URL") or "https://graph.facebook.com").rstrip("/"),
        whatsapp_api_version=get("WHATSAPP_API_VERSION") or "v27.0",
        notify_push_provider=(
            get("NOTIFY_PUSH_PROVIDER") or ("expo" if app_env == "production" else "mock")
        ).lower(),
        expo_access_token=get("EXPO_ACCESS_TOKEN"),
        expo_push_url=get("EXPO_PUSH_URL") or "https://exp.host/--/api/v2/push/send",
        notify_max_attempts=_to_int(
            "NOTIFY_MAX_ATTEMPTS", get("NOTIFY_MAX_ATTEMPTS"), 5, minimum=1
        ),
        notify_batch_size=_to_int("NOTIFY_BATCH_SIZE", get("NOTIFY_BATCH_SIZE"), 50, minimum=1),
        run_background_jobs=_to_bool(get("RUN_BACKGROUND_JOBS"), default=False),
        notify_poll_seconds=_to_int(
            "NOTIFY_POLL_SECONDS", get("NOTIFY_POLL_SECONDS"), 5, minimum=1
        ),
        notify_lease_seconds=_to_int(
            "NOTIFY_LEASE_SECONDS", get("NOTIFY_LEASE_SECONDS"), 120, minimum=30
        ),
        notify_http_timeout_seconds=_to_int(
            "NOTIFY_HTTP_TIMEOUT_SECONDS", get("NOTIFY_HTTP_TIMEOUT_SECONDS"), 15, minimum=1
        ),
        notify_email_rate_per_second=_to_int(
            "NOTIFY_EMAIL_RATE_PER_SECOND", get("NOTIFY_EMAIL_RATE_PER_SECOND"), 10, minimum=1
        ),
        notify_whatsapp_rate_per_second=_to_int(
            "NOTIFY_WHATSAPP_RATE_PER_SECOND", get("NOTIFY_WHATSAPP_RATE_PER_SECOND"), 20, minimum=1
        ),
        notify_push_rate_per_second=_to_int(
            "NOTIFY_PUSH_RATE_PER_SECOND", get("NOTIFY_PUSH_RATE_PER_SECOND"), 50, minimum=1
        ),
        groq_api_key=get("GROQ_API_KEY"),
        groq_model=get("GROQ_MODEL"),
        groq_base_url=(get("GROQ_BASE_URL") or "https://api.groq.com/openai/v1").rstrip("/"),
        groq_timeout_seconds=_to_int(
            "GROQ_TIMEOUT_SECONDS", get("GROQ_TIMEOUT_SECONDS"), 20, minimum=1
        ),
    ).validate()


def _default_storage_dir(app_env: str) -> str:
    """Development keeps files under backend/var/storage (git-ignored); tests use a
    folder in the system temp directory."""
    if app_env == "testing":
        return str(Path(tempfile.gettempdir()) / "educonnect-test-storage")
    return str(BACKEND_DIR / "var" / "storage")
