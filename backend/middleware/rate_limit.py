"""Rate limiting for sensitive endpoints.

``rate_limit`` limits per client IP (sign-in, password reset, refresh, webhooks).
``rate_limit_user`` limits per signed-in account, for actions a user could repeat to
flood the office or the database: family questions and email-change requests,
uploads, and report runs (Phase 11 audit).

Uses the `limits` library with a moving window. Storage defaults to in-process
memory; set RATELIMIT_STORAGE_URI=redis://... when running several API instances so
the limits are shared.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from functools import wraps
from typing import Any, TypeVar

from flask import current_app, g, request
from limits import parse_many
from limits.storage import storage_from_string
from limits.strategies import MovingWindowRateLimiter

from config import Settings
from utils.errors import RateLimitedError

F = TypeVar("F", bound=Callable[..., Any])


class RateLimiter:
    def __init__(self, storage_uri: str) -> None:
        self._limiter = MovingWindowRateLimiter(storage_from_string(storage_uri))

    def hit(self, limit: str, *identifiers: str) -> int | None:
        """Count one hit. Returns seconds to wait if any limit is exceeded, else None."""
        for item in parse_many(limit):
            if not self._limiter.hit(item, *identifiers):
                stats = self._limiter.get_window_stats(item, *identifiers)
                return max(1, int(stats.reset_time - time.time()))
        return None

    def check(self, limit: str, *identifiers: str) -> None:
        retry_after = self.hit(limit, *identifiers)
        if retry_after is not None:
            raise RateLimitedError(retry_after)


def get_rate_limiter() -> RateLimiter:
    return current_app.extensions["rate_limiter"]


def client_ip() -> str:
    return request.remote_addr or "unknown"


def rate_limit(limit: str | Callable[[Settings], str], scope: str) -> Callable[[F], F]:
    """Limit a view per client IP. `limit` is a limits string or a Settings getter."""

    def decorator(view: F) -> F:
        @wraps(view)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            value = limit(current_app.extensions["settings"]) if callable(limit) else limit
            get_rate_limiter().check(value, scope, client_ip())
            return view(*args, **kwargs)

        return wrapper  # type: ignore[return-value]

    return decorator


def rate_limit_user(limit: str, scope: str) -> Callable[[F], F]:
    """Limit a view per signed-in account. Place it below ``require_auth``."""

    def decorator(view: F) -> F:
        @wraps(view)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            user = getattr(g, "current_user", None)
            who = user.profile_id if user is not None else f"ip:{client_ip()}"
            get_rate_limiter().check(limit, scope, str(who))
            return view(*args, **kwargs)

        return wrapper  # type: ignore[return-value]

    return decorator
