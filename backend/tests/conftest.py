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


# --------------------------------------------------------------- database-backed tests
# Imported lazily so the unit tests run without psycopg connecting anywhere.


@pytest.fixture(scope="session")
def pg_server_url() -> str:
    url = os.environ.get("EDUCONNECT_TEST_DATABASE_URL")
    if not url:
        pytest.skip("EDUCONNECT_TEST_DATABASE_URL is not set")
    return url


@pytest.fixture(scope="session")
def _seeded_database(pg_server_url: str):  # type: ignore[no-untyped-def]
    from tests.support.db import build_seeded_database, drop_database

    database = build_seeded_database(pg_server_url)
    yield database
    drop_database(pg_server_url, database.name)


@pytest.fixture
def seeded_db(_seeded_database):  # type: ignore[no-untyped-def]
    """The migrated test database, restored to the seeded state before each test."""
    _seeded_database.reset()
    return _seeded_database


@pytest.fixture
def api(seeded_db):  # type: ignore[no-untyped-def]
    """The API wired to a seeded database and a fake identity provider."""
    from tests.support.api import ApiHarness

    harness = ApiHarness.create(seeded_db)
    yield harness
    harness.close()
