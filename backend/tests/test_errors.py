from __future__ import annotations

import pytest
from flask import Blueprint, Flask
from flask.testing import FlaskClient

from utils.errors import ForbiddenError, ValidationError


@pytest.fixture
def client_with_test_routes(app: Flask) -> FlaskClient:
    bp = Blueprint("test_errors", __name__, url_prefix="/api/v1/_test")

    @bp.get("/validation")
    def validation():  # type: ignore[no-untyped-def]
        raise ValidationError(details={"email": "Enter a valid email address."})

    @bp.get("/forbidden")
    def forbidden():  # type: ignore[no-untyped-def]
        raise ForbiddenError()

    @bp.get("/crash")
    def crash():  # type: ignore[no-untyped-def]
        raise RuntimeError("secret internal detail: postgresql://user:pw@host/db")

    app.register_blueprint(bp)
    return app.test_client()


def test_unknown_route_returns_json_404(client: FlaskClient) -> None:
    response = client.get("/api/v1/does-not-exist")
    assert response.status_code == 404
    body = response.get_json()
    assert body["success"] is False
    assert body["error"]["code"] == "not_found"
    assert body["request_id"]


def test_wrong_method_returns_405_with_allow_header(client: FlaskClient) -> None:
    response = client.post("/api/v1/health")
    assert response.status_code == 405
    assert response.get_json()["error"]["code"] == "method_not_allowed"
    assert "GET" in response.headers["Allow"]


def test_api_error_uses_envelope(client_with_test_routes: FlaskClient) -> None:
    response = client_with_test_routes.get("/api/v1/_test/validation")
    assert response.status_code == 422
    assert response.get_json()["error"] == {
        "code": "validation_error",
        "message": "Some fields are missing or invalid.",
        "details": {"email": "Enter a valid email address."},
    }


def test_forbidden_error(client_with_test_routes: FlaskClient) -> None:
    response = client_with_test_routes.get("/api/v1/_test/forbidden")
    assert response.status_code == 403
    assert response.get_json()["error"]["code"] == "forbidden"


def test_unexpected_error_is_generic_and_does_not_leak(
    client_with_test_routes: FlaskClient,
) -> None:
    response = client_with_test_routes.get("/api/v1/_test/crash")
    assert response.status_code == 500
    body = response.get_json()
    assert body["error"]["code"] == "internal_error"
    assert b"secret internal detail" not in response.data
    assert b"postgresql" not in response.data
