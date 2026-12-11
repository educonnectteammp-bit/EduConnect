"""Read access to institutions, students, classes and family links, always scoped
to the caller (services/scope.py)."""

from __future__ import annotations

from typing import Any

from flask import current_app
from psycopg import sql
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import scope
from services.admin_common import like
from services.permissions import Role
from utils.errors import NotFoundError


def _db():  # type: ignore[no-untyped-def]
    return current_app.extensions["database"]


def _iso(row: dict[str, Any], *keys: str) -> dict[str, Any]:
    for key in keys:
        value = row.get(key)
        if value is not None and hasattr(value, "isoformat"):
            row[key] = value.isoformat()
    return row


def list_institutions(user: CurrentUser) -> list[dict[str, Any]]:
    with _db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, name, code, city, state, timezone, status
            from public.institutions
            where deleted_at is null and (%(all)s or id = %(institution)s::uuid)
            order by name
            """,
            {"all": user.role is Role.SUPER_ADMIN, "institution": user.institution_id},
        )
        return cur.fetchall()


_STUDENT_LIST = """
select s.id::text as id, s.enrollment_no, s.full_name, s.status, s.email,
       s.profile_id is not null as has_portal_access,
       s.institution_id::text as institution_id,
       c.id::text as course_id, c.name as course_name,
       e.roll_no, d.id::text as division_id, d.name as division_name,
       sem.number as semester_number,
       count(*) over () as total
from public.students s
join public.courses c on c.id = s.course_id
left join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
left join public.divisions d on d.id = e.division_id
left join public.semesters sem on sem.id = e.semester_id
where
"""


STUDENT_SORTS = {
    "name": "lower(s.full_name)",
    "enrollment_no": "s.enrollment_no",
    "course": "lower(c.name)",
    "roll_no": "d.code, e.roll_no",
    "status": "s.status",
    "created_at": "s.created_at",
}
STUDENT_STATUSES = ("active", "inactive", "suspended", "graduated", "dropped")


def list_students(
    user: CurrentUser,
    *,
    query: str | None,
    division_id: str | None,
    page: int,
    page_size: int,
    course_id: str | None = None,
    semester_id: str | None = None,
    status: str | None = None,
    sort: str = "name",
    institution_id: str | None = None,
) -> tuple[list[dict[str, Any]], int]:
    """Scoped student search. sort is a key of STUDENT_SORTS, optionally prefixed '-'.

    institution_id narrows a super administrator's (otherwise global) scope to the
    college chosen in the dashboard; it never widens anyone's scope.
    """
    predicate, params = scope.student_filter(user)
    key = sort.lstrip("-")
    direction = "desc" if sort.startswith("-") else "asc"
    order = sql.SQL(f"{STUDENT_SORTS.get(key, STUDENT_SORTS['name'])} {direction}")
    statement = (
        sql.SQL(_STUDENT_LIST)
        + predicate
        + sql.SQL(
            """
              and (%(q)s::text is null or s.full_name ilike %(q)s or s.enrollment_no ilike %(q)s
                   or s.email ilike %(q)s)
              and (%(division_id)s::uuid is null or e.division_id = %(division_id)s::uuid)
              and (%(course_id)s::uuid is null or s.course_id = %(course_id)s::uuid)
              and (%(semester_id)s::uuid is null or e.semester_id = %(semester_id)s::uuid)
              and (%(status)s::text is null or s.status = %(status)s)
              and (%(chosen_institution)s::uuid is null
                   or s.institution_id = %(chosen_institution)s::uuid)
            order by """
        )
        + order
        + sql.SQL(
            """, s.id
            limit %(limit)s offset %(offset)s
            """
        )
    )
    params.update(
        {
            "q": like(query),
            "division_id": division_id,
            "course_id": course_id,
            "semester_id": semester_id,
            "status": status,
            # Not "institution_id": the scope predicate already uses that name.
            "chosen_institution": institution_id,
            "limit": page_size,
            "offset": (page - 1) * page_size,
        }
    )
    with _db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(statement, params)
        rows = cur.fetchall()
    total = int(rows[0]["total"]) if rows else 0
    for row in rows:
        row.pop("total")
    return rows, total


def get_student(user: CurrentUser, student_id: str) -> dict[str, Any]:
    with _db().connection() as conn:
        scope.ensure_student_access(conn, user, student_id)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select s.id::text as id, s.enrollment_no, s.full_name, s.date_of_birth, s.gender,
                       s.email, s.phone, s.address, s.status, s.admission_year,
                       s.institution_id::text as institution_id,
                       jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code) as course,
                       s.profile_id is not null as has_portal_access
                from public.students s
                join public.courses c on c.id = s.course_id
                where s.id = %s
                """,
                (student_id,),
            )
            student = cur.fetchone()
            if student is None:
                raise NotFoundError("Student not found.")
            _iso(student, "date_of_birth")

            cur.execute(
                """
                select e.id::text as id, e.roll_no, e.status, e.enrolled_on,
                       d.id::text as division_id, d.name as division_name,
                       sem.number as semester_number, sem.name as semester_name,
                       ay.label as academic_year
                from public.student_enrollments e
                join public.divisions d on d.id = e.division_id
                join public.semesters sem on sem.id = e.semester_id
                join public.academic_years ay on ay.id = sem.academic_year_id
                where e.student_id = %s
                order by ay.starts_on desc, sem.number desc
                """,
                (student_id,),
            )
            student["enrollments"] = [_iso(r, "enrolled_on") for r in cur.fetchall()]

            # Guardian contact details: admins, the student and their guardians only.
            if user.role is not Role.TEACHER:
                cur.execute(
                    """
                    select pa.id::text as id, pa.full_name, pa.phone, pa.email,
                           sp.relationship, sp.is_primary, sp.receives_notifications
                    from public.student_parents sp
                    join public.parents pa on pa.id = sp.parent_id
                    where sp.student_id = %s and pa.deleted_at is null
                    order by sp.is_primary desc, pa.full_name
                    """,
                    (student_id,),
                )
                student["guardians"] = cur.fetchall()
    return student


def division_roster(user: CurrentUser, division_id: str) -> dict[str, Any]:
    with _db().connection() as conn:
        scope.ensure_division_access(conn, user, division_id)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select d.id::text as id, d.name, d.code, sem.number as semester_number,
                       c.name as course_name, ay.label as academic_year
                from public.divisions d
                join public.semesters sem on sem.id = d.semester_id
                join public.courses c on c.id = sem.course_id
                join public.academic_years ay on ay.id = sem.academic_year_id
                where d.id = %s
                """,
                (division_id,),
            )
            division = cur.fetchone()
            cur.execute(
                """
                select s.id::text as id, e.roll_no, s.full_name, s.enrollment_no, e.status
                from public.student_enrollments e
                join public.students s on s.id = e.student_id
                where e.division_id = %s and e.status <> 'withdrawn' and s.deleted_at is null
                order by e.roll_no
                """,
                (division_id,),
            )
            students = cur.fetchall()
    if division is None:
        raise NotFoundError("Class not found.")
    return {**division, "students": students}


def teacher_assignments(user: CurrentUser) -> list[dict[str, Any]]:
    with _db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select ta.id::text as id, ta.assignment_type,
                   d.id::text as division_id, d.name as division_name,
                   sem.number as semester_number, c.name as course_name,
                   ay.label as academic_year,
                   sub.id::text as subject_id, sub.code as subject_code, sub.name as subject_name,
                   (select count(*) from public.student_enrollments e
                     where e.division_id = d.id and e.status <> 'withdrawn') as student_count
            from public.teacher_assignments ta
            join public.teachers t on t.id = ta.teacher_id
            join public.divisions d on d.id = ta.division_id
            join public.semesters sem on sem.id = d.semester_id
            join public.courses c on c.id = sem.course_id
            join public.academic_years ay on ay.id = sem.academic_year_id
            left join public.subjects sub on sub.id = ta.subject_id
            where t.profile_id = %s and ta.is_active and t.deleted_at is null
            order by c.name, sem.number, d.name, ta.assignment_type, sub.code
            """,
            (user.profile_id,),
        )
        return cur.fetchall()


def parent_children(user: CurrentUser) -> list[dict[str, Any]]:
    with _db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.id::text as id, s.full_name, s.enrollment_no, s.status,
                   sp.relationship, sp.is_primary,
                   c.name as course_name, d.name as division_name,
                   sem.number as semester_number, e.roll_no
            from public.student_parents sp
            join public.parents pa on pa.id = sp.parent_id
            join public.students s on s.id = sp.student_id
            join public.courses c on c.id = s.course_id
            left join public.student_enrollments e on e.student_id = s.id and e.status = 'active'
            left join public.divisions d on d.id = e.division_id
            left join public.semesters sem on sem.id = e.semester_id
            where pa.profile_id = %s and pa.deleted_at is null and s.deleted_at is null
            order by s.full_name
            """,
            (user.profile_id,),
        )
        return cur.fetchall()
