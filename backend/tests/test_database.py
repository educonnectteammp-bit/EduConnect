from __future__ import annotations

import pytest

from app import create_app
from database import Database, DatabaseNotConfiguredError, DatabaseUnavailableError
from database.connection import connection_kwargs
from tests.conftest import make_settings


def test_connection_kwargs_disable_prepared_statements_for_pooler() -> None:
    kwargs = connection_kwargs(make_settings(DB_SSLMODE="require"))
    assert kwargs["prepare_threshold"] is None
    assert kwargs["sslmode"] == "require"
    assert kwargs["application_name"] == "educonnect-api"


def test_unconfigured_database_raises_clear_error() -> None:
    db = Database(make_settings())
    with pytest.raises(DatabaseNotConfiguredError):
        db.ping()


def test_unreachable_database_raises_unavailable() -> None:
    db = Database(
        make_settings(DATABASE_URL="postgresql://u:p@127.0.0.1:1/x", DB_CONNECT_TIMEOUT_SECONDS="1")
    )
    try:
        with pytest.raises(DatabaseUnavailableError):
            db.ping()
    finally:
        db.close()


@pytest.mark.database
def test_ping_and_readiness_against_real_postgres(database_url: str) -> None:
    from database.migrate import upgrade

    settings = make_settings(DATABASE_URL=database_url)
    upgrade(settings, out=lambda _msg: None)
    app = create_app(settings)
    try:
        info = app.extensions["database"].ping()
        assert info["server_version"]
        response = app.test_client().get("/api/v1/health/ready")
        assert response.status_code == 200, response.get_json()
        data = response.get_json()["data"]
        assert data["status"] == "ready"
        assert data["checks"]["database"]["status"] == "ok"
        assert data["checks"]["migrations"]["pending"] == []
    finally:
        app.extensions["database"].close()
