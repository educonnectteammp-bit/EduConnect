"""API exceptions and the Flask error handlers that turn them into the error envelope.

Raise ApiError subclasses from routes and services; never build error JSON by hand.
Unexpected exceptions return a generic 500 and are logged with the request id;
internal details never reach the client.
"""

from __future__ import annotations

import logging
from typing import Any

from flask import Flask
from werkzeug.exceptions import HTTPException

from utils.responses import error_response

logger = logging.getLogger(__name__)


class ApiError(Exception):
    status_code = 400
    code = "bad_request"
    message = "The request could not be processed."

    def __init__(
        self,
        message: str | None = None,
        *,
        code: str | None = None,
        details: Any = None,
        status_code: int | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message or self.message)
        self.message = message or self.message
        self.code = code or self.code
        self.details = details
        self.headers = headers or {}
        if status_code is not None:
            self.status_code = status_code


class ValidationError(ApiError):
    status_code = 422
    code = "validation_error"
    message = "Some fields are missing or invalid."


class UnauthorizedError(ApiError):
    status_code = 401
    code = "unauthorized"
    message = "Sign in to continue."


class ForbiddenError(ApiError):
    status_code = 403
    code = "forbidden"
    message = "You do not have permission to do this."


class NotFoundError(ApiError):
    status_code = 404
    code = "not_found"
    message = "The requested resource was not found."


class ConflictError(ApiError):
    status_code = 409
    code = "conflict"
    message = "The request conflicts with the current state."


class RateLimitedError(ApiError):
    status_code = 429
    code = "rate_limited"
    message = "Too many attempts. Please wait a moment and try again."

    def __init__(self, retry_after: int) -> None:
        super().__init__(
            headers={"Retry-After": str(retry_after)}, details={"retry_after": retry_after}
        )


class ServiceUnavailableError(ApiError):
    status_code = 503
    code = "service_unavailable"
    message = "The service is temporarily unavailable. Please try again shortly."


_HTTP_CODES = {
    400: "bad_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    413: "payload_too_large",
    415: "unsupported_media_type",
    422: "validation_error",
    429: "rate_limited",
}


def register_error_handlers(app: Flask) -> None:
    @app.errorhandler(ApiError)
    def handle_api_error(exc: ApiError):  # type: ignore[no-untyped-def]
        if exc.status_code >= 500:
            logger.error("api_error", extra={"code": exc.code, "status": exc.status_code})
        return error_response(
            exc.code, exc.message, status=exc.status_code, details=exc.details, headers=exc.headers
        )

    @app.errorhandler(HTTPException)
    def handle_http_exception(exc: HTTPException):  # type: ignore[no-untyped-def]
        status = exc.code or 500
        code = _HTTP_CODES.get(status, "http_error")
        headers = {}
        if status == 405 and exc.valid_methods:  # type: ignore[attr-defined]
            headers["Allow"] = ", ".join(exc.valid_methods)  # type: ignore[attr-defined]
        return error_response(code, exc.description or exc.name, status=status, headers=headers)

    @app.errorhandler(Exception)
    def handle_unexpected(exc: Exception):  # type: ignore[no-untyped-def]
        logger.exception("unhandled_exception", extra={"error_type": type(exc).__name__})
        return error_response(
            "internal_error",
            "Something went wrong on our side. Please try again.",
            status=500,
        )
