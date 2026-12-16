"""Authentication and authorization middleware.

Every API view must declare its access rule with exactly one of:

    @public                         no authentication (health, login, password reset)
    @require_auth()                 any signed-in, active user
    @require_auth(Permission.X...)  signed-in and holding every listed permission
    @require_auth(roles={Role.T})   signed-in with one of the listed roles
    @require_auth(pending_ok=True)  also open to an account waiting for approval

An account waiting for the college's approval (profiles.status 'pending', design v3)
can log in but reaches only the views marked pending_ok: its own profile, settings,
email verification, notifications and, for a parent, child link requests.

A view with no declaration is refused (deny by default), so a forgotten decorator
can never expose an endpoint.

For each authenticated request the API independently:
  1. verifies the bearer token (signature, issuer, audience, expiry);
  2. loads the profile from the database: role, institution and status come from
     the database, never from the token or the client;
  3. checks the token's session was opened through the API and is not revoked;
  4. checks the account and institution are active;
  5. checks permissions; record-level scope is enforced by services/scope.py.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterable
from functools import wraps
from typing import Any, NoReturn, TypeVar

from flask import Flask, current_app, g, request
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services.auth.tokens import TokenError, TokenVerifier, TokenVerifierUnavailableError
from services.permissions import Permission, Role, permissions_for
from utils.errors import ForbiddenError, ServiceUnavailableError, UnauthorizedError

logger = logging.getLogger(__name__)

F = TypeVar("F", bound=Callable[..., Any])
ACCESS_ATTR = "_educonnect_access"
ROLES_ATTR = "_educonnect_roles"
PERMISSIONS_ATTR = "_educonnect_permissions"
PENDING_ATTR = "_educonnect_pending_ok"
LAST_SEEN_REFRESH_SECONDS = 300

SESSION_EXPIRED = "Your session has expired. Please sign in again."
PENDING_MESSAGE = (
    "Your account is waiting for the college to approve it. You can use this once it is approved."
)

_LOAD_CALLER_SQL = """
select p.id::text as profile_id, p.role, p.institution_id::text as institution_id,
       p.email, p.full_name, p.status, p.deleted_at,
       s.id is not null as has_session, s.revoked_at,
       extract(epoch from (now() - s.last_seen_at)) as idle_seconds,
       i.status as institution_status, i.deleted_at as institution_deleted_at,
       (select t.id::text from public.teachers t
         where t.profile_id = p.id and t.deleted_at is null) as teacher_id,
       (select st.id::text from public.students st
         where st.profile_id = p.id and st.deleted_at is null) as student_id,
       (select pa.id::text from public.parents pa
         where pa.profile_id = p.id and pa.deleted_at is null) as parent_id,
       array(select pp.permission from public.profile_permissions pp
              where pp.profile_id = p.id) as grants
from public.profiles p
left join public.user_sessions s on s.id = %(session_id)s and s.profile_id = p.id
left join public.institutions i on i.id = p.institution_id
where p.id = %(user_id)s
"""


def public[V: Callable[..., Any]](view: V) -> V:
    setattr(view, ACCESS_ATTR, "public")
    return view


def _bearer_token() -> str:
    header = request.headers.get("Authorization", "")
    scheme, _, token = header.partition(" ")
    token = token.strip()
    if scheme.lower() != "bearer" or not token:
        raise UnauthorizedError()
    return token


def _verifier() -> TokenVerifier:
    verifier = current_app.extensions.get("token_verifier")
    if verifier is None:
        raise ServiceUnavailableError(
            "Sign-in is not configured on this server.", code="auth_not_configured"
        )
    return verifier


def authenticate() -> CurrentUser:
    token = _bearer_token()
    try:
        claims = _verifier().verify(token)
    except TokenVerifierUnavailableError as exc:
        raise ServiceUnavailableError() from exc
    except TokenError as exc:
        raise UnauthorizedError(SESSION_EXPIRED, code="invalid_token") from exc

    database = current_app.extensions["database"]
    with database.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                _LOAD_CALLER_SQL,
                {"user_id": claims.user_id, "session_id": claims.session_id},
            )
            row = cur.fetchone()

        if row is None:
            raise UnauthorizedError(SESSION_EXPIRED, code="invalid_token")
        if not row["has_session"] or row["revoked_at"] is not None:
            raise UnauthorizedError(SESSION_EXPIRED, code="session_revoked")
        if row["status"] not in ("active", "pending") or row["deleted_at"] is not None:
            raise UnauthorizedError(
                "This account has been deactivated. Contact the college office.",
                code="account_disabled",
            )
        if row["role"] != Role.SUPER_ADMIN and (
            row["institution_status"] != "active" or row["institution_deleted_at"] is not None
        ):
            raise UnauthorizedError(
                "Your institution's EduConnect access is currently inactive.",
                code="institution_inactive",
            )
        if row["idle_seconds"] is None or row["idle_seconds"] > LAST_SEEN_REFRESH_SECONDS:
            conn.execute(
                "update public.user_sessions set last_seen_at = now() where id = %s",
                (claims.session_id,),
            )

    role = Role(row["role"])
    return CurrentUser(
        profile_id=row["profile_id"],
        session_id=claims.session_id,
        role=role,
        institution_id=row["institution_id"],
        email=row["email"],
        full_name=row["full_name"],
        permissions=permissions_for(role, row["grants"] or ()),
        access_token=token,
        teacher_id=row["teacher_id"],
        student_id=row["student_id"],
        parent_id=row["parent_id"],
        pending=row["status"] == "pending",
    )


def _deny(user: CurrentUser, reason: str, detail: dict[str, Any]) -> NoReturn:
    """Record the refusal (role-escalation attempts show up in the audit log)."""
    try:
        with current_app.extensions["database"].connection() as conn:
            audit_service.record(
                conn,
                "authz.denied",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=user.institution_id,
                outcome="denied",
                metadata={
                    "reason": reason,
                    "method": request.method,
                    "path": request.path,
                    **detail,
                },
            )
    except Exception:  # never let audit failure turn a 403 into a 500
        logger.exception("audit_write_failed")
    raise ForbiddenError()


def require_auth(
    *permissions: Permission, roles: Iterable[Role] | None = None, pending_ok: bool = False
) -> Callable[[F], F]:
    allowed_roles = frozenset(roles) if roles else None

    def decorator(view: F) -> F:
        @wraps(view)
        def wrapper(*args: Any, **kwargs: Any) -> Any:
            user = authenticate()
            g.current_user = user
            if user.pending and not pending_ok:
                raise ForbiddenError(PENDING_MESSAGE, code="account_pending")
            if allowed_roles is not None and user.role not in allowed_roles:
                _deny(user, "role", {"required_roles": sorted(r.value for r in allowed_roles)})
            missing = [p.value for p in permissions if p not in user.permissions]
            if missing:
                _deny(user, "permission", {"missing": missing})
            return view(*args, **kwargs)

        setattr(wrapper, ACCESS_ATTR, "authenticated")
        # What the route requires, for the access-control sweep in the tests.
        setattr(wrapper, ROLES_ATTR, allowed_roles)
        setattr(wrapper, PERMISSIONS_ATTR, frozenset(permissions))
        setattr(wrapper, PENDING_ATTR, pending_ok)
        return wrapper  # type: ignore[return-value]

    return decorator


def current_user() -> CurrentUser:
    user = getattr(g, "current_user", None)
    if user is None:  # pragma: no cover - programming error
        raise UnauthorizedError()
    return user


def enforce_declared_access(app: Flask, blueprint_name: str) -> None:
    """Refuse any API view that did not declare @public or @require_auth."""

    @app.before_request
    def _check_declared() -> None:
        if request.blueprint is None or not request.blueprint.startswith(blueprint_name):
            return
        if request.method == "OPTIONS" or request.endpoint is None:
            return
        view = app.view_functions.get(request.endpoint)
        if view is not None and getattr(view, ACCESS_ATTR, None) is None:
            logger.error("undeclared_access", extra={"endpoint": request.endpoint})
            raise ForbiddenError()
