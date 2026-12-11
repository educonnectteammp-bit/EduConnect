"""CORS limited to the API routes and to an explicit list of frontend origins.

- No wildcard origins (rejected by Settings.validate).
- No cookies/credentials: the API authenticates with Bearer tokens.
- Only the headers the frontends need.
"""

from __future__ import annotations

from flask import Flask
from flask_cors import CORS

from config import Settings
from middleware.request_context import REQUEST_ID_HEADER

# Super administrators choose which institution an admin request acts on.
INSTITUTION_HEADER = "X-Institution-ID"


def init_cors(app: Flask, settings: Settings) -> None:
    CORS(
        app,
        resources={
            rf"{settings.api_prefix}/*": {
                "origins": list(settings.cors_origins),
                "methods": ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                "allow_headers": [
                    "Authorization",
                    "Content-Type",
                    REQUEST_ID_HEADER,
                    INSTITUTION_HEADER,
                ],
                "expose_headers": [REQUEST_ID_HEADER, "Content-Disposition"],
                "supports_credentials": False,
                "max_age": 600,
            }
        },
        # Only answer CORS when the browser actually sent an Origin header.
        always_send=False,
    )
