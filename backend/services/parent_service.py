"""Parent / guardian records and their portal accounts.

* A parent record does not need a login: phone (E.164) is enough for notifications
  (ambiguity A-08). Portal access is added when the parent has an email.
* Phones are not unique (households share numbers, A-35), but the same name with the
  same phone is almost certainly a duplicate: 409 `possible_duplicate` unless confirmed.
* A parent linked to students cannot be removed; unlink them first (links decide who
  may see a child's record, ADR-012).
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import accounts_service, audit_service
from services.admin_common import (
    db,
    institution_scope,
    integrity_error,
    like,
    page_meta,
    serialise,
    sort_clause,
)
from services.permissions import Role
from utils.errors import ConflictError, NotFoundError
from utils.validation import (
    Errors,
    bool_field,
    choice_field,
    optional_email_field,
    phone_field,
    string_field,
    uuid_field,
)

LANGUAGES = ("en", "mr", "hi")
RELATIONSHIPS = ("father", "mother", "guardian", "grandparent", "sibling", "other")

_SELECT = """
select pa.id::text as id, pa.full_name, pa.email, pa.phone, pa.whatsapp_phone, pa.occupation,
       pa.preferred_language, pa.created_at, pa.profile_id::text as profile_id,
       p.status as account_status, p.last_login_at,
       (select count(*) from public.student_parents sp
          join public.students s on s.id = sp.student_id and s.deleted_at is null
         where sp.parent_id = pa.id) as child_count,
       count(*) over () as _total
from public.parents pa
left join public.profiles p on p.id = pa.profile_id
where pa.institution_id = %(institution)s and pa.deleted_at is null
"""

SORTS = {"name": "lower(pa.full_name)", "created_at": "pa.created_at", "phone": "pa.phone"}


def _audit(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    action: str,
    entity_id: str,
    **metadata: Any,
) -> None:
    audit_service.record(
        conn,
        action,
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution,
        entity_type="parent",
        entity_id=entity_id,
        metadata=serialise(metadata) or None,
    )


def list_parents(
    user: CurrentUser,
    *,
    query: str | None,
    has_login: bool | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    order = sort_clause(SORTS, "name")
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            _SELECT
            + """
              and (%(q)s::text is null or pa.full_name ilike %(q)s or pa.email ilike %(q)s
                   or pa.phone ilike %(q)s)
              and (%(has_login)s::boolean is null
                   or (pa.profile_id is not null) = %(has_login)s::boolean)
            order by """
            + order.as_string(conn)
            + ", pa.id limit %(limit)s offset %(offset)s",
            {
                "institution": institution,
                "q": like(query),
                "has_login": has_login,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    return [serialise(r) for r in rows], page_meta(page, page_size, rows)


def _fetch(conn: psycopg.Connection, institution: str, parent_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(_SELECT + " and pa.id = %(id)s", {"institution": institution, "id": parent_id})
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Parent not found.")
    return row


def get_parent(user: CurrentUser, parent_id: str) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        parent = serialise(_fetch(conn, institution, parent_id))
        cur.execute(
            """
            select s.id::text as id, s.full_name, s.enrollment_no, s.status,
                   sp.relationship, sp.is_primary, sp.receives_notifications,
                   c.name as course_name, d.name as division_name, sem.number as semester_number
            from public.student_parents sp
            join public.students s on s.id = sp.student_id
            join public.courses c on c.id = s.course_id
            left join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
            left join public.divisions d on d.id = e.division_id
            left join public.semesters sem on sem.id = e.semester_id
            where sp.parent_id = %s and s.deleted_at is null
            order by s.full_name
            """,
            (parent_id,),
        )
        parent["children"] = cur.fetchall()
    return parent


def _clean(body: dict[str, Any], *, partial: bool, errors: Errors) -> dict[str, Any]:
    values: dict[str, Any] = {}

    def want(name: str) -> bool:
        return not partial or name in body

    if want("full_name"):
        values["full_name"] = string_field(body, "full_name", errors, max_length=200)
    if want("phone"):
        values["phone"] = phone_field(body, "phone", errors)
    if want("email"):
        values["email"] = optional_email_field(body, "email", errors)
    if want("whatsapp_phone"):
        values["whatsapp_phone"] = phone_field(body, "whatsapp_phone", errors, required=False)
    if want("occupation"):
        values["occupation"] = string_field(
            body, "occupation", errors, required=False, max_length=100
        )
    if want("preferred_language"):
        values["preferred_language"] = choice_field(
            body, "preferred_language", LANGUAGES, errors, default="en"
        )
    return values


def find_duplicates(
    conn: psycopg.Connection, institution: str, values: dict[str, Any], exclude: str | None = None
) -> tuple[dict[str, list[str]], list[dict[str, Any]]]:
    hard: dict[str, list[str]] = {}
    if values.get("email"):
        row = conn.execute(
            "select 1 from public.parents where institution_id = %s and lower(email) = lower(%s) "
            "and deleted_at is null and (%s::uuid is null or id <> %s::uuid)",
            (institution, values["email"], exclude, exclude),
        ).fetchone()
        if row is not None:
            hard["email"] = ["Another parent already uses this email."]
    matches: list[dict[str, Any]] = []
    if values.get("full_name") and values.get("phone"):
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select id::text as id, full_name, phone, email from public.parents
                where institution_id = %s and deleted_at is null and phone = %s
                  and lower(full_name) = lower(%s) and (%s::uuid is null or id <> %s::uuid)
                limit 5
                """,
                (institution, values["phone"], values["full_name"], exclude, exclude),
            )
            matches = cur.fetchall()
    return hard, matches


def create_parent(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    values = _clean(body, partial=False, errors=errors)
    create_login = bool_field(body, "create_login", errors, default=False)
    confirm = bool_field(body, "confirm_duplicate", errors, default=False)
    link = body.get("link") if isinstance(body.get("link"), dict) else None
    link_values: dict[str, Any] | None = None
    if link is not None:
        link_values = {
            "student_id": uuid_field(link, "student_id", errors),
            "relationship": choice_field(link, "relationship", RELATIONSHIPS, errors),
            "is_primary": bool_field(link, "is_primary", errors, default=False),
        }
    if create_login and not values.get("email"):
        errors.add("email", "An email is needed to give the parent portal access.")
    errors.raise_if_any()

    with db().connection() as conn:
        institution = institution_scope(user, conn)
        hard, matches = find_duplicates(conn, institution, values)
        if hard:
            raise ConflictError("This parent already exists.", code="duplicate", details=hard)
        if matches and not confirm:
            raise ConflictError(
                "A parent with the same name and phone number already exists.",
                code="possible_duplicate",
                details={"matches": matches},
            )
        if link_values:
            student = conn.execute(
                "select 1 from public.students where id = %s and institution_id = %s "
                "and deleted_at is null",
                (link_values["student_id"], institution),
            ).fetchone()
            if student is None:
                raise NotFoundError("Student not found.")
        if create_login:
            accounts_service.ensure_email_free(conn, values["email"])

    login = accounts_service.provision_login(values["email"]) if create_login else None
    try:
        with db().connection() as conn:
            profile_id = None
            if login is not None:
                profile_id = accounts_service.insert_profile(
                    conn,
                    login,
                    role=Role.PARENT,
                    institution_id=institution,
                    full_name=values["full_name"],
                    phone=values["phone"],
                )
            row = conn.execute(
                """
                insert into public.parents
                    (institution_id, profile_id, full_name, email, phone, whatsapp_phone,
                     occupation, preferred_language)
                values (%(institution)s, %(profile)s, %(full_name)s, %(email)s, %(phone)s,
                        %(whatsapp_phone)s, %(occupation)s, %(preferred_language)s)
                returning id::text
                """,
                {**values, "institution": institution, "profile": profile_id},
            ).fetchone()
            assert row is not None
            parent_id = row[0]
            if link_values:
                if link_values["is_primary"]:
                    conn.execute(
                        "update public.student_parents set is_primary = false "
                        "where student_id = %s and is_primary",
                        (link_values["student_id"],),
                    )
                conn.execute(
                    """
                    insert into public.student_parents
                        (institution_id, student_id, parent_id, relationship, is_primary)
                    values (%s, %s, %s, %s, %s)
                    """,
                    (
                        institution,
                        link_values["student_id"],
                        parent_id,
                        link_values["relationship"],
                        link_values["is_primary"],
                    ),
                )
            _audit(
                conn,
                user,
                institution,
                "parent.created",
                parent_id,
                portal_access=login is not None,
                linked_student=link_values["student_id"] if link_values else None,
            )
    except psycopg.IntegrityError as exc:
        if login is not None:
            accounts_service.undo_login(login)
        raise integrity_error(exc) from exc
    except Exception:
        if login is not None:
            accounts_service.undo_login(login)
        raise
    result = get_parent(user, parent_id)
    if login is not None:
        result["invite_sent"] = accounts_service.send_invite(values["email"], Role.PARENT)
    return result


def update_parent(user: CurrentUser, parent_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    values = _clean(body, partial=True, errors=errors)
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            existing = _fetch(conn, institution, parent_id)
            new_login = (
                values.get("email")
                if existing["profile_id"]
                and "email" in values
                and values["email"] != existing["email"]
                else None
            )
            if existing["profile_id"] and "email" in values and not values["email"]:
                errors.add("email", "This parent logs in with this email; it cannot be empty.")
                errors.raise_if_any()
            hard, _ = find_duplicates(conn, institution, values, exclude=parent_id)
            if hard:
                raise ConflictError("This parent already exists.", code="duplicate", details=hard)
            if values:
                sets = ", ".join(f"{k} = %({k})s" for k in values)
                conn.execute(
                    f"update public.parents set {sets} where id = %(id)s",  # noqa: S608 - fixed keys
                    {**values, "id": parent_id},
                )
                if existing["profile_id"]:
                    profile = {k: values[k] for k in ("full_name", "phone") if k in values}
                    if profile:
                        sets = ", ".join(f"{k} = %({k})s" for k in profile)
                        conn.execute(
                            f"update public.profiles set {sets} where id = %(id)s",  # noqa: S608
                            {**profile, "id": existing["profile_id"]},
                        )
                _audit(conn, user, institution, "parent.updated", parent_id, fields=sorted(values))
            if new_login:
                # Last step: the login follows (A-196); the provider may still refuse.
                accounts_service.change_login_email(
                    conn,
                    existing["profile_id"],
                    new_login,
                    actor_profile_id=user.profile_id,
                    actor_role=user.role.value,
                    institution_id=institution,
                )
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return get_parent(user, parent_id)


def delete_parent(user: CurrentUser, parent_id: str) -> None:
    disable: str | None = None
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        existing = _fetch(conn, institution, parent_id)
        if int(existing["child_count"]) > 0:
            raise ConflictError(
                "This parent is still linked to students. Remove the links first.",
                code="in_use",
            )
        conn.execute("update public.parents set deleted_at = now() where id = %s", (parent_id,))
        if existing["profile_id"] and accounts_service.disable_profile(
            conn, existing["profile_id"], "Parent record removed"
        ):
            disable = existing["profile_id"]
        _audit(conn, user, institution, "parent.deleted", parent_id, name=existing["full_name"])
    if disable:
        accounts_service.set_provider_ban(disable, banned=True)


def grant_portal_access(user: CurrentUser, parent_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        parent = _fetch(conn, institution, parent_id)
        if parent["profile_id"]:
            raise ConflictError("This parent already has portal access.", code="already_exists")
        if not parent["email"]:
            raise ConflictError(
                "Add the parent's email first; it becomes their sign-in.",
                code="email_required",
                details={"email": ["Add an email first."]},
            )
        accounts_service.ensure_email_free(conn, parent["email"])
    login = accounts_service.provision_login(parent["email"])
    try:
        with db().connection() as conn:
            accounts_service.insert_profile(
                conn,
                login,
                role=Role.PARENT,
                institution_id=institution,
                full_name=parent["full_name"],
                phone=parent["phone"],
            )
            conn.execute(
                "update public.parents set profile_id = %s where id = %s",
                (login.user_id, parent_id),
            )
            _audit(conn, user, institution, "parent.portal_access_granted", parent_id)
    except Exception:
        accounts_service.undo_login(login)
        raise
    return {"invite_sent": accounts_service.send_invite(parent["email"], Role.PARENT)}
