"""Audit trail.

Write an audit row in the same transaction as the change it describes, so a change
is never recorded without happening or the reverse. Denied attempts (failed logins,
permission refusals) are recorded too. Never put passwords, tokens or file contents
in metadata.
"""

from __future__ import annotations

import logging
from typing import Any

import psycopg
from flask import g, has_request_context, request
from psycopg.types.json import Jsonb

logger = logging.getLogger(__name__)

SENSITIVE_KEYS = frozenset(
    {"password", "new_password", "current_password", "access_token", "refresh_token", "token_hash"}
)


def _request_info() -> dict[str, Any]:
    if not has_request_context():
        return {"request_id": None, "ip": None, "user_agent": None}
    agent = request.user_agent.string or None
    return {
        "request_id": getattr(g, "request_id", None),
        "ip": request.remote_addr,
        "user_agent": agent[:512] if agent else None,
    }


def record(
    conn: psycopg.Connection,
    action: str,
    *,
    actor_profile_id: str | None = None,
    actor_role: str | None = None,
    institution_id: str | None = None,
    entity_type: str | None = None,
    entity_id: str | None = None,
    outcome: str = "success",
    metadata: dict[str, Any] | None = None,
) -> None:
    clean = {k: v for k, v in (metadata or {}).items() if k not in SENSITIVE_KEYS}
    info = _request_info()
    conn.execute(
        """
        insert into public.audit_logs
            (institution_id, actor_profile_id, actor_role, action, entity_type, entity_id,
             outcome, request_id, ip_address, user_agent, metadata)
        values (%s, %s, %s, %s, %s, %s, %s, %s, %s::inet, %s, %s)
        """,
        (
            institution_id,
            actor_profile_id,
            actor_role,
            action,
            entity_type,
            entity_id,
            outcome,
            info["request_id"],
            info["ip"],
            info["user_agent"],
            Jsonb(clean),
        ),
    )
