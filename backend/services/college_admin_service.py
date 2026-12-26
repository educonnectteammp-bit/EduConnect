"""College administrators, managed by the super admin (A-214).

* Only users.manage_admins (super admin) reaches this service; the routes enforce it.
* A new administrator gets a login with no password and an email to choose one, like
  a new teacher. Nobody else ever knows the password.
* Remove is a soft delete: the login is disabled and banned, every session ends, and
  the person leaves the lists, but the audit log and old records keep their name.
  Restore undoes it. Their open student queries go back to the unassigned pile.
* Replace adds the new administrator and removes the old one in one transaction, and
  hands the open queries over, so a college is never left half changed.
* Deactivate / activate stay in user_admin_service (POST /admin/users/<id>/...).
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import accounts_service, audit_service
from services.admin_common import db, integrity_error, like, page_meta, serialise
from services.permissions import Role
from utils.errors import ConflictError, NotFoundError
from utils.validation import Errors, email_field, phone_field, string_field, uuid_field

STATUSES = ("active", "invited", "disabled", "removed")

_SELECT = """
    select p.id::text as id, p.full_name, p.email, p.phone, p.status, p.disabled_reason,
           p.last_login_at, p.created_at, p.deleted_at as removed_at, au.designation,
           p.institution_id::text as institution_id, i.name as institution_name,
           i.code as institution_code,
           (select count(*) from public.feedback_queries q
             where q.assigned_to = p.id and q.status <> 'closed') as open_queries,
           (select count(*) from public.profiles o
             where o.institution_id = p.institution_id and o.role = 'COLLEGE_ADMIN'
               and o.id <> p.id and o.status in ('active', 'invited')
               and o.deleted_at is null) as other_admins,
           count(*) over () as _total
    from public.profiles p
    join public.institutions i on i.id = p.institution_id
    left join public.admin_users au on au.profile_id = p.id
    where p.role = 'COLLEGE_ADMIN'
"""


def list_admins(
    *,
    institution_id: str | None,
    status: str | None,
    query: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _SELECT
            + """
              and (%(institution)s::uuid is null or p.institution_id = %(institution)s::uuid)
              and (case when %(status)s::text = 'removed' then p.deleted_at is not null
                        else p.deleted_at is null
                             and (%(status)s::text is null or p.status = %(status)s) end)
              and (%(q)s::text is null or p.full_name ilike %(q)s or p.email ilike %(q)s
                   or i.name ilike %(q)s or i.code ilike %(q)s)
            order by lower(i.name), lower(p.full_name), p.id
            limit %(limit)s offset %(offset)s
            """,
            {
                "institution": institution_id,
                "status": status,
                "q": like(query),
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    return [serialise(r) for r in rows], page_meta(page, page_size, rows)


def _get(conn: psycopg.Connection, admin_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_SELECT + " and p.id = %s", (admin_id,))
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Administrator not found.")
    return serialise(row)


def _lock(conn: psycopg.Connection, admin_id: str, *, removed: bool = False) -> dict[str, Any]:
    """The administrator, locked for a change. 404 for other roles and, unless asked
    for, for removed ones."""
    conn.execute(
        "select 1 from public.profiles where id = %s and role = 'COLLEGE_ADMIN' for update",
        (admin_id,),
    )
    row = _get(conn, admin_id)
    if (row["removed_at"] is not None) != removed:
        raise NotFoundError("Administrator not found.")
    return row


def _audit(
    conn: psycopg.Connection,
    user: CurrentUser,
    action: str,
    institution_id: str,
    admin_id: str,
    metadata: dict[str, Any] | None = None,
) -> None:
    audit_service.record(
        conn,
        action,
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution_id,
        entity_type="profile",
        entity_id=admin_id,
        metadata=metadata,
    )


def _person(body: dict[str, Any], errors: Errors) -> dict[str, Any]:
    return {
        "full_name": string_field(body, "full_name", errors, max_length=200),
        "email": email_field(body, "email", errors),
        "phone": phone_field(body, "phone", errors, required=False),
        "designation": string_field(body, "designation", errors, required=False, max_length=100),
    }


def _check_email(conn: psycopg.Connection, email: str) -> None:
    row = conn.execute(
        """
        select i.name from public.profiles p
        join public.institutions i on i.id = p.institution_id
        where lower(p.email) = %s and p.role = 'COLLEGE_ADMIN' and p.deleted_at is not null
        """,
        (email,),
    ).fetchone()
    if row is not None:
        message = f"This is a removed administrator of {row[0]}. Restore them instead."
        raise ConflictError(message, code="removed_admin", details={"email": [message]})
    accounts_service.ensure_email_free(conn, email)
    if conn.execute(
        "select 1 from public.profiles where lower(pending_email) = %s", (email,)
    ).fetchone():
        message = "Another account is changing its email to this address."
        raise ConflictError(message, code="duplicate", details={"email": [message]})


def _insert(
    conn: psycopg.Connection,
    user: CurrentUser,
    login: accounts_service.ProvisionedLogin,
    institution_id: str,
    values: dict[str, Any],
    metadata: dict[str, Any] | None = None,
) -> str:
    admin_id = accounts_service.insert_profile(
        conn,
        login,
        role=Role.COLLEGE_ADMIN,
        institution_id=institution_id,
        full_name=values["full_name"],
        phone=values["phone"],
    )
    conn.execute(
        "insert into public.admin_users (profile_id, institution_id, designation) "
        "values (%s, %s, %s)",
        (admin_id, institution_id, values["designation"]),
    )
    _audit(
        conn,
        user,
        "admin.created",
        institution_id,
        admin_id,
        {"email": values["email"], **(metadata or {})},
    )
    return admin_id


def _with_invite(admin_id: str, email: str) -> dict[str, Any]:
    """After the commit: email the set-password link and return the fresh record."""
    sent = accounts_service.send_invite(email, Role.COLLEGE_ADMIN)
    with db().connection() as conn:
        return {**_get(conn, admin_id), "invite_sent": sent}


def create_admin(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    institution_id = uuid_field(body, "institution_id", errors)
    values = _person(body, errors)
    errors.raise_if_any()
    assert institution_id is not None
    with db().connection() as conn:
        college = conn.execute(
            "select status from public.institutions where id = %s and deleted_at is null",
            (institution_id,),
        ).fetchone()
        if college is None or college[0] != "active":
            errors.add("institution_id", "Choose an active college.")
            errors.raise_if_any()
        _check_email(conn, values["email"])

    login = accounts_service.provision_login(values["email"])
    try:
        with db().connection() as conn:
            admin_id = _insert(conn, user, login, institution_id, values)
    except psycopg.IntegrityError as exc:
        accounts_service.undo_login(login)
        raise integrity_error(exc) from exc
    except Exception:
        accounts_service.undo_login(login)
        raise
    return _with_invite(admin_id, values["email"])


def update_admin(user: CurrentUser, admin_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Name, phone and designation; a new email changes what they log in with."""
    errors = Errors()
    values: dict[str, Any] = {}
    if "full_name" in body:
        values["full_name"] = string_field(body, "full_name", errors, max_length=200)
    if "phone" in body:
        values["phone"] = phone_field(body, "phone", errors, required=False)
    if "designation" in body:
        values["designation"] = string_field(
            body, "designation", errors, required=False, max_length=100
        )
    email = email_field(body, "email", errors) if "email" in body else None
    errors.raise_if_any()
    email_changed = False
    with db().connection() as conn:
        row = _lock(conn, admin_id)
        changed = [k for k, v in values.items() if row[k] != v]
        if changed:
            conn.execute(
                "update public.profiles set full_name = %s, phone = %s where id = %s",
                (
                    values.get("full_name", row["full_name"]),
                    values["phone"] if "phone" in values else row["phone"],
                    admin_id,
                ),
            )
            if "designation" in changed:
                # Upsert: accounts made before this screen may have no admin record.
                conn.execute(
                    """
                    insert into public.admin_users (profile_id, institution_id, designation)
                    values (%s, %s, %s)
                    on conflict (profile_id) do update set designation = excluded.designation
                    """,
                    (admin_id, row["institution_id"], values["designation"]),
                )
            _audit(
                conn,
                user,
                "admin.updated",
                row["institution_id"],
                admin_id,
                {"changes": {k: {"from": row[k], "to": values[k]} for k in changed}},
            )
        if email and email != row["email"].lower():
            _check_email(conn, email)
            # Last: if the identity provider refuses, nothing changes here either.
            email_changed = accounts_service.change_login_email(
                conn,
                admin_id,
                email,
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=row["institution_id"],
            )
    if email and email_changed and row["last_login_at"] is None and row["status"] != "disabled":
        # They never chose a password, and the first email went to the old address.
        return _with_invite(admin_id, email)
    with db().connection() as conn:
        return _get(conn, admin_id)


def resend_invite(user: CurrentUser, admin_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = _lock(conn, admin_id)
        if row["status"] == "disabled":
            raise ConflictError("Activate this account first.", code="account_disabled")
        if row["last_login_at"] is not None:
            raise ConflictError(
                "This administrator has already signed in. They can use 'Forgot password' instead.",
                code="already_active",
            )
        _audit(conn, user, "admin.invite_resent", row["institution_id"], admin_id)
    return {"invite_sent": accounts_service.send_invite(row["email"], Role.COLLEGE_ADMIN)}


def _hand_over_queries(
    conn: psycopg.Connection, user: CurrentUser, admin_id: str, to: str | None
) -> int:
    """Open queries go to the replacement, or back to the unassigned pile."""
    rows = conn.execute(
        """
        update public.feedback_queries
        set assigned_to = %(to)s::uuid,
            assigned_by = case when %(to)s::uuid is null then null else %(me)s::uuid end,
            assigned_at = case when %(to)s::uuid is null then null else now() end
        where assigned_to = %(from)s and status <> 'closed'
        returning id, institution_id, status
        """,
        {"to": to, "me": user.profile_id, "from": admin_id},
    ).fetchall()
    for query_id, institution_id, status in rows:
        conn.execute(
            """
            insert into public.feedback_query_events
                (institution_id, query_id, kind, actor_profile_id, actor_role, from_status,
                 assigned_to)
            values (%s, %s, %s, %s, %s, %s, %s)
            """,
            (
                institution_id,
                query_id,
                "assigned" if to else "unassigned",
                user.profile_id,
                user.role.value,
                status,
                to,
            ),
        )
    return len(rows)


def _remove(
    conn: psycopg.Connection,
    user: CurrentUser,
    row: dict[str, Any],
    reason: str | None,
    *,
    replaced_by: str | None = None,
) -> None:
    queries = _hand_over_queries(conn, user, row["id"], replaced_by)
    accounts_service.disable_profile(conn, row["id"], reason)
    conn.execute("update public.profiles set deleted_at = now() where id = %s", (row["id"],))
    conn.execute(
        "update public.admin_users set deleted_at = now() where profile_id = %s", (row["id"],)
    )
    metadata: dict[str, Any] = {"email": row["email"], "open_queries_moved": queries}
    if reason:
        metadata["reason"] = reason
    if replaced_by:
        metadata["replaced_by"] = replaced_by
    _audit(conn, user, "admin.removed", row["institution_id"], row["id"], metadata)


def _reason(body: dict[str, Any], errors: Errors) -> str | None:
    return string_field(body, "reason", errors, required=False, max_length=500)


def remove_admin(user: CurrentUser, admin_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reason = _reason(body, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        _remove(conn, user, _lock(conn, admin_id), reason)
        removed = _get(conn, admin_id)
    # The database is authoritative: login and every request check it.
    accounts_service.set_provider_ban(admin_id, banned=True)
    return removed


def restore_admin(user: CurrentUser, admin_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        row = _lock(conn, admin_id, removed=True)
        conn.execute("update public.profiles set deleted_at = null where id = %s", (admin_id,))
        conn.execute(
            "update public.admin_users set deleted_at = null where profile_id = %s", (admin_id,)
        )
        accounts_service.enable_profile(conn, admin_id)
        _audit(conn, user, "admin.restored", row["institution_id"], admin_id)
        restored = _get(conn, admin_id)
    accounts_service.set_provider_ban(admin_id, banned=False)
    return restored


def replace_admin(user: CurrentUser, admin_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """A new person takes over: they get a login, the old one is removed."""
    errors = Errors()
    values = _person(body, errors)
    reason = _reason(body, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        _lock(conn, admin_id)
        _check_email(conn, values["email"])

    login = accounts_service.provision_login(values["email"])
    try:
        with db().connection() as conn:
            row = _lock(conn, admin_id)  # again: it may have changed meanwhile
            new_id = _insert(
                conn, user, login, row["institution_id"], values, {"replaces": admin_id}
            )
            _remove(conn, user, row, reason or "Replaced", replaced_by=new_id)
    except psycopg.IntegrityError as exc:
        accounts_service.undo_login(login)
        raise integrity_error(exc) from exc
    except Exception:
        accounts_service.undo_login(login)
        raise
    accounts_service.set_provider_ban(admin_id, banned=True)
    return _with_invite(new_id, values["email"])
