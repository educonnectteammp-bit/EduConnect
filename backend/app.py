"""EduConnect API entry point.

Development:  python app.py               (Flask dev server, reads backend/.env)
Production:   gunicorn "app:create_app()" (Render; see deployment/render.yaml)
"""

from __future__ import annotations

import atexit
import logging

from flask import Flask

from config import Settings, load_settings
from database import Database
from middleware import init_cors, init_request_context, init_security_headers
from routes import register_blueprints
from utils.errors import register_error_handlers
from utils.logging import configure_logging

logger = logging.getLogger("educonnect")


def create_app(settings: Settings | None = None) -> Flask:
    settings = settings or load_settings()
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

    database = Database(settings)
    app.extensions["settings"] = settings
    app.extensions["database"] = database
    atexit.register(database.close)

    init_request_context(app)
    init_cors(app, settings)
    init_security_headers(app, settings)
    register_error_handlers(app)
    register_blueprints(app, settings)

    logger.info(
        "app_started",
        extra={
            "environment": settings.app_env,
            "api_prefix": settings.api_prefix,
            "database_configured": settings.database_configured,
            "cors_origins": list(settings.cors_origins),
        },
    )
    return app


if __name__ == "__main__":
    _settings = load_settings()
    create_app(_settings).run(host=_settings.host, port=_settings.port, debug=_settings.debug)
