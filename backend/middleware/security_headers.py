"""Security headers for a JSON-only API."""

from __future__ import annotations

from flask import Flask, Response

from config import Settings


def init_security_headers(app: Flask, settings: Settings) -> None:
    @app.after_request
    def _set_headers(response: Response) -> Response:
        headers = response.headers
        headers.setdefault("X-Content-Type-Options", "nosniff")
        headers.setdefault("X-Frame-Options", "DENY")
        headers.setdefault("Referrer-Policy", "no-referrer")
        headers.setdefault("Cross-Origin-Resource-Policy", "same-site")
        headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
        # API responses may contain personal data: never cache them.
        headers.setdefault("Cache-Control", "no-store")
        if settings.is_production:
            headers.setdefault("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
        return response
