"""Record-level access (scope) rules, enforced by the API on every request.

    SUPER_ADMIN    everything
    COLLEGE_ADMIN  records of their own institution
    TEACHER        students enrolled in divisions they are actively assigned to;
                   subject data only for subjects they teach there (class teachers
                   see every subject of their division)
    STUDENT        their own student record
    PARENT         students linked to them in student_parents

Out-of-scope records answer 404, exactly like records that do not exist, so the API
never confirms that someone else's record exists.

These mirror the RLS helper functions in migration 0012 (defence in depth for direct
database access). Keep both in step.
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg import sql

from models.auth import CurrentUser
from services.permissions import Role
from utils.errors import NotFoundError

# SQL predicates over a students row aliased "s"; parameters are passed by name.
_TEACHER_STUDENTS = """
    exists (
        select 1
        from public.student_enrollments e
        join public.teacher_assignments ta
          on ta.division_id = e.division_id and ta.is_active
        join public.teachers t on t.id = ta.teacher_id
        where e.student_id = s.id
          and e.status <> 'withdrawn'
          and t.profile_id = %(profile_id)s
          and t.status = 'active' and t.deleted_at is null
    )
"""
_OWN_STUDENT = "s.profile_id = %(profile_id)s"
_PARENT_STUDENTS = """
    exists (
        select 1
        from public.student_parents sp
        join public.parents pa on pa.id = sp.parent_id
        where sp.student_id = s.id
          and pa.profile_id = %(profile_id)s
          and pa.deleted_at is null
    )
"""


def student_filter(user: CurrentUser) -> tuple[sql.Composable, dict[str, Any]]:
    """A WHERE predicate limiting a `public.students s` query to the caller's scope."""
    params: dict[str, Any] = {"profile_id": user.profile_id, "institution_id": user.institution_id}
    if user.role is Role.SUPER_ADMIN:
        predicate = "s.deleted_at is null"
    elif user.role is Role.COLLEGE_ADMIN:
        predicate = "s.deleted_at is null and s.institution_id = %(institution_id)s"
    elif user.role is Role.TEACHER:
        predicate = (
            "s.deleted_at is null and s.institution_id = %(institution_id)s "
            f"and {_TEACHER_STUDENTS}"
        )
    elif user.role is Role.STUDENT:
        predicate = f"s.deleted_at is null and {_OWN_STUDENT}"
    elif user.role is Role.PARENT:
        predicate = (
            f"s.deleted_at is null and s.institution_id = %(institution_id)s and {_PARENT_STUDENTS}"
        )
    else:  # pragma: no cover - every role is handled above
        predicate = "false"
    return sql.SQL(predicate), params


def can_access_student(conn: psycopg.Connection, user: CurrentUser, student_id: str) -> bool:
    predicate, params = student_filter(user)
    query = sql.SQL(
        "select exists (select 1 from public.students s where s.id = %(student_id)s and "
    )
    query = query + predicate + sql.SQL(")")
    row = conn.execute(query, {**params, "student_id": student_id}).fetchone()
    return bool(row and row[0])


def ensure_student_access(conn: psycopg.Connection, user: CurrentUser, student_id: str) -> None:
    if not can_access_student(conn, user, student_id):
        raise NotFoundError("Student not found.")


def can_access_division(
    conn: psycopg.Connection,
    user: CurrentUser,
    division_id: str,
    subject_id: str | None = None,
) -> bool:
    """Staff access to a division (class).

    With subject_id, a teacher must teach that subject in the division or be its
    class teacher (e.g. marking attendance or entering marks for a subject).
    Students and parents never get division-level (roster) access.
    """
    if user.role is Role.SUPER_ADMIN:
        query = "select exists (select 1 from public.divisions d where d.id = %(division_id)s)"
    elif user.role is Role.COLLEGE_ADMIN:
        query = """
            select exists (
                select 1 from public.divisions d
                where d.id = %(division_id)s and d.institution_id = %(institution_id)s
            )
        """
    elif user.role is Role.TEACHER:
        query = """
            select exists (
                select 1
                from public.teacher_assignments ta
                join public.teachers t on t.id = ta.teacher_id
                where ta.division_id = %(division_id)s
                  and ta.is_active
                  and t.profile_id = %(profile_id)s
                  and t.status = 'active' and t.deleted_at is null
                  and (%(subject_id)s::uuid is null
                       or ta.assignment_type = 'class_teacher'
                       or ta.subject_id = %(subject_id)s::uuid)
            )
        """
    else:
        return False
    row = conn.execute(
        query,
        {
            "division_id": division_id,
            "institution_id": user.institution_id,
            "profile_id": user.profile_id,
            "subject_id": subject_id,
        },
    ).fetchone()
    return bool(row and row[0])


def ensure_division_access(
    conn: psycopg.Connection,
    user: CurrentUser,
    division_id: str,
    subject_id: str | None = None,
) -> None:
    if not can_access_division(conn, user, division_id, subject_id):
        raise NotFoundError("Class not found.")


def ensure_institution_access(user: CurrentUser, institution_id: str) -> None:
    if user.role is Role.SUPER_ADMIN:
        return
    if user.institution_id != institution_id:
        raise NotFoundError("Institution not found.")
