"""Scoped read endpoints for institutions, students, classes and family links.

GET /institutions                     SUPER_ADMIN: all; everyone else: their own
GET /students                         ?q=&division_id=&course_id=&semester_id=&status=
                                      &sort=&page=&page_size=  (scoped)
GET /students/<id>                    404 when outside the caller's scope
GET /divisions/<id>/students          class roster (admins, assigned teachers)
GET /teacher/assignments              the signed-in teacher's classes and subjects
GET /parent/children                  the signed-in parent's linked students
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from services import people_service
from services.admin_common import optional_institution_scope
from services.permissions import Permission, Role
from utils.responses import success_response
from utils.validation import Errors, pagination, uuid_param

bp = Blueprint("people", __name__)


@bp.get("/institutions")
@require_auth(Permission.INSTITUTIONS_READ)
def institutions():  # type: ignore[no-untyped-def]
    return success_response(people_service.list_institutions(current_user()))


@bp.get("/students")
@require_auth(Permission.STUDENTS_READ)
def list_students():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    status = request.args.get("status") or None
    sort = request.args.get("sort") or "name"
    errors = Errors()
    if status is not None and status not in people_service.STUDENT_STATUSES:
        errors.add("status", f"Use one of: {', '.join(people_service.STUDENT_STATUSES)}.")
    if sort.lstrip("-") not in people_service.STUDENT_SORTS:
        errors.add("sort", f"Sort by one of: {', '.join(people_service.STUDENT_SORTS)}.")
    errors.raise_if_any()

    def optional(name: str) -> str | None:
        value = request.args.get(name)
        return uuid_param(value) if value else None

    rows, total = people_service.list_students(
        current_user(),
        query=(request.args.get("q") or "").strip()[:100] or None,
        division_id=optional("division_id"),
        course_id=optional("course_id"),
        semester_id=optional("semester_id"),
        status=status,
        sort=sort,
        page=page,
        page_size=page_size,
        institution_id=optional_institution_scope(current_user()),
    )
    return success_response(rows, meta={"page": page, "page_size": page_size, "total": total})


@bp.get("/students/<student_id>")
@require_auth(Permission.STUDENTS_READ)
def get_student(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(people_service.get_student(current_user(), uuid_param(student_id)))


@bp.get("/divisions/<division_id>/students")
@require_auth(Permission.STUDENTS_READ, roles={Role.SUPER_ADMIN, Role.COLLEGE_ADMIN, Role.TEACHER})
def division_roster(division_id: str):  # type: ignore[no-untyped-def]
    return success_response(people_service.division_roster(current_user(), uuid_param(division_id)))


@bp.get("/teacher/assignments")
@require_auth(roles={Role.TEACHER})
def teacher_assignments():  # type: ignore[no-untyped-def]
    return success_response(people_service.teacher_assignments(current_user()))


@bp.get("/parent/children")
@require_auth(roles={Role.PARENT})
def parent_children():  # type: ignore[no-untyped-def]
    return success_response(people_service.parent_children(current_user()))
