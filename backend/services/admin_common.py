"""Helpers shared by the administration services.

* institution_scope(): which institution an admin request acts on. A college admin
  always acts on their own institution. A super admin belongs to none, so they name
  one with the X-Institution-ID header (the staff app's institution switcher).
* sort_clause(): ?sort=name / ?sort=-name, mapped through an allow-list so user input
  never reaches SQL.
* integrity_error(): turns unique/foreign-key/check violations into 409/422 errors with
  per-field messages the forms can show next to the right input.
* serialise(): dates, times and decimals to JSON-friendly values.
"""

from __future__ import annotations

import uuid
from collections.abc import Mapping
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any

import psycopg
from flask import current_app, request
from psycopg import errors as pg_errors
from psycopg import sql

from middleware.cors import INSTITUTION_HEADER
from models.auth import CurrentUser
from utils.errors import ApiError, ConflictError, NotFoundError, ValidationError


def db():  # type: ignore[no-untyped-def]
    return current_app.extensions["database"]


def institution_scope(user: CurrentUser, conn: psycopg.Connection | None = None) -> str:
    """The institution this admin request acts on (404 for anything else)."""
    if not user.is_super_admin:
        if user.institution_id is None:  # pragma: no cover - guaranteed by the schema
            raise NotFoundError("Institution not found.")
        return user.institution_id
    raw = request.headers.get(INSTITUTION_HEADER) or request.args.get("institution_id")
    if not raw:
        raise ValidationError(
            "Choose an institution first.",
            code="institution_required",
            details={"institution_id": ["Choose an institution first."]},
        )
    try:
        institution_id = str(uuid.UUID(raw))
    except ValueError as exc:
        raise NotFoundError("Institution not found.") from exc

    def _exists(c: psycopg.Connection) -> bool:
        row = c.execute(
            "select 1 from public.institutions where id = %s and deleted_at is null",
            (institution_id,),
        ).fetchone()
        return row is not None

    if conn is not None:
        found = _exists(conn)
    else:
        with db().connection() as own:
            found = _exists(own)
    if not found:
        raise NotFoundError("Institution not found.")
    return institution_id


def optional_institution_scope(user: CurrentUser) -> str | None:
    """Super admin: the chosen institution if one was sent, else None (all of them).

    Everyone else gets None: their own scope rules already limit them to one college.
    """
    if not user.is_super_admin:
        return None
    if not (request.headers.get(INSTITUTION_HEADER) or request.args.get("institution_id")):
        return None
    return institution_scope(user)


def sort_clause(allowed: Mapping[str, str], default: str) -> sql.Composable:
    """ORDER BY from ?sort=key or ?sort=-key; keys map to trusted SQL expressions."""
    raw = (request.args.get("sort") or default).strip()
    descending = raw.startswith("-")
    key = raw.lstrip("-")
    if key not in allowed:
        raise ValidationError(details={"sort": [f"Sort by one of: {', '.join(sorted(allowed))}."]})
    direction = "desc" if descending else "asc"
    nulls = "nulls last" if not descending else "nulls first"
    return sql.SQL(f"{allowed[key]} {direction} {nulls}")


def query_text(name: str = "q", max_length: int = 100) -> str | None:
    value = (request.args.get(name) or "").strip()[:max_length]
    return value or None


def like(value: str | None) -> str | None:
    """ILIKE pattern with the user's wildcards escaped."""
    if value is None:
        return None
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def serialise(value: Any) -> Any:
    """JSON-friendly copy. Drops the `_total` window column that list queries add."""
    if isinstance(value, dict):
        return {k: serialise(v) for k, v in value.items() if k != "_total"}
    if isinstance(value, list):
        return [serialise(v) for v in value]
    if isinstance(value, datetime | date | time):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, uuid.UUID):
        return str(value)
    return value


def page_meta(page: int, page_size: int, rows: list[dict[str, Any]]) -> dict[str, int]:
    total = int(rows[0]["_total"]) if rows else 0
    return {"page": page, "page_size": page_size, "total": total}


# Constraint name -> (field, message). Unknown unique violations become a generic 409.
CONSTRAINT_MESSAGES: dict[str, tuple[str, str]] = {
    "departments_code_key": ("code", "Another department already uses this code."),
    "courses_code_key": ("code", "Another course already uses this code."),
    "academic_years_institution_id_label_key": (
        "label",
        "This academic year already exists.",
    ),
    "academic_years_one_current": ("is_current", "Another academic year is already current."),
    "semesters_academic_year_id_course_id_number_key": (
        "number",
        "This semester already exists for the course in that academic year.",
    ),
    "divisions_name_key": ("name", "This semester already has a division with this name."),
    "divisions_code_key": ("code", "Another division already uses this code."),
    "subjects_code_key": ("code", "This course already has a subject with this code."),
    "teachers_institution_id_employee_no_key": (
        "employee_no",
        "Another teacher already has this employee number.",
    ),
    "profiles_email_key": ("email", "An account with this email already exists."),
    "students_institution_id_enrollment_no_key": (
        "enrollment_no",
        "A student with this enrollment number already exists.",
    ),
    "parents_email_key": ("email", "Another parent already uses this email."),
    "student_parents_student_id_parent_id_key": (
        "parent_id",
        "This parent is already linked to the student.",
    ),
    "student_parents_one_primary": ("is_primary", "The student already has a primary guardian."),
    "teacher_assignments_subject_key": (
        "subject_id",
        "This teacher already teaches this subject in the division.",
    ),
    "teacher_assignments_class_teacher_key": (
        "division_id",
        "This division already has a class teacher. End that assignment first.",
    ),
    "student_enrollments_student_id_semester_id_key": (
        "semester_id",
        "The student is already enrolled in this semester.",
    ),
    "student_enrollments_division_id_roll_no_key": (
        "roll_no",
        "Another student in this division has this roll number.",
    ),
    "student_enrollments_one_active": (
        "semester_id",
        "The student already has an active enrollment.",
    ),
    "profile_permissions_profile_id_permission_key": (
        "permission",
        "This permission is already granted.",
    ),
}


def integrity_error(exc: psycopg.Error) -> ApiError:
    """Map a database constraint violation to an API error with field details."""
    diag = getattr(exc, "diag", None)
    constraint = getattr(diag, "constraint_name", None) or ""
    if isinstance(exc, pg_errors.UniqueViolation):
        field, message = CONSTRAINT_MESSAGES.get(constraint, ("", "This record already exists."))
        details = {field: [message]} if field else None
        return ConflictError(message, code="duplicate", details=details)
    if isinstance(exc, pg_errors.ForeignKeyViolation):
        return ValidationError("A linked record does not exist or belongs elsewhere.")
    if isinstance(exc, pg_errors.CheckViolation | pg_errors.RaiseException):
        # Trigger messages name ids; give the user a readable sentence instead.
        text = str(getattr(diag, "message_primary", "") or exc)
        if "is not part of the course/semester" in text:
            return ValidationError(
                "This subject is not taught in that division's course and semester.",
                details={"subject_id": ["Choose a subject of the division's semester."]},
            )
        if "is not on the course of semester" in text:
            return ValidationError(
                "The student is on a different course from this semester.",
                details={"semester_id": ["Choose a semester of the student's course."]},
            )
        return ValidationError("Some values are not allowed.")
    raise exc


def ensure_found(row: Any, message: str = "Not found.") -> Any:
    if row is None:
        raise NotFoundError(message)
    return row
