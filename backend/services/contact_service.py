"""Contact details a family keeps up to date from the portal (Phase 9, ADR-041).

The college's rules (register §10, 2026-12-11):

    PARENT   mobile and WhatsApp numbers change at once. WhatsApp consent is tied to
             the number (ADR-036), so a new WhatsApp number needs a fresh opt-in before
             any WhatsApp message goes to it. The email is the sign-in identity: a
             change is a request the office approves or rejects. The name never
             changes from the portal.
    STUDENT  phone and address change at once. The email (sign-in) stays with the
             office.

    GET    /portal/profile                    own details, what may change, open request
    PATCH  /portal/profile                    {phone, whatsapp_phone} | {phone, address}
    POST   /portal/profile/email-request      {email, note}       (parents)
    DELETE /portal/profile/email-request      withdraw the open request

    GET    /admin/contact-requests            ?status=pending|approved|rejected|cancelled
    POST   /admin/contact-requests/<id>/approve   {note}
    POST   /admin/contact-requests/<id>/reject    {note}   (note required)

Students (Phase 8, S-56, A-204) ask the office to correct what they cannot change
themselves: their name, date of birth or email. The same office queue decides it.

    POST   /portal/profile/corrections        {field, value, note}   (students)
    DELETE /portal/profile/corrections/<id>   withdraw a waiting request

A field the caller may not change is refused with 422, never silently ignored. Every
change and decision is audited with the old and new value.
"""

from __future__ import annotations

from typing import Any

import psycopg
from flask import current_app
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import db, institution_scope, page_meta, serialise
from services.auth.provider import AuthProviderError, UserAlreadyExistsError
from services.permissions import Role
from utils.errors import ConflictError, NotFoundError, ServiceUnavailableError, ValidationError
from utils.validation import Errors, date_field, email_field, phone_field, string_field

EDITABLE: dict[Role, tuple[str, ...]] = {
    Role.PARENT: ("phone", "whatsapp_phone"),
    Role.STUDENT: ("phone", "address"),
}
REQUEST_STATUSES = ("pending", "approved", "rejected", "cancelled")
# What a student asks the office to correct (S-56, A-204).
CORRECTABLE = {"full_name": "Full name", "date_of_birth": "Date of birth", "email": "Email"}


def _parent(conn: psycopg.Connection, user: CurrentUser) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select pa.id::text as id, pa.institution_id::text as institution_id, pa.full_name,
                   pa.email, pa.phone, pa.whatsapp_phone, pa.preferred_language
            from public.parents pa
            where pa.profile_id = %s and pa.deleted_at is null
            """,
            (user.profile_id,),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("No guardian record is linked to this account.")
    return row


def _student(conn: psycopg.Connection, user: CurrentUser) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.id::text as id, s.institution_id::text as institution_id, s.full_name,
                   s.enrollment_no, s.email, s.phone, s.address, s.date_of_birth, s.gender,
                   s.admission_year, s.status, c.name as course_name, c.code as course_code,
                   d.name as division_name, sem.number as semester_number, e.roll_no,
                   ay.label as academic_year
            from public.students s
            join public.courses c on c.id = s.course_id
            left join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
            left join public.divisions d on d.id = e.division_id
            left join public.semesters sem on sem.id = e.semester_id
            left join public.academic_years ay on ay.id = sem.academic_year_id
            where s.profile_id = %s and s.deleted_at is null
            """,
            (user.profile_id,),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("No student record is linked to this account.")
    return row


def _open_request(conn: psycopg.Connection, parent_id: str) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, field, new_value, note, status, created_at
            from public.contact_change_requests
            where parent_id = %s and status = 'pending'
            """,
            (parent_id,),
        )
        return cur.fetchone()


def _last_decision(conn: psycopg.Connection, parent_id: str) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, field, new_value, status, decision_note, decided_at
            from public.contact_change_requests
            where parent_id = %s and status in ('approved', 'rejected')
            order by decided_at desc limit 1
            """,
            (parent_id,),
        )
        return cur.fetchone()


def _ensure_portal(user: CurrentUser) -> None:
    if user.role not in EDITABLE:
        raise NotFoundError("Not found.")


def my_profile(user: CurrentUser) -> dict[str, Any]:
    _ensure_portal(user)
    with db().connection() as conn:
        if user.role is Role.PARENT:
            parent = _parent(conn, user)
            return serialise(
                {
                    "kind": "parent",
                    "details": {k: v for k, v in parent.items() if k != "institution_id"},
                    "editable": list(EDITABLE[Role.PARENT]),
                    "email_request": _open_request(conn, parent["id"]),
                    "last_decision": _last_decision(conn, parent["id"]),
                }
            )
        student = _student(conn, user)
        return serialise(
            {
                "kind": "student",
                "details": {k: v for k, v in student.items() if k != "institution_id"},
                "editable": list(EDITABLE[Role.STUDENT]),
                "email_request": None,
                "last_decision": None,
                "correctable": [{"value": k, "label": v} for k, v in CORRECTABLE.items()],
                "corrections": _corrections(conn, student["id"]),
            }
        )


def _corrections(conn: psycopg.Connection, student_id: str) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, field, old_value, new_value, note, status, created_at,
                   decided_at, decision_note
            from public.contact_change_requests
            where student_id = %s
            order by (status = 'pending') desc, created_at desc limit 20
            """,
            (student_id,),
        )
        rows = cur.fetchall()
    for r in rows:
        r["field_label"] = CORRECTABLE.get(r["field"], r["field"])
    return rows


def request_correction(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    """A student asks the office to correct their name, date of birth or email."""
    if user.role is not Role.STUDENT:
        raise NotFoundError("Not found.")
    errors = Errors()
    field = body.get("field")
    if field not in CORRECTABLE:
        errors.add("field", "Choose what to correct.")
        errors.raise_if_any()
    value: str | None
    if field == "email":
        value = email_field(body, "value", errors)
    elif field == "date_of_birth":
        value = date_field(body, "value", errors)
    else:
        value = string_field(body, "value", errors, max_length=200)
        if value is not None and len(value) < 2:
            errors.add("value", "Use at least 2 characters.")
    note = string_field(body, "note", errors, required=False, max_length=500)
    errors.raise_if_any()
    assert value is not None
    with db().connection() as conn:
        student = _student(conn, user)
        current = student.get(field)
        old = current.isoformat() if hasattr(current, "isoformat") else current
        if old is not None and str(old).strip().lower() == value.strip().lower():
            raise ValidationError(details={"value": ["This is already what the college has."]})
        try:
            with conn.transaction():
                row = conn.execute(
                    """
                    insert into public.contact_change_requests
                        (institution_id, requested_by, student_id, field, old_value, new_value,
                         note)
                    values (%s, %s, %s, %s, %s, %s, %s)
                    returning id::text
                    """,
                    (
                        student["institution_id"],
                        user.profile_id,
                        student["id"],
                        field,
                        None if old is None else str(old),
                        value,
                        note,
                    ),
                ).fetchone()
        except psycopg.errors.UniqueViolation as exc:
            raise ConflictError(
                "A request to correct this is already waiting for the office.",
                code="request_pending",
            ) from exc
        assert row is not None
        audit_service.record(
            conn,
            "portal.correction_requested",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=student["institution_id"],
            entity_type="contact_change_request",
            entity_id=row[0],
            metadata={"field": field, "from": old, "to": value},
        )
    return my_profile(user)


def withdraw_correction(user: CurrentUser, request_id: str) -> dict[str, Any]:
    if user.role is not Role.STUDENT:
        raise NotFoundError("No request is waiting.")
    with db().connection() as conn:
        student = _student(conn, user)
        row = conn.execute(
            "update public.contact_change_requests set status = 'cancelled' "
            "where id = %s and student_id = %s and status = 'pending' returning id::text",
            (request_id, student["id"]),
        ).fetchone()
        if row is None:
            raise NotFoundError("No request is waiting.")
        audit_service.record(
            conn,
            "portal.correction_withdrawn",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=student["institution_id"],
            entity_type="contact_change_request",
            entity_id=row[0],
        )
    return my_profile(user)


def update_profile(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    _ensure_portal(user)
    allowed = EDITABLE[user.role]
    errors = Errors()
    for key in body:
        if key not in allowed:
            if key == "email":
                message = (
                    "Ask the office to change your email."
                    if user.role is Role.PARENT
                    else "Your email is managed by the college office."
                )
            else:
                message = "This detail cannot be changed from the portal."
            errors.add(key, message)
    if not body:
        errors.add("phone", "Nothing to change.")
    values: dict[str, Any] = {}
    if "phone" in body:
        values["phone"] = phone_field(body, "phone", errors, required=user.role is Role.PARENT)
    if "whatsapp_phone" in body:
        values["whatsapp_phone"] = phone_field(body, "whatsapp_phone", errors, required=False)
    if "address" in body:
        values["address"] = string_field(body, "address", errors, required=False, max_length=500)
    errors.raise_if_any()

    with db().connection() as conn:
        if user.role is Role.PARENT:
            record = _parent(conn, user)
            table = "parents"
        else:
            record = _student(conn, user)
            table = "students"
        changed = {k: v for k, v in values.items() if record.get(k) != v}
        if changed:
            assignments = ", ".join(f"{k} = %({k})s" for k in changed)
            conn.execute(
                f"update public.{table} set {assignments} where id = %(id)s",  # noqa: S608 - keys from EDITABLE
                {**changed, "id": record["id"]},
            )
            audit_service.record(
                conn,
                "portal.contact_updated",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=record["institution_id"],
                entity_type="parent" if table == "parents" else "student",
                entity_id=record["id"],
                metadata={
                    "changes": {k: {"from": record.get(k), "to": v} for k, v in changed.items()}
                },
            )
    result = my_profile(user)
    result["whatsapp_needs_consent"] = "whatsapp_phone" in changed and bool(
        changed["whatsapp_phone"]
    )
    return result


def request_email_change(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    if user.role is not Role.PARENT:
        raise ValidationError(details={"email": ["Your email is managed by the college office."]})
    errors = Errors()
    email = email_field(body, "email", errors)
    note = string_field(body, "note", errors, required=False, max_length=500)
    errors.raise_if_any()
    assert email is not None
    with db().connection() as conn:
        parent = _parent(conn, user)
        if (parent["email"] or "").lower() == email:
            raise ValidationError(details={"email": ["This is already your email."]})
        if _open_request(conn, parent["id"]) is not None:
            raise ConflictError(
                "You already have a request waiting for the office. Withdraw it first.",
                code="request_pending",
            )
        row = conn.execute(
            """
            insert into public.contact_change_requests
                (institution_id, requested_by, parent_id, field, old_value, new_value, note)
            values (%s, %s, %s, 'email', %s, %s, %s)
            returning id::text
            """,
            (parent["institution_id"], user.profile_id, parent["id"], parent["email"], email, note),
        ).fetchone()
        assert row is not None
        audit_service.record(
            conn,
            "portal.email_change_requested",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=parent["institution_id"],
            entity_type="contact_change_request",
            entity_id=row[0],
            metadata={"from": parent["email"], "to": email},
        )
    return my_profile(user)


def withdraw_email_change(user: CurrentUser) -> dict[str, Any]:
    if user.role is not Role.PARENT:
        raise NotFoundError("No request is waiting.")
    with db().connection() as conn:
        parent = _parent(conn, user)
        row = conn.execute(
            """
            update public.contact_change_requests set status = 'cancelled'
            where parent_id = %s and status = 'pending'
            returning id::text
            """,
            (parent["id"],),
        ).fetchone()
        if row is None:
            raise NotFoundError("No request is waiting.")
        audit_service.record(
            conn,
            "portal.email_change_withdrawn",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=parent["institution_id"],
            entity_type="contact_change_request",
            entity_id=row[0],
        )
    return my_profile(user)


# ------------------------------------------------------------------ office


def list_requests(
    user: CurrentUser, *, status: str | None, page: int, page_size: int
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    if status is not None and status not in REQUEST_STATUSES:
        raise ValidationError(details={"status": ["Unknown status."]})
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            """
            select r.id::text as id, r.field, r.old_value, r.new_value, r.note, r.status,
                   r.created_at, r.decided_at, r.decision_note,
                   pa.id::text as parent_id, pa.full_name as parent_name,
                   coalesce(pa.phone, st.phone) as phone,
                   st.id::text as student_id, st.full_name as student_name, st.enrollment_no,
                   case when r.student_id is null then 'parent' else 'student' end
                       as requester_kind,
                   dp.full_name as decided_by_name,
                   (select string_agg(s.full_name, ', ' order by s.full_name)
                      from public.student_parents sp
                      join public.students s on s.id = sp.student_id and s.deleted_at is null
                     where sp.parent_id = pa.id) as children,
                   count(*) over () as _total
            from public.contact_change_requests r
            left join public.parents pa on pa.id = r.parent_id
            left join public.students st on st.id = r.student_id
            left join public.profiles dp on dp.id = r.decided_by
            where r.institution_id = %(i)s and (%(status)s::text is null or r.status = %(status)s)
            order by (r.status = 'pending') desc, r.created_at desc
            limit %(limit)s offset %(offset)s
            """,
            {
                "i": institution,
                "status": status,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
        pending = conn.execute(
            "select count(*) from public.contact_change_requests"
            " where institution_id = %s and status = 'pending'",
            (institution,),
        ).fetchone()
    meta: dict[str, Any] = page_meta(page, page_size, rows)
    meta["pending"] = int(pending[0]) if pending else 0
    for r in rows:
        r["field_label"] = CORRECTABLE.get(r["field"], r["field"])
    return [serialise(r) for r in rows], meta


def _load_request(conn: psycopg.Connection, user: CurrentUser, request_id: str) -> dict[str, Any]:
    institution = institution_scope(user, conn)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select r.id::text as id, r.institution_id::text as institution_id, r.status,
                   r.field, r.new_value, r.old_value, r.parent_id::text as parent_id,
                   r.student_id::text as student_id,
                   coalesce(pa.profile_id, st.profile_id)::text as profile_id
            from public.contact_change_requests r
            left join public.parents pa on pa.id = r.parent_id
            left join public.students st on st.id = r.student_id
            where r.id = %s and r.institution_id = %s
            for update of r
            """,
            (request_id, institution),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Request not found.")
    if row["status"] != "pending":
        raise ConflictError("This request was already decided.", code="already_decided")
    return row


def _decide(
    conn: psycopg.Connection, user: CurrentUser, row: dict[str, Any], status: str, note: str | None
) -> None:
    conn.execute(
        """
        update public.contact_change_requests
        set status = %s, decided_by = %s, decided_at = now(), decision_note = %s
        where id = %s
        """,
        (status, user.profile_id, note, row["id"]),
    )
    audit_service.record(
        conn,
        f"contact_request.{status}",
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=row["institution_id"],
        entity_type="contact_change_request",
        entity_id=row["id"],
        metadata={"from": row["old_value"], "to": row["new_value"], "note": note},
    )


def approve(user: CurrentUser, request_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    note = string_field(body, "note", errors, required=False, max_length=500)
    errors.raise_if_any()
    with db().connection() as conn:
        row = _load_request(conn, user, request_id)
        if row["student_id"] is not None:
            _approve_student(conn, user, row, note)
            return {"id": request_id, "status": "approved"}
        email = row["new_value"]
        taken = conn.execute(
            """
            select exists (select 1 from public.profiles
                           where lower(email) = lower(%(e)s) and id <> coalesce(%(p)s::uuid,
                                 '00000000-0000-0000-0000-000000000000'))
                or exists (select 1 from public.parents
                           where institution_id = %(i)s and deleted_at is null
                             and lower(email) = lower(%(e)s) and id <> %(parent)s)
            """,
            {
                "e": email,
                "p": row["profile_id"],
                "i": row["institution_id"],
                "parent": row["parent_id"],
            },
        ).fetchone()
        if taken and taken[0]:
            raise ConflictError(
                "Another account or guardian already uses this email.", code="duplicate"
            )
        conn.execute(
            "update public.parents set email = %s where id = %s", (email, row["parent_id"])
        )
        if row["profile_id"]:
            conn.execute(
                "update public.profiles set email = %s where id = %s", (email, row["profile_id"])
            )
        _decide(conn, user, row, "approved", note)
        if row["profile_id"]:
            # Last step before the commit: if the identity provider refuses, nothing
            # changes in EduConnect either.
            provider = current_app.extensions.get("auth_provider")
            if provider is None:
                raise ServiceUnavailableError("Sign-in service is not configured.")
            try:
                provider.admin_update_email(row["profile_id"], email)
            except UserAlreadyExistsError as exc:
                raise ConflictError(
                    "Another sign-in already uses this email.", code="duplicate"
                ) from exc
            except AuthProviderError as exc:
                raise ServiceUnavailableError(
                    "The sign-in service did not accept the change. Try again later."
                ) from exc
    return {"id": request_id, "status": "approved"}


def _approve_student(
    conn: psycopg.Connection, user: CurrentUser, row: dict[str, Any], note: str | None
) -> None:
    """Apply a student's correction. A new email goes through the login email change
    (A-196): the student verifies it again. That step runs last, so if the sign-in
    service refuses, nothing changes."""
    from services import accounts_service

    field, value = row["field"], row["new_value"]
    if field == "full_name":
        conn.execute(
            "update public.students set full_name = %s where id = %s", (value, row["student_id"])
        )
        if row["profile_id"]:
            conn.execute(
                "update public.profiles set full_name = %s where id = %s",
                (value, row["profile_id"]),
            )
    elif field == "date_of_birth":
        conn.execute(
            "update public.students set date_of_birth = %s where id = %s",
            (value, row["student_id"]),
        )
    _decide(conn, user, row, "approved", note)
    if field == "email":
        if row["profile_id"]:
            accounts_service.change_login_email(
                conn,
                row["profile_id"],
                value,
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=row["institution_id"],
            )
        else:  # pragma: no cover - a student request always comes from a login
            conn.execute(
                "update public.students set email = %s where id = %s",
                (value, row["student_id"]),
            )


def reject(user: CurrentUser, request_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    note = string_field(body, "note", errors, max_length=500)
    errors.raise_if_any()
    with db().connection() as conn:
        row = _load_request(conn, user, request_id)
        _decide(conn, user, row, "rejected", note)
    return {"id": request_id, "status": "rejected"}
