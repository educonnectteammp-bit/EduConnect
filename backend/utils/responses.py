"""One response envelope for the whole API.

Success: {"success": true,  "data": ..., "meta": {...}?, "request_id": "..."}
Error:   {"success": false, "error": {"code", "message", "details"?}, "request_id": "..."}
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from flask import Response, g, has_request_context, jsonify


def _request_id() -> str | None:
    return getattr(g, "request_id", None) if has_request_context() else None


def success_response(
    data: Any = None,
    *,
    status: int = 200,
    meta: Mapping[str, Any] | None = None,
    headers: Mapping[str, str] | None = None,
) -> tuple[Response, int]:
    body: dict[str, Any] = {"success": True, "data": data, "request_id": _request_id()}
    if meta:
        body["meta"] = dict(meta)
    response = jsonify(body)
    if headers:
        response.headers.update(headers)
    return response, status


def error_response(
    code: str,
    message: str,
    *,
    status: int,
    details: Any = None,
    headers: Mapping[str, str] | None = None,
) -> tuple[Response, int]:
    error: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        error["details"] = details
    response = jsonify({"success": False, "error": error, "request_id": _request_id()})
    if headers:
        response.headers.update(headers)
    return response, status
