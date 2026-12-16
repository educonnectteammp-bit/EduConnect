"""EduConnect API entry point.

Development:  python app.py               (Flask dev server, reads backend/.env)
Production:   gunicorn "app:create_app()" (Render; see deployment/render.yaml)
"""

from __future__ import annotations

import atexit
import logging

from flask import Flask
from werkzeug.middleware.proxy_fix import ProxyFix

from config import Settings, load_settings
from database import Database
from middleware import init_cors, init_request_context, init_security_headers
from middleware.rate_limit import RateLimiter
from routes import register_blueprints
from services.ai.groq_client import ChatClient
from services.ai.groq_client import build_client as build_ai_client
from services.auth.provider import AuthProvider
from services.auth.supabase import SupabaseAuthProvider
from services.auth.tokens import TokenVerifier
from services.background import start_background_jobs
from services.email_codes import Mailer, provider_mailer
from services.notifications.providers import build_providers
from services.storage import StorageBackend, build_storage
from utils.errors import register_error_handlers
from utils.logging import configure_logging

logger = logging.getLogger("educonnect")


def build_auth(settings: Settings) -> tuple[AuthProvider | None, TokenVerifier | None]:
    """Supabase Auth client + token verifier, or (None, None) when not configured
    (auth endpoints then answer 503 auth_not_configured; production refuses to start)."""
    if not settings.auth_configured or not settings.supabase_url:
        return None, None
    provider = SupabaseAuthProvider(
        url=settings.supabase_url,
        anon_key=settings.supabase_anon_key or "",
        service_role_key=settings.supabase_service_role_key or "",
    )
    verifier = TokenVerifier(
        issuer=f"{settings.supabase_url}/auth/v1",
        hs256_secret=settings.supabase_jwt_secret,
        jwks_url=f"{settings.supabase_url}/auth/v1/.well-known/jwks.json",
    )
    return provider, verifier


def create_app(
    settings: Settings | None = None,
    *,
    auth_provider: AuthProvider | None = None,
    token_verifier: TokenVerifier | None = None,
    storage: StorageBackend | None = None,
    account_mailer: Mailer | None = None,
    ai_client: ChatClient | None = None,
) -> Flask:
    """Build the app. Tests inject a fake auth provider and its token verifier, and may
    inject a file storage backend."""
    settings = settings or load_settings()
    if (auth_provider is None) != (token_verifier is None):
        raise ValueError("auth_provider and token_verifier must be injected together")
    if auth_provider is not None and settings.is_production:
        raise RuntimeError("Injected auth providers are not allowed in production")
    configure_logging(settings.log_level, settings.log_format)

    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=settings.secret_key,
        DEBUG=settings.debug,
        TESTING=settings.testing,
        MAX_CONTENT_LENGTH=settings.max_content_length,
        JSON_SORT_KEYS=False,
    )
    app.json.sort_keys = False  # type: ignore[attr-defined]
    app.url_map.strict_slashes = False
    if settings.trusted_proxy_count:
        app.wsgi_app = ProxyFix(  # type: ignore[method-assign]
            app.wsgi_app, x_for=settings.trusted_proxy_count, x_proto=settings.trusted_proxy_count
        )

    database = Database(settings)
    app.extensions["settings"] = settings
    app.extensions["database"] = database
    if auth_provider is None:
        auth_provider, token_verifier = build_auth(settings)
    app.extensions["auth_provider"] = auth_provider
    app.extensions["token_verifier"] = token_verifier
    app.extensions["rate_limiter"] = RateLimiter(settings.ratelimit_storage_uri)
    app.extensions["storage"] = storage or build_storage(settings)
    # Sign-up codes and account notices go out at once (not through the notification queue).
    app.extensions["account_mailer"] = account_mailer or provider_mailer(
        build_providers(settings).email
    )
    # EduConnect AI (S-81): None until GROQ_API_KEY and GROQ_MODEL are set. Tests inject one.
    app.extensions["ai_client"] = ai_client or build_ai_client(settings)
    atexit.register(database.close)

    init_request_context(app)
    init_cors(app, settings)
    init_security_headers(app, settings)
    register_error_handlers(app)
    register_blueprints(app, settings)
    # Free hosting without workers/cron: jobs run in a thread here (ADR-054).
    app.extensions["background"] = (
        None if settings.testing else start_background_jobs(settings, app.app_context)
    )

    logger.info(
        "app_started",
        extra={
            "environment": settings.app_env,
            "api_prefix": settings.api_prefix,
            "database_configured": settings.database_configured,
            "auth_configured": app.extensions["auth_provider"] is not None,
            "cors_origins": list(settings.cors_origins),
            "storage_backend": settings.storage_backend,
        },
    )
    return app


if __name__ == "__main__":
    _settings = load_settings()
    create_app(_settings).run(host=_settings.host, port=_settings.port, debug=_settings.debug)
