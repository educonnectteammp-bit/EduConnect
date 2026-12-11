"""Health endpoints.

GET /api/v1/health        liveness  - used by Render's health check; no DB access.
GET /api/v1/health/ready  readiness - database reachable and all migrations applied.
"""

from __future__ import annotations

from flask import Blueprint, current_app

from middleware.auth import public
from services import health_service
from utils.responses import error_response, success_response

bp = Blueprint("health", __name__, url_prefix="/health")


@bp.get("")
@public
def live():  # type: ignore[no-untyped-def]
    return success_response(health_service.liveness(current_app.extensions["settings"]))


@bp.get("/ready")
@public
def ready():  # type: ignore[no-untyped-def]
    report = health_service.readiness(current_app.extensions["database"])
    if report.ready:
        return success_response(report.to_dict())
    return error_response(
        "not_ready",
        "One or more dependencies are not ready.",
        status=503,
        details=report.to_dict(),
    )
