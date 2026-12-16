"""A student chooses their class; an admin confirms (user request 2026-12-14, A-195).

Who may ask: an approved student (the route refuses pending accounts) whose email is
verified and who is in no class yet. They pick a semester of their own course, a
division of that semester and a roll number that nobody in the division has or has
asked for. Nothing reaches teachers' lists until an admin accepts: accepting (with the
admin's changes, if any) creates the student_enrollments row through the same code as
"Enroll" on the student page.

    GET    /me/class                          what the student can do now
    POST   /me/class-request                  {semester_id, division_id, roll_no}
    DELETE /me/class-request                  withdraw the pending request
    GET    /admin/class-requests              ?status=pending|approved|rejected|withdrawn
    POST   /admin/class-requests/<id>/approve {semester_id?, division_id?, roll_no?}
    POST   /admin/class-requests/<id>/reject  {reason?}
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import audit_service, notify, signup_service, student_admin_service
from services.admin_common import db, institution_scope, integrity_error
from utils.errors import ConflictError, ForbiddenError, NotFoundError
from utils.validation import Errors, choice_field, int_field, string_field, uuid_field

STATUSES = ("pending", "approved", "rejected", "withdrawn")

NOT_VERIFIED = "Verify your email first (Settings → Email Verification), then choose your class."
ALREADY_IN_CLASS = "You are already in a class. Ask the college office to change it."


# ------------------------------------------------------------------- helpers


def _student(conn: psycopg.Connection, user: CurrentUser) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.id::text as id, s.institution_id::text as institution_id,
                   s.course_id::text as course_id, s.full_name,
                   p.email_verified_at is not null as email_verified,
                   (select json_build_object(
                           'semester', se.name, 'division', d.name, 'roll_no', e.roll_no)
                      from public.student_enrollments e
                      join public.semesters se on se.id = e.semester_id
                      join public.divisions d on d.id = e.division_id
                     where e.student_id = s.id and e.status = 'active'
                     limit 1) as current_class
            from public.students s
            join public.profiles p on p.id = s.profile_id
            where s.profile_id = %s and s.deleted_at is null
            """,
            (user.profile_id,),
        )
        row = cur.fetchone()
    if row is None:
        raise ForbiddenError("Only students can choose a class.", code="not_a_student")
    return row


def _semesters(conn: psycopg.Connection, institution: str, course: str) -> list[dict[str, Any]]:
    """Semesters of the student's course in the current academic year (all years when
    the college has not marked one as current), each with its divisions."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select se.id::text as id, se.name, se.number,
                   coalesce(json_agg(json_build_object('id', d.id, 'name', d.name)
                                     order by d.name)
                            filter (where d.id is not null), '[]') as divisions
            from public.semesters se
            join public.academic_years ay on ay.id = se.academic_year_id
            left join public.divisions d on d.semester_id = se.id and d.deleted_at is null
            where se.institution_id = %(i)s and se.course_id = %(c)s
              and (ay.is_current or not exists (
                    select 1 from public.academic_years y
                    where y.institution_id = %(i)s and y.is_current))
            group by se.id, se.name, se.number
            order by se.number
            """,
            {"i": institution, "c": course},
        )
        return [r for r in cur.fetchall() if r["divisions"]]


def _pending(conn: psycopg.Connection, student_id: str) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select r.id::text as id, r.status, r.roll_no, r.created_at, r.review_note,
                   se.name as semester, d.name as division
            from public.enrollment_requests r
            join public.semesters se on se.id = r.semester_id
            join public.divisions d on d.id = r.division_id
            where r.student_id = %s
            order by r.created_at desc limit 1
            """,
            (student_id,),
        )
        row = cur.fetchone()
    if row is None:
        return None
    row["created_at"] = row["created_at"].isoformat()
    return row


def _clean(body: dict[str, Any], errors: Errors, *, required: bool = True) -> dict[str, Any]:
    values: dict[str, Any] = {}
    if required or "semester_id" in body:
        values["semester_id"] = uuid_field(body, "semester_id", errors)
    if required or "division_id" in body:
        values["division_id"] = uuid_field(body, "division_id", errors)
    if required or "roll_no" in body:
        values["roll_no"] = int_field(body, "roll_no", errors, minimum=1, maximum=9999)
    return values


def _check_choice(
    conn: psycopg.Connection,
    institution: str,
    course: str,
    values: dict[str, Any],
    *,
    exclude_request: str | None = None,
) -> None:
    """The division belongs to the semester, the semester to the student's course, and
    the roll number is free in the division (taken nor asked for by someone else)."""
    errors = Errors()
    ok = conn.execute(
        """
        select 1 from public.divisions d join public.semesters se on se.id = d.semester_id
        where d.id = %s and se.id = %s and se.course_id = %s and se.institution_id = %s
          and d.deleted_at is null
        """,
        (values["division_id"], values["semester_id"], course, institution),
    ).fetchone()
    if ok is None:
        errors.add("division_id", "Choose a division of the selected semester of your course.")
        errors.raise_if_any()
    taken = conn.execute(
        """
        select 1 from public.student_enrollments
        where division_id = %(d)s and roll_no = %(r)s
        union all
        select 1 from public.enrollment_requests
        where division_id = %(d)s and roll_no = %(r)s and status = 'pending'
          and id is distinct from %(x)s::uuid
        limit 1
        """,
        {"d": values["division_id"], "r": values["roll_no"], "x": exclude_request},
    ).fetchone()
    if taken:
        errors.add("roll_no", "This roll number is already taken in this division.")
    errors.raise_if_any()


# ------------------------------------------------------------- the student


def my_class(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        student = _student(conn, user)
        request = _pending(conn, student["id"])
        if student["current_class"]:
            state = "enrolled"
        elif request and request["status"] == "pending":
            state = "requested"
        elif not student["email_verified"]:
            state = "verify_email"
        else:
            state = "choose"
        semesters = (
            _semesters(conn, student["institution_id"], student["course_id"])
            if state == "choose"
            else []
        )
    return {
        "state": state,
        "current_class": student["current_class"],
        "request": request,
        "semesters": semesters,
    }


def submit(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    values = _clean(body, errors)
    errors.raise_if_any()
    with db().connection() as conn:
        student = _student(conn, user)
        if student["current_class"]:
            raise ConflictError(ALREADY_IN_CLASS, code="already_enrolled")
        if not student["email_verified"]:
            raise ConflictError(NOT_VERIFIED, code="email_not_verified")
        institution = student["institution_id"]
        _check_choice(conn, institution, student["course_id"], values)
        try:
            request_id = conn.execute(
                """
                insert into public.enrollment_requests
                    (institution_id, student_id, semester_id, division_id, roll_no)
                values (%s, %s, %s, %s, %s) returning id::text
                """,
                (
                    institution,
                    student["id"],
                    values["semester_id"],
                    values["division_id"],
                    values["roll_no"],
                ),
            ).fetchone()[0]
        except psycopg.errors.UniqueViolation:
            raise ConflictError(
                "You already asked for a class. Withdraw that request to choose another.",
                code="request_pending",
            ) from None
        audit_service.record(
            conn,
            "class_request.created",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="enrollment_request",
            entity_id=request_id,
        )
        name = student["full_name"]
        notify.send(
            conn,
            institution=institution,
            category="account",
            template_code="class_request",
            recipients=notify.staff(conn, signup_service._approvers(conn, institution)),
            key=lambda r: f"class_request:{request_id}:{r.key}",
            message=lambda r: (
                f"{name} chose a class",
                f"{name} asked to join a class. Open Class requests to accept or change it.",
            ),
            data=lambda r: {"kind": "class_request", "request_id": request_id},
            source_type="enrollment_request",
            source_id=request_id,
            created_by=None,
        )
        request = _pending(conn, student["id"])
    return {"id": request_id, "state": "requested", "request": request}


def withdraw(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        student = _student(conn, user)
        row = conn.execute(
            """
            update public.enrollment_requests
            set status = 'withdrawn', reviewed_at = now()
            where student_id = %s and status = 'pending' returning id::text
            """,
            (student["id"],),
        ).fetchone()
        if row is None:
            raise NotFoundError("You have no class request waiting.")
        audit_service.record(
            conn,
            "class_request.withdrawn",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=student["institution_id"],
            entity_type="enrollment_request",
            entity_id=row[0],
        )
    return {"id": row[0], "status": "withdrawn"}


# ------------------------------------------------------------------ admins

_SELECT = """
select r.id::text as id, r.status, r.roll_no, r.created_at, r.reviewed_at, r.review_note,
       r.semester_id::text as semester_id, r.division_id::text as division_id,
       se.name as semester, d.name as division,
       s.id::text as student_id, s.full_name, s.enrollment_no,
       c.id::text as course_id, c.name as course,
       rv.full_name as reviewed_by_name
from public.enrollment_requests r
join public.students s on s.id = r.student_id
join public.courses c on c.id = s.course_id
join public.semesters se on se.id = r.semester_id
join public.divisions d on d.id = r.division_id
left join public.profiles rv on rv.id = r.reviewed_by
"""


def _shape(row: dict[str, Any]) -> dict[str, Any]:
    for key in ("created_at", "reviewed_at"):
        row[key] = row[key].isoformat() if row[key] else None
    return row


def list_requests(user: CurrentUser, status: str | None) -> list[dict[str, Any]]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                _SELECT + " where r.institution_id = %s and (%s::text is null or r.status = %s)"
                " order by r.created_at desc limit 200",
                (institution, status, status),
            )
            return [_shape(r) for r in cur.fetchall()]


def _fetch(conn: psycopg.Connection, institution: str, request_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _SELECT + " where r.id = %s and r.institution_id = %s for update of r",
            (request_id, institution),
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Class request not found.")
    if row["status"] != "pending":
        raise ConflictError("This request has already been decided.", code="already_decided")
    return row


def _tell_student(
    conn: psycopg.Connection,
    institution: str,
    student_id: str,
    request_id: str,
    template: str,
    title: str,
    body: str,
    user: CurrentUser,
) -> None:
    profile = conn.execute(
        "select profile_id::text from public.students where id = %s", (student_id,)
    ).fetchone()
    if profile and profile[0]:
        signup_service.notify_person(
            conn,
            institution,
            profile[0],
            template=template,
            source_type="enrollment_request",
            source_id=request_id,
            title=title,
            body=body,
            created_by=user.profile_id,
        )


def approve(user: CurrentUser, request_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    changes = _clean(body, errors, required=False)
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            row = _fetch(conn, institution, request_id)
            values = {
                "semester_id": changes.get("semester_id", row["semester_id"]),
                "division_id": changes.get("division_id", row["division_id"]),
                "roll_no": changes.get("roll_no", row["roll_no"]),
            }
            _check_choice(conn, institution, row["course_id"], values, exclude_request=request_id)
            enrollment_id = student_admin_service._insert_enrollment(
                conn, institution, row["student_id"], values
            )
            conn.execute(
                """
                update public.enrollment_requests
                set status = 'approved', enrollment_id = %s, reviewed_by = %s,
                    reviewed_at = now(), semester_id = %s, division_id = %s, roll_no = %s
                where id = %s
                """,
                (
                    enrollment_id,
                    user.profile_id,
                    values["semester_id"],
                    values["division_id"],
                    values["roll_no"],
                    request_id,
                ),
            )
            audit_service.record(
                conn,
                "class_request.approved",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="enrollment_request",
                entity_id=request_id,
                metadata={"changed": sorted(k for k in changes if changes[k] != row[k])},
            )
            names = conn.execute(
                "select se.name, d.name from public.divisions d "
                "join public.semesters se on se.id = d.semester_id where d.id = %s",
                (values["division_id"],),
            ).fetchone()
            _tell_student(
                conn,
                institution,
                row["student_id"],
                request_id,
                "class_request_approved",
                "Your class is confirmed",
                f"You are now in {names[0]}, division {names[1]}, roll number {values['roll_no']}.",
                user,
            )
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return {"id": request_id, "status": "approved", "enrollment_id": enrollment_id}


def reject(user: CurrentUser, request_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    reason = string_field(body, "reason", errors, required=False, max_length=500)
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        row = _fetch(conn, institution, request_id)
        conn.execute(
            """
            update public.enrollment_requests
            set status = 'rejected', review_note = %s, reviewed_by = %s, reviewed_at = now()
            where id = %s
            """,
            (reason, user.profile_id, request_id),
        )
        audit_service.record(
            conn,
            "class_request.rejected",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="enrollment_request",
            entity_id=request_id,
        )
        _tell_student(
            conn,
            institution,
            row["student_id"],
            request_id,
            "class_request_rejected",
            "Choose your class again",
            "The college did not accept the class you chose."
            + (f" {reason}" if reason else "")
            + " Open Settings to choose again, or ask the college office.",
            user,
        )
    return {"id": request_id, "status": "rejected"}


def parse_status(value: str | None) -> str | None:
    if not value:
        return None
    errors = Errors()
    status = choice_field({"status": value}, "status", STATUSES, errors)
    errors.raise_if_any()
    return status
