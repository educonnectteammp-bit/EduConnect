"""Teacher records, their login accounts and their teaching assignments.

A teacher always has a login (profiles row, role TEACHER). Creating a teacher
provisions the login and emails a set-password link (accounts_service). Activating
and deactivating goes through user administration (the login and the teacher record
change together). Assignments decide which classes a teacher can see (scope.py), so
they are never edited in place: an assignment is ended (history kept) and a new one
created.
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
    choice_field,
    date_field,
    email_field,
    identifier_field,
    phone_field,
    string_field,
    uuid_field,
)

_TEACHER_SELECT = """
select t.id::text as id, t.employee_no, t.designation, t.qualification, t.joined_on,
       t.status, t.department_id::text as department_id, d.name as department_name,
       p.id::text as profile_id, p.full_name, p.email, p.phone,
       p.status as account_status, p.last_login_at, t.created_at,
       (select count(*) from public.teacher_assignments ta
         where ta.teacher_id = t.id and ta.is_active) as assignment_count,
       count(*) over () as _total
from public.teachers t
join public.profiles p on p.id = t.profile_id
left join public.departments d on d.id = t.department_id
where t.institution_id = %(institution)s and t.deleted_at is null
"""

SORTS = {
    "name": "lower(p.full_name)",
    "employee_no": "t.employee_no",
    "department": "lower(d.name)",
    "joined_on": "t.joined_on",
    "status": "p.status",
}


def list_teachers(
    user: CurrentUser,
    *,
    query: str | None,
    department_id: str | None,
    status: str | None,
    page: int,
    page_size: int,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    order = sort_clause(SORTS, "name")
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(
            _TEACHER_SELECT
            + """
              and (%(q)s::text is null or p.full_name ilike %(q)s or p.email ilike %(q)s
                   or t.employee_no ilike %(q)s)
              and (%(department)s::uuid is null or t.department_id = %(department)s::uuid)
              and (%(status)s::text is null or p.status = %(status)s)
            order by """
            + order.as_string(conn)
            + ", t.id limit %(limit)s offset %(offset)s",
            {
                "institution": institution,
                "q": like(query),
                "department": department_id,
                "status": status,
                "limit": page_size,
                "offset": (page - 1) * page_size,
            },
        )
        rows = cur.fetchall()
    return [serialise(r) for r in rows], page_meta(page, page_size, rows)


def _assignments(
    conn: psycopg.Connection, where: str, params: dict[str, Any]
) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select ta.id::text as id, ta.assignment_type, ta.is_active, ta.starts_on, ta.ends_on,
                   ta.created_at,
                   ta.teacher_id::text as teacher_id, tp.full_name as teacher_name,
                   t.employee_no,
                   d.id::text as division_id, d.name as division_name, d.code as division_code,
                   sem.id::text as semester_id, sem.number as semester_number,
                   c.name as course_name, ay.label as academic_year,
                   sub.id::text as subject_id, sub.code as subject_code,
                   sub.name as subject_name
            from public.teacher_assignments ta
            join public.teachers t on t.id = ta.teacher_id
            join public.profiles tp on tp.id = t.profile_id
            join public.divisions d on d.id = ta.division_id
            join public.semesters sem on sem.id = d.semester_id
            join public.courses c on c.id = sem.course_id
            join public.academic_years ay on ay.id = sem.academic_year_id
            left join public.subjects sub on sub.id = ta.subject_id
            where ta.institution_id = %(institution)s and """  # noqa: S608 - fixed fragments
            + where
            + """
            order by ta.is_active desc, ay.starts_on desc, d.code, ta.assignment_type,
                     sub.code nulls first
            """,
            params,
        )
        return [serialise(r) for r in cur.fetchall()]


def _fetch_teacher(conn: psycopg.Connection, institution: str, teacher_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _TEACHER_SELECT + " and t.id = %(id)s", {"institution": institution, "id": teacher_id}
        )
        row = cur.fetchone()
    if row is None:
        raise NotFoundError("Teacher not found.")
    return row


def get_teacher(user: CurrentUser, teacher_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        teacher = serialise(_fetch_teacher(conn, institution, teacher_id))
        teacher["assignments"] = _assignments(
            conn, "ta.teacher_id = %(teacher)s", {"institution": institution, "teacher": teacher_id}
        )
        grants = conn.execute(
            "select permission from public.profile_permissions where profile_id = %s "
            "order by permission",
            (teacher["profile_id"],),
        ).fetchall()
        teacher["granted_permissions"] = [g[0] for g in grants]
    return teacher


def _clean(body: dict[str, Any], *, partial: bool) -> dict[str, Any]:
    errors = Errors()
    values: dict[str, Any] = {}

    def want(name: str) -> bool:
        return not partial or name in body

    if want("full_name"):
        values["full_name"] = string_field(body, "full_name", errors, max_length=200)
    if want("email"):
        values["email"] = email_field(body, "email", errors)
    if want("phone"):
        values["phone"] = phone_field(body, "phone", errors, required=False)
    if want("employee_no"):
        values["employee_no"] = identifier_field(body, "employee_no", errors)
    if want("department_id"):
        values["department_id"] = uuid_field(body, "department_id", errors, required=False)
    if want("designation"):
        values["designation"] = string_field(
            body, "designation", errors, required=False, max_length=100
        )
    if want("qualification"):
        values["qualification"] = string_field(
            body, "qualification", errors, required=False, max_length=200
        )
    if want("joined_on"):
        values["joined_on"] = date_field(body, "joined_on", errors, required=False)
    errors.raise_if_any()
    return values


def _check_department(
    conn: psycopg.Connection, institution: str, department_id: str | None
) -> None:
    if department_id is None:
        return
    row = conn.execute(
        "select 1 from public.departments where id = %s and institution_id = %s "
        "and deleted_at is null",
        (department_id, institution),
    ).fetchone()
    if row is None:
        errors = Errors()
        errors.add("department_id", "Choose an existing department.")
        errors.raise_if_any()


def _check_employee_no(
    conn: psycopg.Connection, institution: str, employee_no: str, exclude: str | None
) -> None:
    row = conn.execute(
        "select deleted_at is not null from public.teachers "
        "where institution_id = %s and lower(employee_no) = lower(%s) "
        "and (%s::uuid is null or id <> %s::uuid)",
        (institution, employee_no, exclude, exclude),
    ).fetchone()
    if row is not None:
        message = (
            "This employee number belonged to a removed teacher and cannot be reused."
            if row[0]
            else "Another teacher already has this employee number."
        )
        raise ConflictError(message, code="duplicate", details={"employee_no": [message]})


def create_teacher(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    values = _clean(body, partial=False)
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        _check_department(conn, institution, values["department_id"])
        _check_employee_no(conn, institution, values["employee_no"], None)
        accounts_service.ensure_email_free(conn, values["email"])

    login = accounts_service.provision_login(values["email"])
    try:
        with db().connection() as conn:
            profile_id = accounts_service.insert_profile(
                conn,
                login,
                role=Role.TEACHER,
                institution_id=institution,
                full_name=values["full_name"],
                phone=values["phone"],
            )
            row = conn.execute(
                """
                insert into public.teachers
                    (institution_id, profile_id, department_id, employee_no, designation,
                     qualification, joined_on)
                values (%s, %s, %s, %s, %s, %s, %s)
                returning id::text
                """,
                (
                    institution,
                    profile_id,
                    values["department_id"],
                    values["employee_no"],
                    values["designation"],
                    values["qualification"],
                    values["joined_on"],
                ),
            ).fetchone()
            assert row is not None
            teacher_id = row[0]
            audit_service.record(
                conn,
                "teacher.created",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="teacher",
                entity_id=teacher_id,
                metadata={"employee_no": values["employee_no"], "email": values["email"]},
            )
    except psycopg.IntegrityError as exc:
        accounts_service.undo_login(login)
        raise integrity_error(exc) from exc
    except Exception:
        accounts_service.undo_login(login)
        raise

    invite_sent = accounts_service.send_invite(values["email"], Role.TEACHER)
    teacher = get_teacher(user, teacher_id)
    teacher["invite_sent"] = invite_sent
    return teacher


def update_teacher(user: CurrentUser, teacher_id: str, body: dict[str, Any]) -> dict[str, Any]:
    values = _clean(body, partial=True)
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            existing = _fetch_teacher(conn, institution, teacher_id)
            if "department_id" in values:
                _check_department(conn, institution, values["department_id"])
            if values.get("employee_no") and values["employee_no"] != existing["employee_no"]:
                _check_employee_no(conn, institution, values["employee_no"], teacher_id)
            profile_changes = {k: values[k] for k in ("full_name", "phone") if k in values}
            teacher_changes = {
                k: values[k]
                for k in (
                    "employee_no",
                    "department_id",
                    "designation",
                    "qualification",
                    "joined_on",
                )
                if k in values
            }
            if profile_changes:
                sets = ", ".join(f"{k} = %({k})s" for k in profile_changes)
                conn.execute(
                    f"update public.profiles set {sets} where id = %(id)s",  # noqa: S608 - fixed keys
                    {**profile_changes, "id": existing["profile_id"]},
                )
            if teacher_changes:
                sets = ", ".join(f"{k} = %({k})s" for k in teacher_changes)
                conn.execute(
                    f"update public.teachers set {sets} where id = %(id)s",  # noqa: S608 - fixed keys
                    {**teacher_changes, "id": teacher_id},
                )
            changed = {
                k: {"from": serialise(existing.get(k)), "to": serialise(v)}
                for k, v in {**profile_changes, **teacher_changes}.items()
                if serialise(existing.get(k)) != serialise(v)
            }
            if "email" in values and existing["profile_id"]:
                # The login follows (A-196); the provider may still refuse (rolls back).
                accounts_service.change_login_email(
                    conn,
                    existing["profile_id"],
                    values["email"],
                    actor_profile_id=user.profile_id,
                    actor_role=user.role.value,
                    institution_id=institution,
                )
            if changed:
                audit_service.record(
                    conn,
                    "teacher.updated",
                    actor_profile_id=user.profile_id,
                    actor_role=user.role.value,
                    institution_id=institution,
                    entity_type="teacher",
                    entity_id=teacher_id,
                    metadata={"changes": changed},
                )
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc
    return get_teacher(user, teacher_id)


def resend_invite(user: CurrentUser, teacher_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        teacher = _fetch_teacher(conn, institution, teacher_id)
        if teacher["account_status"] != "invited":
            raise ConflictError(
                "This teacher has already signed in. They can use 'Forgot password' instead.",
                code="already_active",
            )
        audit_service.record(
            conn,
            "teacher.invite_resent",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="teacher",
            entity_id=teacher_id,
        )
    return {"invite_sent": accounts_service.send_invite(teacher["email"], Role.TEACHER)}


# ---------------------------------------------------------------- assignments

ASSIGNMENT_TYPES = ("subject", "class_teacher")


def list_assignments(
    user: CurrentUser,
    *,
    teacher_id: str | None,
    division_id: str | None,
    semester_id: str | None,
    active: bool | None,
) -> list[dict[str, Any]]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        return _assignments(
            conn,
            """
            (%(teacher)s::uuid is null or ta.teacher_id = %(teacher)s::uuid)
            and (%(division)s::uuid is null or ta.division_id = %(division)s::uuid)
            and (%(semester)s::uuid is null or d.semester_id = %(semester)s::uuid)
            and (%(active)s::boolean is null or ta.is_active = %(active)s::boolean)
            """,
            {
                "institution": institution,
                "teacher": teacher_id,
                "division": division_id,
                "semester": semester_id,
                "active": active,
            },
        )


def create_assignment(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    teacher_id = uuid_field(body, "teacher_id", errors)
    division_id = uuid_field(body, "division_id", errors)
    kind = choice_field(body, "assignment_type", ASSIGNMENT_TYPES, errors, default="subject")
    subject_id = uuid_field(body, "subject_id", errors, required=kind == "subject")
    starts_on = date_field(body, "starts_on", errors, required=False)
    if kind == "class_teacher" and body.get("subject_id"):
        errors.add("subject_id", "A class teacher assignment has no subject.")
    errors.raise_if_any()
    try:
        with db().connection() as conn:
            institution = institution_scope(user, conn)
            checks = (
                (
                    "teacher_id",
                    "select status from public.teachers "
                    "where id = %s and institution_id = %s and deleted_at is null",
                    teacher_id,
                ),
                (
                    "division_id",
                    "select 'ok' from public.divisions "
                    "where id = %s and institution_id = %s and deleted_at is null",
                    division_id,
                ),
            )
            for field, query, value in checks:
                row = conn.execute(query, (value, institution)).fetchone()  # type: ignore[arg-type]
                if row is None:
                    errors.add(field, "Choose an existing record.")
                elif field == "teacher_id" and row[0] != "active":
                    errors.add(field, "This teacher is deactivated.")
            if subject_id:
                row = conn.execute(
                    "select 1 from public.subjects where id = %s and institution_id = %s "
                    "and deleted_at is null",
                    (subject_id, institution),
                ).fetchone()
                if row is None:
                    errors.add("subject_id", "Choose an existing subject.")
            errors.raise_if_any()
            row = conn.execute(
                """
                insert into public.teacher_assignments
                    (institution_id, teacher_id, division_id, subject_id, assignment_type,
                     starts_on)
                values (%s, %s, %s, %s, %s, coalesce(%s::date, current_date))
                returning id::text
                """,
                (institution, teacher_id, division_id, subject_id, kind, starts_on),
            ).fetchone()
            assert row is not None
            assignment_id = row[0]
            audit_service.record(
                conn,
                "teacher_assignment.created",
                actor_profile_id=user.profile_id,
                actor_role=user.role.value,
                institution_id=institution,
                entity_type="teacher_assignment",
                entity_id=assignment_id,
                metadata={
                    "teacher_id": teacher_id,
                    "division_id": division_id,
                    "subject_id": subject_id,
                    "assignment_type": kind,
                },
            )
            return _assignments(
                conn, "ta.id = %(id)s", {"institution": institution, "id": assignment_id}
            )[0]
    except psycopg.IntegrityError as exc:
        raise integrity_error(exc) from exc


def end_assignment(user: CurrentUser, assignment_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        row = conn.execute(
            """
            update public.teacher_assignments
            set is_active = false,
                ends_on = greatest(current_date, coalesce(starts_on, current_date))
            where id = %s and institution_id = %s and is_active
            returning id::text
            """,
            (assignment_id, institution),
        ).fetchone()
        if row is None:
            exists = conn.execute(
                "select 1 from public.teacher_assignments where id = %s and institution_id = %s",
                (assignment_id, institution),
            ).fetchone()
            if exists is None:
                raise NotFoundError("Assignment not found.")
            raise ConflictError("This assignment has already ended.", code="already_ended")
        audit_service.record(
            conn,
            "teacher_assignment.ended",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution,
            entity_type="teacher_assignment",
            entity_id=assignment_id,
        )
        return _assignments(
            conn, "ta.id = %(id)s", {"institution": institution, "id": assignment_id}
        )[0]
