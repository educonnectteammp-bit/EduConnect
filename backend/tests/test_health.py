from __future__ import annotations

from unittest.mock import patch

from flask.testing import FlaskClient

from database import DatabaseUnavailableError
from tests.conftest import make_settings


def test_liveness_returns_success_envelope(client: FlaskClient) -> None:
    response = client.get("/api/v1/health")

    assert response.status_code == 200
    body = response.get_json()
    assert body["success"] is True
    assert body["data"]["status"] == "ok"
    assert body["data"]["service"] == "educonnect-api"
    assert body["data"]["api_version"] == "v1"
    assert body["data"]["environment"] == "testing"
    assert body["request_id"] == response.headers["X-Request-ID"]


def test_health_is_only_served_under_api_v1(client: FlaskClient) -> None:
    assert client.get("/health").status_code == 404
    assert client.get("/api/health").status_code == 404


def test_readiness_reports_not_configured_without_database(client: FlaskClient) -> None:
    response = client.get("/api/v1/health/ready")

    assert response.status_code == 503
    body = response.get_json()
    assert body["success"] is False
    assert body["error"]["code"] == "not_ready"
    assert body["error"]["details"]["checks"]["database"]["status"] == "not_configured"


def test_readiness_reports_unavailable_database() -> None:
    from app import create_app

    app = create_app(make_settings(DATABASE_URL="postgresql://u:p@127.0.0.1:1/x"))
    with patch.object(
        app.extensions["database"], "ping", side_effect=DatabaseUnavailableError("down")
    ):
        response = app.test_client().get("/api/v1/health/ready")

    assert response.status_code == 503
    checks = response.get_json()["error"]["details"]["checks"]
    assert checks["database"] == {"status": "unavailable"}
    # The connection string (with its password) must never be echoed back.
    assert b"postgresql://" not in response.data


def test_incoming_request_id_is_reused_when_well_formed(client: FlaskClient) -> None:
    response = client.get("/api/v1/health", headers={"X-Request-ID": "abc12345-frontend"})
    assert response.headers["X-Request-ID"] == "abc12345-frontend"


def test_malformed_request_id_is_replaced(client: FlaskClient) -> None:
    response = client.get("/api/v1/health", headers={"X-Request-ID": "<script>"})
    assert response.headers["X-Request-ID"] != "<script>"
    assert len(response.headers["X-Request-ID"]) == 32


def test_security_headers_present(client: FlaskClient) -> None:
    response = client.get("/api/v1/health")
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["Cache-Control"] == "no-store"
    assert "Strict-Transport-Security" not in response.headers  # production only
