"""Parent-student link codes and link requests (ADR-055, register A-153 to A-155).

* Every student with a login has one 6-digit code, unique within the college, shown
  only to the student. Regenerating it makes the old code stop working at once.
* Phase 10 (S-63..S-68, A-183, A-206): the code is found by an HMAC under the server
  key and kept readable for the student only as an encrypted copy. It is valid for the
  college's link_code_hours (default 48) and can be made GENERATIONS_PER_DAY times in
  24 hours. An expired code matches nothing.
* A parent submits a code and their relationship. A wrong code is counted in the
  database (5 an hour, 10 a day per parent login) so a restart does not reset the
  lockout. A right code creates a pending request and tells the parent nothing about
  the student until an admin approves it.
* Approval inserts the student_parents row (the link that decides who may see the
  child) in the same transaction. At most MAX_GUARDIANS links per student this way.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
from typing import Any

import psycopg
from cryptography.fernet import Fernet, InvalidToken
from flask import current_app
from psycopg import errors as pg_errors
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import db, institution_scope, integrity_error, serialise
from utils.errors import (
    ApiError,
    ConflictError,
    NotFoundError,
    ValidationError,
)
from utils.validation import Errors, bool_field, string_field

CODE_PATTERN = re.compile(r"^[1-9][0-9]{5}$")
RELATIONSHIPS = ("father", "mother", "guardian", "grandparent", "sibling", "other")
MAX_GUARDIANS = 4
FAILURES_PER_HOUR = 5
FAILURES_PER_DAY = 10
WRONG_CODE = "That code didn't match a student. Check it with the student and try again."
WRONG_ADMISSION_NO = (
    "We could not find a student with this admission number. Check it with your child "
    "or the college office."
)
ADMISSION_NO_MAX = 50
GENERATIONS_PER_DAY = 5
LIMIT_MESSAGE = (
    "This student already has the most guardians that can be linked with a code. "
    "Contact the college office."
)


def _new_code() -> str:
    return str(100000 + secrets.randbelow(900000))


def _secret() -> bytes:
    return str(current_app.config["SECRET_KEY"]).encode()


def code_hash(institution: str, code: str) -> str:
    """How a code is found: an HMAC under the server key (S-66)."""
    return hmac.new(
        _secret(), f"link-code:{institution}:{code}".encode(), hashlib.sha256
    ).hexdigest()


def _fernet() -> Fernet:
    key = hashlib.sha256(b"educonnect-link-code-copy:" + _secret()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def _readable(secret: str) -> str | None:
    """The student's own copy; None if the server key changed since (A-183)."""
    try:
        return _fernet().decrypt(secret.encode()).decode()
    except (InvalidToken, ValueError):
        return None


# -------------------------------------------------------------- the code


def ensure_code(conn: psycopg.Connection, institution: str, student_id: str) -> None:
    """Give the student a code if they have none (an old or expired one stays)."""
    row = conn.execute(
        "select 1 from public.student_link_codes where student_id = %s", (student_id,)
    ).fetchone()
    if row is None:
        _store_code(conn, institution, student_id, replace=False)


def _store_code(
    conn: psycopg.Connection, institution: str, student_id: str, *, replace: bool
) -> None:
    for _ in range(20):
        code = _new_code()
        values = {
            "i": institution,
            "s": student_id,
            "h": code_hash(institution, code),
            "c": _fernet().encrypt(code.encode()).decode(),
        }
        try:
            with conn.transaction():
                if replace:
                    conn.execute(
                        """
                        update public.student_link_codes c
                        set code_hash = %(h)s, code_secret = %(c)s,
                            expires_at = now() + make_interval(hours => i.link_code_hours),
                            generated_count = case
                                when c.window_started_at > now() - interval '1 day'
                                then c.generated_count + 1 else 1 end,
                            window_started_at = case
                                when c.window_started_at > now() - interval '1 day'
                                then c.window_started_at else now() end
                        from public.institutions i
                        where c.student_id = %(s)s and i.id = c.institution_id
                        """,
                        values,
                    )
                else:
                    conn.execute(
                        """
                        insert into public.student_link_codes
                            (institution_id, student_id, code_hash, code_secret, expires_at)
                        select %(i)s, %(s)s, %(h)s, %(c)s,
                               now() + make_interval(hours => link_code_hours)
                        from public.institutions where id = %(i)s
                        """,
                        values,
                    )
            return
        except pg_errors.UniqueViolation:
            continue  # the same code is already used in this college: draw again
    raise ConflictError("Could not create a code. Please try again.")  # pragma: no cover


def _require_student(user: CurrentUser) -> tuple[str, str]:
    if user.student_id is None or user.institution_id is None:
        raise NotFoundError("Only students have a parent link code.")
    return user.student_id, user.institution_id


def my_code(user: CurrentUser) -> dict[str, Any]:
    """The "Parent / Guardian Access" card (S-63): code, expiry, status, guardians."""
    student_id, institution = _require_student(user)
    with db().connection() as conn:
        ensure_code(conn, institution, student_id)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select c.code_secret, c.updated_at, c.expires_at, c.expires_at > now() as live,
                       case when c.window_started_at > now() - interval '1 day'
                            then c.generated_count else 0 end as used_today,
                       i.link_code_hours
                from public.student_link_codes c
                join public.institutions i on i.id = c.institution_id
                where c.student_id = %s
                """,
                (student_id,),
            )
            row = cur.fetchone()
        assert row is not None
        guardians = _guardian_count(conn, student_id)
    code = _readable(row["code_secret"]) if row["live"] else None
    return {
        "code": code,
        "status": "active" if code else "expired",
        "expires_at": row["expires_at"].isoformat(),
        "updated_at": row["updated_at"].isoformat(),
        "valid_hours": row["link_code_hours"],
        "generations_left": max(0, GENERATIONS_PER_DAY - int(row["used_today"])),
        "linked_guardians": guardians,
        "max_guardians": MAX_GUARDIANS,
    }


def regenerate(user: CurrentUser) -> dict[str, Any]:
    student_id, institution = _require_student(user)
    with db().connection() as conn:
        ensure_code(conn, institution, student_id)
        used = conn.execute(
            """
            select case when window_started_at > now() - interval '1 day'
                        then generated_count else 0 end
            from public.student_link_codes where student_id = %s for update
            """,
            (student_id,),
        ).fetchone()
        if used is not None and int(used[0]) >= GENERATIONS_PER_DAY:
            raise ApiError(
                f"You can make {GENERATIONS_PER_DAY} new codes a day. Try again tomorrow, "
                "or use the code you have.",
                code="link_code_limit",
                status_code=429,
            )
        _store_code(conn, institution, student_id, replace=True)
        audit_service.record(
            conn,
            "link_code.regenerated",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="student",
            entity_id=student_id,
        )
    return my_code(user)


# --------------------------------------------------------- parent requests


def _guardian_count(conn: psycopg.Connection, student_id: str) -> int:
    row = conn.execute(
        "select count(*) from public.student_parents where student_id = %s", (student_id,)
    ).fetchone()
    return int(row[0]) if row else 0


def find_child(
    conn: psycopg.Connection,
    institution: str,
    *,
    code: str | None = None,
    admission_no: str | None = None,
) -> str | None:
    """A student of the college by their 6-digit code or by admission (enrollment) number."""
    if code:
        row = conn.execute(
            "select student_id::text from public.student_link_codes "
            "where institution_id = %s and code_hash = %s and expires_at > now()",
            (institution, code_hash(institution, code)),
        ).fetchone()
    else:
        row = conn.execute(
            "select id::text from public.students where institution_id = %s "
            "and lower(enrollment_no) = lower(%s) and deleted_at is null and status = 'active'",
            (institution, admission_no or ""),
        ).fetchone()
    return str(row[0]) if row else None


def clean_child(item: Any, errors: Errors, field: str = "children") -> dict[str, str] | None:
    """{admission_no | code, relationship} from a form -> cleaned, or an error added."""
    item = item if isinstance(item, dict) else {}
    code = str(item.get("code") or "").strip()
    admission_no = str(item.get("admission_no") or "").strip()
    relationship = item.get("relationship")
    if not code and not admission_no:
        errors.add(field, "Enter your child's admission number.")
    elif code and not CODE_PATTERN.match(code):
        errors.add(field, "The child's code has 6 digits.")
    elif len(admission_no) > ADMISSION_NO_MAX:
        errors.add(field, "The admission number is too long.")
    elif relationship not in RELATIONSHIPS:
        errors.add(field, "Choose how you are related to your child.")
    else:
        key = f"code:{code}" if code else f"admission_no:{admission_no.lower()}"
        return {
            "code": code,
            "admission_no": admission_no,
            "relationship": str(relationship),
            "key": key,
        }
    return None


def resolve_children(
    conn: psycopg.Connection, institution: str, children: list[dict[str, str]]
) -> list[dict[str, str]]:
    """Children named on the sign-up form -> students (422 if any does not match)."""
    out: list[dict[str, str]] = []
    for item in children:
        label = item["code"] or item["admission_no"]
        student_id = find_child(
            conn, institution, code=item["code"] or None, admission_no=item["admission_no"]
        )
        if student_id is None:
            wrong = WRONG_CODE if item["code"] else WRONG_ADMISSION_NO
            raise ValidationError(details={"children": [f"{label}: {wrong}"]})
        if _guardian_count(conn, student_id) >= MAX_GUARDIANS:
            raise ValidationError(details={"children": [f"{label}: {LIMIT_MESSAGE}"]})
        if student_id not in {c["student_id"] for c in out}:
            out.append(
                {
                    "student_id": student_id,
                    "relationship": item["relationship"],
                    "method": "code" if item["code"] else "admission_no",
                }
            )
    return out


def insert_request(
    conn: psycopg.Connection,
    institution: str,
    parent_profile_id: str,
    student_id: str,
    relationship: str,
    method: str = "code",
) -> str:
    row = conn.execute(
        """
        insert into public.parent_link_requests
            (institution_id, parent_profile_id, student_id, relationship, method)
        values (%s, %s, %s, %s, %s)
        returning id::text
        """,
        (institution, parent_profile_id, student_id, relationship, method),
    ).fetchone()
    assert row is not None
    audit_service.record(
        conn,
        "link_request.submitted",
        actor_profile_id=parent_profile_id,
        actor_role="PARENT",
        institution_id=institution,
        entity_type="parent_link_request",
        entity_id=str(row[0]),
        metadata={"student_id": student_id, "relationship": relationship, "method": method},
    )
    return str(row[0])


def _check_lockout(conn: psycopg.Connection, profile_id: str) -> None:
    row = conn.execute(
        """
        select count(*) filter (where created_at > now() - interval '1 hour'),
               count(*) filter (where created_at > now() - interval '1 day')
        from public.link_code_failures where profile_id = %s
        """,
        (profile_id,),
    ).fetchone()
    hour, day = (int(row[0]), int(row[1])) if row else (0, 0)
    if day >= FAILURES_PER_DAY or hour >= FAILURES_PER_HOUR:
        later = "tomorrow" if day >= FAILURES_PER_DAY else "in an hour"
        raise ApiError(
            f"Too many wrong codes. You can try again {later}.",
            code="link_code_locked",
            status_code=429,
        )


def submit(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    """A signed-in parent adds a child by the child's code or admission number."""
    errors = Errors()
    by_number = bool(str(body.get("admission_no") or "").strip())
    field = "admission_no" if by_number else "code"
    child = clean_child(body, errors, field)
    errors.raise_if_any()
    assert child is not None
    relationship = child["relationship"]
    institution = user.institution_id
    assert institution is not None
    with db().connection() as conn:
        _check_lockout(conn, user.profile_id)
        found = find_child(
            conn, institution, code=child["code"] or None, admission_no=child["admission_no"]
        )
        if found is None:
            conn.execute(
                "insert into public.link_code_failures (profile_id) values (%s)",
                (user.profile_id,),
            )
            audit_service.record(
                conn,
                "link_request.failed",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                outcome="denied",
                metadata={"reason": f"wrong_{field}"},
            )
            conn.commit()
            raise ValidationError(
                details={field: [WRONG_ADMISSION_NO if by_number else WRONG_CODE]}
            )
        student_id = found
        if (
            user.parent_id
            and conn.execute(
                "select 1 from public.student_parents where student_id = %s and parent_id = %s",
                (student_id, user.parent_id),
            ).fetchone()
        ):
            raise ConflictError("You are already linked to this student.", code="already_linked")
        if conn.execute(
            "select 1 from public.parent_link_requests where parent_profile_id = %s "
            "and student_id = %s and status = 'pending'",
            (user.profile_id, student_id),
        ).fetchone():
            raise ConflictError(
                "You have already asked to link to this student.", code="already_requested"
            )
        if _guardian_count(conn, student_id) >= MAX_GUARDIANS:
            raise ConflictError(LIMIT_MESSAGE, code="guardian_limit")
        request_id = insert_request(
            conn,
            institution,
            user.profile_id,
            student_id,
            relationship,
            "admission_no" if by_number else "code",
        )
        from services.signup_service import notify_approvers

        notify_approvers(
            conn,
            institution,
            kind="parent_link_request",
            source_id=request_id,
            title=f"Parent link to review: {user.full_name}",
            body=f"{user.full_name} asked to be linked to a student as {relationship}. "
            "Review it under People → Sign-up requests → Parent links.",
        )
    return {"id": request_id, "status": "pending"}


def my_requests(user: CurrentUser) -> list[dict[str, Any]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select l.id::text as id, l.relationship, l.status, l.created_at, l.reviewed_at,
                   l.review_note,
                   case when l.status = 'approved' then s.full_name end as student_name,
                   case when l.status = 'approved' then s.id::text end as student_id
            from public.parent_link_requests l
            join public.students s on s.id = l.student_id
            where l.parent_profile_id = %s
            order by l.created_at desc
            """,
            (user.profile_id,),
        )
        return serialise(cur.fetchall())  # type: ignore[no-any-return]


def withdraw(user: CurrentUser, request_id: str) -> None:
    with db().connection() as conn:
        row = conn.execute(
            "update public.parent_link_requests set status = 'withdrawn' "
            "where id = %s and parent_profile_id = %s and status = 'pending' returning id",
            (request_id, user.profile_id),
        ).fetchone()
        if row is None:
            raise NotFoundError("Pending request not found.")
        audit_service.record(
            conn,
            "link_request.withdrawn",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=user.institution_id,
            entity_type="parent_link_request",
            entity_id=request_id,
        )


# --------------------------------------------------------------- admin queue

_LINK_SELECT = """
select l.id::text as id, l.relationship, l.method, l.status, l.created_at, l.reviewed_at,
       l.review_note, rv.full_name as reviewed_by_name,
       l.parent_profile_id::text as parent_profile_id,
       p.full_name as parent_name, p.email as parent_email, p.phone as parent_phone,
       p.status as parent_account_status,
       pa.id::text as parent_id,
       s.id::text as student_id, s.full_name as student_name, s.enrollment_no,
       s.profile_id::text as student_profile_id,
       c.name as course_name,
       (select count(*) from public.student_parents sp where sp.student_id = s.id)
           as guardian_count,
       count(*) over () as _total
from public.parent_link_requests l
join public.profiles p on p.id = l.parent_profile_id
left join public.parents pa on pa.profile_id = l.parent_profile_id and pa.deleted_at is null
join public.students s on s.id = l.student_id
join public.courses c on c.id = s.course_id
left join public.profiles rv on rv.id = l.reviewed_by
where l.institution_id = %(institution)s
"""


def list_links(
    user: CurrentUser, *, status: str, page: int, page_size: int
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            _LINK_SELECT
            + """
              and l.status = %(status)s
            order by l.created_at, l.id
            limit %(limit)s offset %(offset)s
            """,
            {
                "institution": institution,
                "status": status,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    total = int(rows[0]["_total"]) if rows else 0
    for row in rows:
        row["max_guardians"] = MAX_GUARDIANS
    return serialise(rows), {"page": page, "page_size": page_size, "total": total}


def _fetch_link(conn: psycopg.Connection, institution: str, request_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _LINK_SELECT + " and l.id = %(id)s",
            {"institution": institution, "id": request_id},
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Link request not found.")
    if row["status"] != "pending":
        raise ConflictError("This request has already been decided.", code="already_decided")
    conn.execute(
        "select 1 from public.parent_link_requests where id = %s for update", (request_id,)
    )
    return row


def _audit(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    action: str,
    request_id: str,
    **metadata: Any,
) -> None:
    audit_service.record(
        conn,
        action,
        actor_profile_id=user.profile_id,
        actor_role=user.role.value,
        institution_id=institution,
        entity_type="parent_link_request",
        entity_id=request_id,
        metadata=serialise(metadata) or None,
    )


def approve_link(user: CurrentUser, request_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    is_primary = bool_field(body, "is_primary", errors, default=False)
    notify_flag = bool_field(body, "receives_notifications", errors, default=True)
    errors.raise_if_any()
    from services.signup_service import notify_person

    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            row = _fetch_link(conn, institution, request_id)
            if row["parent_id"] is None or row["parent_account_status"] not in (
                "invited",
                "active",
            ):
                raise ConflictError(
                    "Approve the parent's account first.", code="account_not_approved"
                )
            if row["guardian_count"] >= MAX_GUARDIANS:
                raise ConflictError(LIMIT_MESSAGE, code="guardian_limit")
            if is_primary:
                conn.execute(
                    "update public.student_parents set is_primary = false "
                    "where student_id = %s and is_primary",
                    (row["student_id"],),
                )
            conn.execute(
                """
                insert into public.student_parents
                    (institution_id, student_id, parent_id, relationship, is_primary,
                     receives_notifications)
                values (%s, %s, %s, %s, %s, %s)
                on conflict (student_id, parent_id) do nothing
                """,
                (
                    institution,
                    row["student_id"],
                    row["parent_id"],
                    row["relationship"],
                    is_primary,
                    notify_flag,
                ),
            )
            conn.execute(
                "update public.parent_link_requests set status = 'approved', reviewed_by = %s, "
                "reviewed_at = now() where id = %s",
                (user.profile_id, request_id),
            )
            _audit(
                conn,
                user,
                institution,
                "link_request.approved",
                request_id,
                student_id=row["student_id"],
                parent_id=row["parent_id"],
                relationship=row["relationship"],
                is_primary=is_primary,
            )
            audit_service.record(
                conn,
                "student.guardian_linked",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="student",
                entity_id=row["student_id"],
                metadata={
                    "parent_id": row["parent_id"],
                    "relationship": row["relationship"],
                    "via": "link_code",
                },
            )
            notify_person(
                conn,
                institution,
                row["parent_profile_id"],
                template="link_approved",
                source_type="parent_link_request",
                source_id=request_id,
                title=f"You are now linked to {row['student_name']}",
                body=f"The college approved your link to {row['student_name']}. You can now see "
                "their attendance, results, fees and notices in EduConnect.",
                created_by=user.profile_id,
            )
            # Notices both ways (S-69): the student learns who can now see their record.
            if row["student_profile_id"]:
                notify_person(
                    conn,
                    institution,
                    row["student_profile_id"],
                    template="guardian_linked",
                    source_type="parent_link_request",
                    source_id=request_id,
                    title=f"{row['parent_name']} is now linked to you",
                    body=f"The college linked {row['parent_name']} ({row['relationship']}) to "
                    "your account. They can see your attendance, results, fees and notices. "
                    "If this is wrong, ask for their removal under Parent / Guardian Access.",
                    created_by=user.profile_id,
                )
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return {"id": request_id, "status": "approved"}


def reject_link(user: CurrentUser, request_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reason = string_field(body, "reason", errors, required=False, max_length=500)
    errors.raise_if_any()
    from services.signup_service import notify_person

    with db().connection() as conn:
        institution = institution_scope(user, conn)
        row = _fetch_link(conn, institution, request_id)
        conn.execute(
            "update public.parent_link_requests set status = 'rejected', reviewed_by = %s, "
            "reviewed_at = now(), review_note = %s where id = %s",
            (user.profile_id, reason, request_id),
        )
        _audit(
            conn,
            user,
            institution,
            "link_request.rejected",
            request_id,
            student_id=row["student_id"],
        )
        if row["parent_account_status"] in ("invited", "active"):
            notify_person(
                conn,
                institution,
                row["parent_profile_id"],
                template="link_rejected",
                source_type="parent_link_request",
                source_id=request_id,
                title="Your request to link to a student was not approved",
                body="The college did not approve your request to link to a student."
                + (f" Reason: {reason}" if reason else "")
                + " Contact the college office if you have questions.",
                created_by=user.profile_id,
            )
    return {"id": request_id, "status": "rejected"}
