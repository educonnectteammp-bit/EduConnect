"""HTTP routes. Every feature blueprint is mounted under the versioned API prefix."""

from __future__ import annotations

from flask import Blueprint, Flask

from config import Settings
from routes import health


def register_blueprints(app: Flask, settings: Settings) -> None:
    api_v1 = Blueprint("api_v1", __name__, url_prefix=settings.api_prefix)
    api_v1.register_blueprint(health.bp)
    # Future modules register here, e.g. api_v1.register_blueprint(students.bp)
    app.register_blueprint(api_v1)
