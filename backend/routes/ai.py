"""EduConnect AI (S-81..S-95, A-208).

Students (approved)
  GET    /student/ai/status                    on/off, set up, today's remaining questions
  POST   /student/ai/chat                      {message, conversation_id?} -> the answer
                                                (403 ai_disabled, 429 ai_limit_reached or
                                                rate_limited, 503 ai_unavailable)
  GET    /student/ai/conversations             the student's conversations, newest first
  GET    /student/ai/conversations/<id>        one conversation with its messages
  DELETE /student/ai/conversations/<id>        delete it and its messages
  POST   /student/ai/messages/<id>/feedback    {feedback: helpful | unhelpful | null}
College admins (ai.manage)
  GET    /admin/ai/settings                    on/off, daily limit, whether the server is set up
  PUT    /admin/ai/settings                    {ai_enabled?, ai_daily_limit?}
  GET    /admin/ai/usage                       ?days=30 requests and tokens per day (no text)
  GET    /admin/ai/knowledge                   knowledge sources
  POST   /admin/ai/knowledge                   multipart {file, title?, source_type, status,
                                                expires_at?} or JSON {title, content, ...}
  GET    /admin/ai/knowledge/<id>              one source with its text
  PATCH  /admin/ai/knowledge/<id>              {title?, source_type?, status?, expires_at?,
                                                content?} (a text change re-indexes)
  DELETE /admin/ai/knowledge/<id>
  POST   /admin/ai/knowledge/<id>/reindex
"""

from __future__ import annotations

from flask import Blueprint, request

from middleware.auth import current_user, require_auth
from middleware.rate_limit import rate_limit_user
from services.ai import educonnect_ai, knowledge_service
from services.permissions import ADMIN_ROLES, Permission, Role
from utils.errors import ValidationError
from utils.responses import success_response
from utils.validation import json_body, uuid_param

bp = Blueprint("ai", __name__)

STUDENT = (Role.STUDENT,)
MANAGE = Permission.AI_MANAGE


@bp.get("/student/ai/status")
@require_auth(roles=STUDENT)
def ai_status():  # type: ignore[no-untyped-def]
    return success_response(educonnect_ai.status(current_user()))


@bp.post("/student/ai/chat")
@require_auth(roles=STUDENT)
@rate_limit_user("6 per minute;120 per day", "ai-chat")
def ai_chat():  # type: ignore[no-untyped-def]
    return success_response(educonnect_ai.chat(current_user(), json_body()))


@bp.get("/student/ai/conversations")
@require_auth(roles=STUDENT)
def ai_conversations():  # type: ignore[no-untyped-def]
    return success_response(educonnect_ai.list_conversations(current_user()))


@bp.get("/student/ai/conversations/<conversation_id>")
@require_auth(roles=STUDENT)
def ai_conversation(conversation_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        educonnect_ai.get_conversation(current_user(), uuid_param(conversation_id))
    )


@bp.delete("/student/ai/conversations/<conversation_id>")
@require_auth(roles=STUDENT)
def ai_delete_conversation(conversation_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        educonnect_ai.delete_conversation(current_user(), uuid_param(conversation_id))
    )


@bp.post("/student/ai/messages/<message_id>/feedback")
@require_auth(roles=STUDENT)
def ai_feedback(message_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        educonnect_ai.feedback(current_user(), uuid_param(message_id), json_body())
    )


@bp.get("/admin/ai/settings")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def ai_get_settings():  # type: ignore[no-untyped-def]
    return success_response(educonnect_ai.get_settings(current_user()))


@bp.put("/admin/ai/settings")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def ai_update_settings():  # type: ignore[no-untyped-def]
    return success_response(educonnect_ai.update_settings(current_user(), json_body()))


@bp.get("/admin/ai/usage")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def ai_usage():  # type: ignore[no-untyped-def]
    raw = request.args.get("days") or "30"
    if not raw.isdigit() or not 1 <= int(raw) <= 90:
        raise ValidationError(details={"days": ["Use 1 to 90 days."]})
    return success_response(educonnect_ai.usage(current_user(), int(raw)))


@bp.get("/admin/ai/knowledge")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def ai_knowledge():  # type: ignore[no-untyped-def]
    return success_response(knowledge_service.list_documents(current_user()))


@bp.post("/admin/ai/knowledge")
@require_auth(MANAGE, roles=ADMIN_ROLES)
@rate_limit_user("60 per hour", "ai-knowledge")
def ai_create_knowledge():  # type: ignore[no-untyped-def]
    if request.files:
        body = {k: v for k, v in request.form.items() if v != ""}
        return success_response(
            knowledge_service.create_document(current_user(), body, request.files.get("file")),
            status=201,
        )
    return success_response(
        knowledge_service.create_document(current_user(), json_body(), None), status=201
    )


@bp.get("/admin/ai/knowledge/<document_id>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def ai_get_knowledge(document_id: str):  # type: ignore[no-untyped-def]
    return success_response(knowledge_service.get_document(current_user(), uuid_param(document_id)))


@bp.patch("/admin/ai/knowledge/<document_id>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def ai_update_knowledge(document_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        knowledge_service.update_document(current_user(), uuid_param(document_id), json_body())
    )


@bp.delete("/admin/ai/knowledge/<document_id>")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def ai_delete_knowledge(document_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        knowledge_service.delete_document(current_user(), uuid_param(document_id))
    )


@bp.post("/admin/ai/knowledge/<document_id>/reindex")
@require_auth(MANAGE, roles=ADMIN_ROLES)
def ai_reindex_knowledge(document_id: str):  # type: ignore[no-untyped-def]
    return success_response(
        knowledge_service.reindex_document(current_user(), uuid_param(document_id))
    )
