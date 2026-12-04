from __future__ import annotations

import os
from collections.abc import Iterator

import pytest
from flask import Flask
from flask.testing import FlaskClient

from app import create_app
from config import Settings, load_settings

ALLOWED_ORIGIN = "http://localhost:5173"


def make_settings(**overrides: str) -> Settings:
    env = {"APP_ENV": "testing", "CORS_ORIGINS": ALLOWED_ORIGIN, "LOG_LEVEL": "WARNING"}
    env.update(overrides)
    return load_settings(env)


@pytest.fixture
def settings() -> Settings:
    return make_settings()


@pytest.fixture
def app(settings: Settings) -> Iterator[Flask]:
    application = create_app(settings)
    yield application
    application.extensions["database"].close()


@pytest.fixture
def client(app: Flask) -> FlaskClient:
    return app.test_client()


@pytest.fixture
def database_url() -> str:
    """A throwaway PostgreSQL database for integration tests. Never point at production."""
    url = os.environ.get("EDUCONNECT_TEST_DATABASE_URL")
    if not url:
        pytest.skip("EDUCONNECT_TEST_DATABASE_URL is not set")
    return url
