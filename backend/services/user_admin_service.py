"""User administration: listing accounts and activating/deactivating them.

Rules (enforced here, whatever the UI shows):
* COLLEGE_ADMIN manages users of their own institution only; other institutions'
  users answer 404.
* Only SUPER_ADMIN may change the status of an admin account (users.manage_admins).
* Nobody can deactivate or reactivate their own account.
* Deactivation revokes every session of the account in the same transaction and
  bans the user at the identity provider, so no new tokens can be obtained. A
  teacher's record is marked inactive with the login (and active again with it).
"""

from __future__ import annotations

import logging
from typing import Any

from flask import current_app
from psycopg import sql
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import accounts_service, audit_service
from services.permissions import ADMIN_ROLES, Permission, Role
from utils.errors import ConflictError, ForbiddenError, NotFoundError

logger = logging.getLogger(__name__)

_USER_COLUMNS = sql.SQL(
    """
    p.id::text as id, p.email, p.full_name, p.phone, p.role, p.status,
    p.disabled_at, p.disabled_reason, p.last_login_at, p.created_at,
    p.institution_id::text as institution_id, i.name as institution_name
"""
)


def _serialise(row: dict[str, Any]) -> dict[str, Any]:
    for key in ("disabled_at", "last_login_at", "created_at"):
        if row.get(key) is not None:
            row[key] = row[key].isoformat()
    row.pop("total", None)
    return row


def list_users(
    user: CurrentUser,
    *,
    role: str | None,
    status: str | None,
    query: str | None,
    institution_id: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], int]:
    scope_institution = institution_id if user.is_super_admin else user.institution_id
    database = current_app.extensions["database"]
    with database.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            sql.SQL(
                """
            select {columns}, count(*) over () as total
            from public.profiles p
            left join public.institutions i on i.id = p.institution_id
            where p.deleted_at is null
              -- Applicants are in the sign-up queue, not the user list (ADR-055).
              and p.status not in ('pending', 'rejected')
              and (%(institution)s::uuid is null or p.institution_id = %(institution)s::uuid)
              and (%(role)s::text is null or p.role = %(role)s)
              and (%(status)s::text is null or p.status = %(status)s)
              and (%(q)s::text is null or p.full_name ilike %(q)s or p.email ilike %(q)s)
            order by lower(p.full_name), p.id
            limit %(limit)s offset %(offset)s
            """
            ).format(columns=_USER_COLUMNS),
            {
                "institution": scope_institution,
                "role": role,
                "status": status,
                "q": f"%{query}%" if query else None,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    total = int(rows[0]["total"]) if rows else 0
    return [_serialise(r) for r in rows], total


def set_active(
    actor: CurrentUser, target_id: str, *, active: bool, reason: str | None
) -> dict[str, Any]:
    database = current_app.extensions["database"]
    denied = False
    with database.connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, role, status, last_login_at,
                   institution_id::text as institution_id
            from public.profiles
            where id = %s and deleted_at is null
            for update
            """,
            (target_id,),
        )
        target = cur.fetchone()
        in_scope = target is not None and (
            actor.is_super_admin or target["institution_id"] == actor.institution_id
        )
        if not in_scope or target is None:
            raise NotFoundError("User not found.")
        if target["id"] == actor.profile_id:
            raise ConflictError(
                "You cannot change the status of your own account.", code="cannot_change_self"
            )
        if Role(target["role"]) in ADMIN_ROLES and not actor.has(Permission.USERS_MANAGE_ADMINS):
            audit_service.record(
                conn,
                "user.deactivated" if not active else "user.activated",
                actor_profile_id=actor.profile_id,
                actor_role=actor.role.value,
                institution_id=target["institution_id"],
                entity_type="profile",
                entity_id=target["id"],
                outcome="denied",
                metadata={"reason": "admin_target_requires_super_admin"},
            )
            denied = True
        elif active and target["status"] == "disabled":
            accounts_service.enable_profile(conn, target["id"])
            audit_service.record(
                conn,
                "user.activated",
                actor_profile_id=actor.profile_id,
                actor_role=actor.role.value,
                institution_id=target["institution_id"],
                entity_type="profile",
                entity_id=target["id"],
            )
        elif not active and target["status"] != "disabled":
            accounts_service.disable_profile(conn, target["id"], reason)
            audit_service.record(
                conn,
                "user.deactivated",
                actor_profile_id=actor.profile_id,
                actor_role=actor.role.value,
                institution_id=target["institution_id"],
                entity_type="profile",
                entity_id=target["id"],
                metadata={"reason": reason} if reason else None,
            )

        cur.execute(
            sql.SQL(
                """
            select {columns}
            from public.profiles p left join public.institutions i on i.id = p.institution_id
            where p.id = %s
            """
            ).format(columns=_USER_COLUMNS),
            (target["id"],),
        )
        updated = cur.fetchone()

    if denied:
        raise ForbiddenError("Only a super administrator can change an administrator's status.")

    # The database status is authoritative: login and every request check it.
    accounts_service.set_provider_ban(target_id, banned=not active)
    assert updated is not None
    return _serialise(updated)
