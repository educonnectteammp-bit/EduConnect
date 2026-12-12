"""Documents and secure file downloads (Phase 7).

GET    /documents                          the college's documents   (administrators)
                                           ?status=pending|verified|rejected&category=&q=&page=
GET    /documents/students/<student>       a student's documents (administrators, the student,
                                           linked parents)
POST   /documents/students/<student>       multipart: file, title, category
GET    /documents/<id>/file                download (access checked and logged)
POST   /documents/<id>/verify              {status: verified|rejected, remarks?} (administrators)
DELETE /documents/<id>                     the uploader while waiting, or an administrator
GET    /documents/<id>/access-log          downloads and uploads of one file (administrators)
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from middleware.rate_limit import rate_limit_user
from services import document_service
from services.permissions import ADMIN_ROLES, Permission
from utils.errors import ValidationError
from utils.responses import success_response
from utils.validation import json_body, pagination, uuid_param

bp = Blueprint("documents", __name__, url_prefix="/documents")

STATUSES = ("pending", "verified", "rejected")


@bp.get("")
@require_auth(Permission.STUDENTS_READ, roles=ADMIN_ROLES)
def queue():  # type: ignore[no-untyped-def]
    page, page_size = pagination()
    status = request.args.get("status") or None
    if status is not None and status not in STATUSES:
        raise ValidationError(details={"status": [f"Use one of: {', '.join(STATUSES)}."]})
    category = request.args.get("category") or None
    if category is not None and category not in document_service.CATEGORY_LABELS:
        raise ValidationError(details={"category": ["Choose a document type."]})
    rows, meta = document_service.queue(
        current_user(),
        status=status,
        category=category,
        q=(request.args.get("q") or "").strip()[:100] or None,
        page=page,
        page_size=page_size,
    )
    return success_response(rows, meta=meta)


@bp.get("/students/<student_id>")
@require_auth(Permission.STUDENTS_READ)
def student_documents(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        document_service.student_documents(current_user(), uuid_param(student_id))
    )


@bp.post("/students/<student_id>")
@require_auth(Permission.STUDENTS_READ)
@rate_limit_user("20 per minute;300 per day", "document-upload")
def upload(student_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        document_service.upload_for_student(current_user(), uuid_param(student_id)), status=201
    )


@bp.get("/<document_id>/file")
@require_auth()
def download(document_id: str):  # type: ignore[no-untyped-def]
    return document_service.download(current_user(), uuid_param(document_id))


@bp.post("/<document_id>/verify")
@require_auth(Permission.STUDENTS_READ, roles=ADMIN_ROLES)
def verify(document_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        document_service.verify(current_user(), uuid_param(document_id), json_body())
    )


@bp.delete("/<document_id>")
@require_auth(Permission.STUDENTS_READ)
def delete(document_id: str):  # type: ignore[no-untyped-def]
    document_service.delete(current_user(), uuid_param(document_id))
    return success_response({"deleted": True})


@bp.get("/<document_id>/access-log")
@require_auth(Permission.AUDIT_READ, roles=ADMIN_ROLES)
def access_log(document_id: str):  # type: ignore[no-untyped-def]
    return success_response(document_service.access_log(current_user(), uuid_param(document_id)))
