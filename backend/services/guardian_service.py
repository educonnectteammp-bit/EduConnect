"""A student's linked guardians and requests to remove one (S-70, A-206).

* A student sees who is linked to them: name, relationship, since when, whether the
  guardian gets messages. Contact details stay with the college.
* A student can ask the college to remove a guardian, with a reason. One waiting
  request per guardian; the student can withdraw it.
* The office (sign-up approvers) approves, which removes the link in the same
  transaction, or declines with a note. The student is told either way. The guardian
  is not told by EduConnect (A-206): the office decides how to handle it.
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg import errors as pg_errors
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import db, institution_scope, serialise
from utils.errors import ConflictError, NotFoundError
from utils.validation import Errors, string_field

STATUSES = ("pending", "approved", "rejected", "cancelled")
REASON_MAX = 500


def _require_student(user: CurrentUser) -> tuple[str, str]:
    if user.student_id is None or user.institution_id is None:
        raise NotFoundError("Only students have linked guardians.")
    return user.student_id, user.institution_id


def my_guardians(user: CurrentUser) -> dict[str, Any]:
    student_id, _ = _require_student(user)
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select p.id::text as parent_id, p.full_name as name, sp.relationship,
                   sp.is_primary, sp.receives_notifications, sp.created_at as linked_at,
                   (p.profile_id is not null) as has_login,
                   r.id::text as removal_request_id, r.created_at as removal_requested_at
            from public.student_parents sp
            join public.parents p on p.id = sp.parent_id and p.deleted_at is null
            left join public.guardian_removal_requests r
                   on r.student_id = sp.student_id and r.parent_id = sp.parent_id
                  and r.status = 'pending'
            where sp.student_id = %s
            order by sp.is_primary desc, sp.created_at, p.full_name
            """,
            (student_id,),
        )
        guardians = cur.fetchall()
        cur.execute(
            """
            select r.id::text as id, r.parent_id::text as parent_id, p.full_name as name,
                   r.reason, r.status, r.created_at, r.decided_at, r.decision_note
            from public.guardian_removal_requests r
            join public.parents p on p.id = r.parent_id
            where r.student_id = %s
            order by r.created_at desc
            limit 20
            """,
            (student_id,),
        )
        requests = cur.fetchall()
    return serialise({"guardians": guardians, "removal_requests": requests})


def request_removal(user: CurrentUser, parent_id: str, body: dict[str, Any]) -> dict[str, Any]:
    student_id, institution = _require_student(user)
    errors = Errors()
    reason = string_field(body, "reason", errors, max_length=REASON_MAX, required=True)
    errors.raise_if_any()
    with db().connection() as conn:
        linked = conn.execute(
            """
            select p.full_name from public.student_parents sp
            join public.parents p on p.id = sp.parent_id
            where sp.student_id = %s and sp.parent_id = %s
            """,
            (student_id, parent_id),
        ).fetchone()
        if linked is None:
            raise NotFoundError("This guardian is not linked to you.")
        try:
            with conn.transaction():
                row = conn.execute(
                    """
                    insert into public.guardian_removal_requests
                        (institution_id, student_id, parent_id, reason, requested_by)
                    values (%s, %s, %s, %s, %s)
                    returning id::text
                    """,
                    (institution, student_id, parent_id, reason, user.profile_id),
                ).fetchone()
        except pg_errors.UniqueViolation:
            raise ConflictError(
                "You have already asked to remove this guardian. The college will decide."
            ) from None
        assert row is not None
        request_id = str(row[0])
        audit_service.record(
            conn,
            "student.guardian_removal_requested",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="student",
            entity_id=student_id,
            metadata={"parent_id": parent_id, "request_id": request_id},
        )
        from services.signup_service import notify_approvers

        notify_approvers(
            conn,
            institution,
            kind="guardian_removal_request",
            source_id=request_id,
            title=f"Guardian removal to review: {user.full_name}",
            body=f"{user.full_name} asked the college to remove {linked[0]} as their "
            "guardian. Review it under People → Sign-up requests → Guardian removals.",
        )
    return my_guardians(user)


def withdraw_removal(user: CurrentUser, request_id: str) -> dict[str, Any]:
    student_id, institution = _require_student(user)
    with db().connection() as conn:
        updated = conn.execute(
            """
            update public.guardian_removal_requests set status = 'cancelled'
            where id = %s and student_id = %s and status = 'pending'
            """,
            (request_id, student_id),
        ).rowcount
        if not updated:
            raise NotFoundError("There is no waiting request to withdraw.")
        audit_service.record(
            conn,
            "student.guardian_removal_withdrawn",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="guardian_removal_request",
            entity_id=request_id,
        )
    return my_guardians(user)


# --------------------------------------------------------------------- the office

_SELECT = """
select r.id::text as id, r.status, r.reason, r.created_at, r.decided_at, r.decision_note,
       dv.full_name as decided_by_name,
       s.id::text as student_id, s.full_name as student_name, s.enrollment_no,
       s.profile_id::text as student_profile_id,
       p.id::text as parent_id, p.full_name as parent_name, sp.relationship,
       (sp.id is not null) as still_linked,
       count(*) over () as _total
from public.guardian_removal_requests r
join public.students s on s.id = r.student_id
join public.parents p on p.id = r.parent_id
left join public.student_parents sp on sp.student_id = r.student_id and sp.parent_id = r.parent_id
left join public.profiles dv on dv.id = r.decided_by
where r.institution_id = %(institution)s
"""


def list_removals(
    user: CurrentUser, *, status: str, page: int, page_size: int
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            _SELECT
            + """
              and r.status = %(status)s
            order by r.created_at, r.id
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
        row.pop("_total", None)
        row.pop("student_profile_id", None)
    return serialise(rows), {"page": page, "page_size": page_size, "total": total}


def _load(conn: psycopg.Connection, institution: str, request_id: str) -> dict[str, Any]:
    conn.execute(  # lock the request: two admins deciding at once get one answer
        "select 1 from public.guardian_removal_requests where id = %s for update",
        (request_id,),
    )
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _SELECT + " and r.id = %(id)s",
            {"institution": institution, "id": request_id},
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Request not found.")
    if row["status"] != "pending":
        raise ConflictError("This request has already been decided or withdrawn.")
    return row


def decide(user: CurrentUser, request_id: str, approve: bool, body: dict[str, Any]) -> dict:
    errors = Errors()
    note = string_field(body, "note", errors, max_length=REASON_MAX, required=False)
    errors.raise_if_any()
    from services.signup_service import notify_person

    with db().connection() as conn:
        institution = institution_scope(user, conn)
        row = _load(conn, institution, request_id)
        if approve:
            conn.execute(
                "delete from public.student_parents where student_id = %s and parent_id = %s",
                (row["student_id"], row["parent_id"]),
            )
        conn.execute(
            """
            update public.guardian_removal_requests
            set status = %s, decided_by = %s, decided_at = now(), decision_note = %s
            where id = %s
            """,
            ("approved" if approve else "rejected", user.profile_id, note, request_id),
        )
        audit_service.record(
            conn,
            "student.guardian_removed" if approve else "student.guardian_removal_rejected",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="student",
            entity_id=row["student_id"],
            metadata={
                "parent_id": row["parent_id"],
                "relationship": row["relationship"],
                "request_id": request_id,
            },
        )
        if row["student_profile_id"]:
            name = row["parent_name"]
            notify_person(
                conn,
                institution,
                row["student_profile_id"],
                template="guardian_removal_decided",
                source_type="guardian_removal_request",
                source_id=request_id,
                title=(f"{name} is no longer linked to you" if approve else "Guardian not removed"),
                body=(
                    f"The college removed {name} as your guardian. They can no longer see "
                    "your record in EduConnect."
                    if approve
                    else f"The college kept {name} as your guardian."
                )
                + (f" Note from the office: {note}" if note else ""),
                created_by=user.profile_id,
            )
    return {"id": request_id, "status": "approved" if approve else "rejected"}
