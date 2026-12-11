"""People administration: teachers, assignments, students, parents and imports.

Teachers
  GET    /admin/teachers                 ?q=&department_id=&status=&sort=&page=&page_size=
  POST   /admin/teachers                 creates the login and emails a set-password link
  GET    /admin/teachers/<id>
  PATCH  /admin/teachers/<id>
  POST   /admin/teachers/<id>/invite     resend the set-password email
Assignments
  GET    /admin/assignments              ?teacher_id=&division_id=&semester_id=&active=
  POST   /admin/assignments
  POST   /admin/assignments/<id>/end
Students (listing and reading use the scoped GET /students endpoints)
  POST   /admin/students                 409 duplicate / possible_duplicate
  PATCH  /admin/students/<id>
  POST   /admin/students/<id>/status     {"status": "inactive", "reason": "..."}
  GET    /admin/students/<id>/history
  POST   /admin/students/<id>/enrollments
  PATCH  /admin/students/<id>/enrollments/<enrollment_id>
  POST   /admin/students/<id>/portal-access
  POST   /admin/students/<id>/guardians
  PATCH  /admin/students/<id>/guardians/<parent_id>
  DELETE /admin/students/<id>/guardians/<parent_id>
Parents
  GET    /admin/parents                  ?q=&has_login=&sort=&page=&page_size=
  POST   /admin/parents
  GET    /admin/parents/<id>
  PATCH  /admin/parents/<id>
  DELETE /admin/parents/<id>             409 in_use while linked to students
  POST   /admin/parents/<id>/portal-access
Import
  GET    /admin/imports/students/template   CSV header row
  POST   /admin/imports/students/preview    multipart "file"; validates, writes nothing
  POST   /admin/imports/students/commit     multipart "file", mode, confirm_warnings
"""

from __future__ import annotations

from flask import Blueprint, Response, request

from middleware.auth import current_user, require_auth
from services import (
    import_service,
    parent_service,
    student_admin_service,
    teacher_service,
)
from services.admin_common import query_text
from services.permissions import ADMIN_ROLES, Permission
from utils.errors import ValidationError
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

bp = Blueprint("admin_people", __name__, url_prefix="/admin")


def _optional_uuid(name: str) -> str | None:
    value = request.args.get(name)
    return uuid_param(value) if value else None


def _optional_bool(name: str) -> bool | None:
    value = (request.args.get(name) or "").lower()
    if value in ("", "any"):
        return None
    if value in ("true", "1", "yes"):
        return True
    if value in ("false", "0", "no"):
        return False
    raise ValidationError(details={name: ["Use true or false."]})


# ---------------------------------------------------------------- teachers


@bp.get("/teachers")
@require_auth(Permission.TEACHERS_READ, roles=ADMIN_ROLES)
def list_teachers():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    status = request.args.get("status") or None
    if status is not None and status not in ("invited", "active", "disabled"):
        raise ValidationError(details={"status": ["Use invited, active or disabled."]})
    rows, meta = teacher_service.list_teachers(
        current_user(),
        query=query_text(),
        department_id=_optional_uuid("department_id"),
        status=status,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.post("/teachers")
@require_auth(Permission.TEACHERS_MANAGE, Permission.USERS_MANAGE, roles=ADMIN_ROLES)
def create_teacher():  # type: ignore[no-untyped-def]
    return success_response(teacher_service.create_teacher(current_user(), json_body()), status=201)


@bp.get("/teachers/<teacher_id>")
@require_auth(Permission.TEACHERS_READ, roles=ADMIN_ROLES)
def get_teacher(teacher_id: str):  # type: ignore[no-untyped-def]
    return success_response(teacher_service.get_teacher(current_user(), uuid_param(teacher_id)))


@bp.patch("/teachers/<teacher_id>")
@require_auth(Permission.TEACHERS_MANAGE, roles=ADMIN_ROLES)
def update_teacher(teacher_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        teacher_service.update_teacher(current_user(), uuid_param(teacher_id), json_body())
    )


@bp.post("/teachers/<teacher_id>/invite")
@require_auth(Permission.TEACHERS_MANAGE, Permission.USERS_MANAGE, roles=ADMIN_ROLES)
def resend_teacher_invite(teacher_id: str):  # type: ignore[no-untyped-def]
    return success_response(teacher_service.resend_invite(current_user(), uuid_param(teacher_id)))


# ------------------------------------------------------------- assignments


@bp.get("/assignments")
@require_auth(Permission.ACADEMICS_READ, roles=ADMIN_ROLES)
def list_assignments():  # type: ignore[no-untyped-def]
    return success_response(
        teacher_service.list_assignments(
            current_user(),
            teacher_id=_optional_uuid("teacher_id"),
            division_id=_optional_uuid("division_id"),
            semester_id=_optional_uuid("semester_id"),
            active=_optional_bool("active"),
        )
    )


@bp.post("/assignments")
@require_auth(Permission.ACADEMICS_MANAGE, roles=ADMIN_ROLES)
def create_assignment():  # type: ignore[no-untyped-def]
    return success_response(
        teacher_service.create_assignment(current_user(), json_body()), status=201
    )


@bp.post("/assignments/<assignment_id>/end")
@require_auth(Permission.ACADEMICS_MANAGE, roles=ADMIN_ROLES)
def end_assignment(assignment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        teacher_service.end_assignment(current_user(), uuid_param(assignment_id))
    )


# ---------------------------------------------------------------- students


@bp.post("/students")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def create_student():  # type: ignore[no-untyped-def]
    return success_response(
        student_admin_service.create_student(current_user(), json_body()), status=201
    )


@bp.patch("/students/<student_id>")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def update_student(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_admin_service.update_student(current_user(), uuid_param(student_id), json_body())
    )


@bp.post("/students/<student_id>/status")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def student_status(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_admin_service.set_status(current_user(), uuid_param(student_id), json_body())
    )


@bp.get("/students/<student_id>/history")
@require_auth(Permission.STUDENTS_READ, roles=ADMIN_ROLES)
def student_history(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(student_admin_service.history(current_user(), uuid_param(student_id)))


@bp.post("/students/<student_id>/enrollments")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def add_enrollment(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_admin_service.add_enrollment(current_user(), uuid_param(student_id), json_body()),
        status=201,
    )


@bp.patch("/students/<student_id>/enrollments/<enrollment_id>")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def update_enrollment(student_id: str, enrollment_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_admin_service.update_enrollment(
            current_user(), uuid_param(student_id), uuid_param(enrollment_id), json_body()
        )
    )


@bp.post("/students/<student_id>/portal-access")
@require_auth(Permission.STUDENTS_MANAGE, Permission.USERS_MANAGE, roles=ADMIN_ROLES)
def student_portal_access(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_admin_service.grant_portal_access(current_user(), uuid_param(student_id)),
        status=201,
    )


@bp.post("/students/<student_id>/guardians")
@require_auth(Permission.PARENTS_MANAGE, roles=ADMIN_ROLES)
def link_guardian(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_admin_service.link_guardian(current_user(), uuid_param(student_id), json_body()),
        status=201,
    )


@bp.patch("/students/<student_id>/guardians/<parent_id>")
@require_auth(Permission.PARENTS_MANAGE, roles=ADMIN_ROLES)
def update_guardian(student_id: str, parent_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        student_admin_service.update_guardian(
            current_user(), uuid_param(student_id), uuid_param(parent_id), json_body()
        )
    )


@bp.delete("/students/<student_id>/guardians/<parent_id>")
@require_auth(Permission.PARENTS_MANAGE, roles=ADMIN_ROLES)
def unlink_guardian(student_id: str, parent_id: str):  # type: ignore[no-untyped-def]
    student_admin_service.unlink_guardian(
        current_user(), uuid_param(student_id), uuid_param(parent_id)
    )
    return success_response({"unlinked": True})


# ----------------------------------------------------------------- parents


@bp.get("/parents")
@require_auth(Permission.PARENTS_READ, roles=ADMIN_ROLES)
def list_parents():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    rows, meta = parent_service.list_parents(
        current_user(),
        query=query_text(),
        has_login=_optional_bool("has_login"),
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.post("/parents")
@require_auth(Permission.PARENTS_MANAGE, roles=ADMIN_ROLES)
def create_parent():  # type: ignore[no-untyped-def]
    return success_response(parent_service.create_parent(current_user(), json_body()), status=201)


@bp.get("/parents/<parent_id>")
@require_auth(Permission.PARENTS_READ, roles=ADMIN_ROLES)
def get_parent(parent_id: str):  # type: ignore[no-untyped-def]
    return success_response(parent_service.get_parent(current_user(), uuid_param(parent_id)))


@bp.patch("/parents/<parent_id>")
@require_auth(Permission.PARENTS_MANAGE, roles=ADMIN_ROLES)
def update_parent(parent_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        parent_service.update_parent(current_user(), uuid_param(parent_id), json_body())
    )


@bp.delete("/parents/<parent_id>")
@require_auth(Permission.PARENTS_MANAGE, roles=ADMIN_ROLES)
def delete_parent(parent_id: str):  # type: ignore[no-untyped-def]
    parent_service.delete_parent(current_user(), uuid_param(parent_id))
    return success_response({"deleted": True})


@bp.post("/parents/<parent_id>/portal-access")
@require_auth(Permission.PARENTS_MANAGE, Permission.USERS_MANAGE, roles=ADMIN_ROLES)
def parent_portal_access(parent_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        parent_service.grant_portal_access(current_user(), uuid_param(parent_id)), status=201
    )


# ------------------------------------------------------------------ import


def _uploaded_file() -> tuple[str, bytes]:
    upload = request.files.get("file")
    if upload is None or not upload.filename:
        raise ValidationError(
            "Choose a CSV or Excel file to upload.", details={"file": ["Choose a file."]}
        )
    return upload.filename, upload.read(import_service.MAX_BYTES + 1)


@bp.get("/imports/students/template")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def import_template():  # type: ignore[no-untyped-def]
    return Response(
        import_service.template_csv(),
        mimetype="text/csv",
        headers={"Content-Disposition": 'attachment; filename="student-import-template.csv"'},
    )


@bp.post("/imports/students/preview")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def import_preview():  # type: ignore[no-untyped-def]
    name, data = _uploaded_file()
    return success_response(import_service.preview(current_user(), name, data))


@bp.post("/imports/students/commit")
@require_auth(Permission.STUDENTS_MANAGE, roles=ADMIN_ROLES)
def import_commit():  # type: ignore[no-untyped-def]
    name, data = _uploaded_file()
    mode = request.form.get("mode") or "all_or_nothing"
    if mode not in ("all_or_nothing", "valid_only"):
        raise ValidationError(details={"mode": ["Use all_or_nothing or valid_only."]})
    confirm = (request.form.get("confirm_warnings") or "").lower() in ("true", "1", "yes")
    result = import_service.commit(current_user(), name, data, mode=mode, confirm_warnings=confirm)
    return success_response(result, status=201)
