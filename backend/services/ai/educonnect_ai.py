"""EduConnect AI for students (S-81..S-95, A-208).

One question goes through these steps:

1. Checks: an approved student, the college turned the assistant on, the server has a
   Groq key and model, the conversation is the student's own.
2. Fixed refusals (ai_permissions) are answered without calling the model.
3. The daily limit set by the college (ai_usage).
4. The answer cache, for a first question that needs no personal data (S-95).
5. The student's own data (student_data) and approved text (knowledge_retriever).
6. The model, with no database connection held while it runs.
7. Output checks (response_validator), then the question and answer are stored and the
   usage counted.

If the model fails nothing is stored, so the student can simply retry (S-94). Message
text is never logged.
"""

from __future__ import annotations

import hashlib
import logging
import re
import uuid
from datetime import timedelta
from typing import Any

from flask import current_app
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from models.auth import CurrentUser
from services import audit_service
from services.admin_common import db, institution_scope, serialise
from services.ai import knowledge_retriever, prompt_builder, response_validator, student_data
from services.ai.ai_permissions import (
    NOT_FOUND,
    AiDisabledError,
    AiLimitError,
    AiUnavailableError,
    check_request,
    require_student,
)
from services.ai.groq_client import AiProviderError, ChatClient
from services.fee_calc import institution_today
from utils.errors import NotFoundError, ValidationError
from utils.validation import Errors, bool_field, int_field, string_field

log = logging.getLogger(__name__)

QUESTION_MAX = 1000
MAX_TOKENS = 700
TEMPERATURE = 0.2
HISTORY_MESSAGES = 12
CACHE_HOURS = 24
CONVERSATIONS_LISTED = 50
FEEDBACK = ("helpful", "unhelpful")


def client() -> ChatClient | None:
    return current_app.extensions.get("ai_client")


def _institution(conn: Any, institution_id: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            "select name, ai_enabled, ai_daily_limit from public.institutions where id = %s",
            (institution_id,),
        )
        row = cur.fetchone()
    if row is None:  # pragma: no cover - guaranteed by the schema
        raise NotFoundError("Institution not found.")
    return row


def _used_today(conn: Any, profile_id: str, day: Any) -> int:
    row = conn.execute(
        "select requests from public.ai_usage where profile_id = %s and day = %s",
        (profile_id, day),
    ).fetchone()
    return int(row[0]) if row else 0


def status(user: CurrentUser) -> dict[str, Any]:
    institution_id, _ = require_student(user)
    with db().connection() as conn:
        inst = _institution(conn, institution_id)
        used = _used_today(conn, user.profile_id, institution_today(conn, institution_id))
    configured = client() is not None
    limit = int(inst["ai_daily_limit"])
    return {
        "enabled": bool(inst["ai_enabled"]),
        "configured": configured,
        "available": bool(inst["ai_enabled"]) and configured,
        "daily_limit": limit,
        "used_today": used,
        "remaining_today": max(0, limit - used),
    }


def _normalise(question: str) -> str:
    return re.sub(r"[^a-z0-9 ]", "", re.sub(r"\s+", " ", question.lower())).strip()


def _cache_key(question: str) -> str:
    return hashlib.sha256(_normalise(question).encode()).hexdigest()


def _sources(blocks: list[student_data.DataBlock], passages: list[Any]) -> list[dict[str, str]]:
    seen: set[tuple[str, str]] = set()
    out: list[dict[str, str]] = []
    items = [dict(s, kind="data") for b in blocks for s in b.sources] + [
        p.source() for p in passages
    ]
    for item in items:
        key = (item.get("title", ""), item.get("link", ""))
        if key not in seen:
            seen.add(key)
            out.append(item)
    return out[:8]


def _message(row: dict[str, Any]) -> dict[str, Any]:
    return serialise(
        {
            "id": row["id"],
            "role": row["role"],
            "content": row["content"],
            "sources": row["sources"] or [],
            "answer_kind": row["answer_kind"],
            "feedback": row["feedback"],
            "created_at": row["created_at"],
        }
    )


def chat(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    institution_id, _ = require_student(user)
    errors = Errors()
    question = string_field(body, "message", errors, max_length=QUESTION_MAX)
    conversation_id = body.get("conversation_id")
    if conversation_id is not None:
        try:
            conversation_id = str(uuid.UUID(str(conversation_id)))
        except ValueError:
            errors.add("conversation_id", "Not a valid conversation.")
    errors.raise_if_any()
    assert question is not None

    # 1-4: checks, history and cache, in a short transaction.
    with db().connection() as conn:
        inst = _institution(conn, institution_id)
        if not inst["ai_enabled"]:
            raise AiDisabledError()
        history: list[dict[str, str]] = []
        if conversation_id is not None:
            owner = conn.execute(
                "select 1 from public.ai_conversations where id = %s and profile_id = %s",
                (conversation_id, user.profile_id),
            ).fetchone()
            if owner is None:
                raise NotFoundError("Conversation not found.")
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    select role, content from (
                        select role, content, created_at from public.ai_messages
                        where conversation_id = %s order by created_at desc limit %s
                    ) recent order by created_at
                    """,
                    (conversation_id, HISTORY_MESSAGES),
                )
                history = [dict(r) for r in cur.fetchall()]
        refusal = check_request(question)
        today = institution_today(conn, institution_id)
        if refusal is None:
            if client() is None:
                raise AiUnavailableError()
            if _used_today(conn, user.profile_id, today) >= int(inst["ai_daily_limit"]):
                raise AiLimitError()
        topics = [] if refusal else student_data.topics_for(question)
        cacheable = refusal is None and not topics and not history
        cached = None
        if cacheable:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    select answer, sources from public.ai_answer_cache
                    where institution_id = %s and question_hash = %s and expires_at > now()
                    """,
                    (institution_id, _cache_key(question)),
                )
                cached = cur.fetchone()

    tokens_in = tokens_out = 0
    used_model = False
    if refusal is not None:
        answer, kind, sources = refusal.text, "refusal", []
    elif cached is not None:
        answer, kind, sources = cached["answer"], "cache", list(cached["sources"] or [])
    else:
        # 5: the student's own data (each call uses the page's own checks) and text.
        blocks = student_data.gather(user, topics)
        passages = knowledge_retriever.guide_passages(question)
        with db().connection() as conn:
            passages += knowledge_retriever.college_passages(conn, institution_id, question)
            # Other students' names, for the check after the model (never sent to it).
            other_names = [
                row[0]
                for row in conn.execute(
                    """
                    select s.full_name from public.students s
                    where s.institution_id = %s and s.deleted_at is null
                      and s.profile_id is distinct from %s
                      and lower(s.full_name) not in (
                          select lower(full_name) from public.students where profile_id = %s
                      )
                    """,
                    (institution_id, user.profile_id, user.profile_id),
                ).fetchall()
            ]
        messages = prompt_builder.build_messages(
            college_name=inst["name"],
            today=today.isoformat(),
            history=history,
            question=question,
            blocks=blocks,
            passages=passages,
        )
        # 6: the model, with no connection held.
        chat_client = client()
        if chat_client is None:  # pragma: no cover - checked above
            raise AiUnavailableError()
        try:
            completion = chat_client.complete(
                messages, max_tokens=MAX_TOKENS, temperature=TEMPERATURE
            )
        except AiProviderError:
            log.warning("ai_chat_unavailable")
            raise AiUnavailableError() from None
        tokens_in, tokens_out = completion.tokens_in, completion.tokens_out
        used_model = True
        # 7: checks outside the model.
        answer, replaced = response_validator.validate(
            completion.text,
            secret=current_app.extensions["settings"].groq_api_key,
            other_names=other_names,
        )
        if replaced:
            log.warning("ai_answer_replaced reason=%s", replaced)
        kind = (
            "not_found"
            if answer == NOT_FOUND
            else "refusal"
            if replaced in ("other_student", "claimed_change")
            else "model"
        )
        sources = _sources(blocks, passages) if kind == "model" else []

    with db().connection() as conn, conn.transaction():
        if conversation_id is None:
            title = re.sub(r"\s+", " ", question).strip()[:80] or "New conversation"
            conversation_id = conn.execute(
                """
                insert into public.ai_conversations (institution_id, profile_id, title)
                values (%s, %s, %s) returning id::text
                """,
                (institution_id, user.profile_id, title),
            ).fetchone()[0]
        else:
            conn.execute(
                "update public.ai_conversations set updated_at = now() where id = %s",
                (conversation_id,),
            )
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                insert into public.ai_messages (conversation_id, role, content)
                values (%s, 'user', %s)
                returning id::text as id, role, content, sources, answer_kind, feedback, created_at
                """,
                (conversation_id, question),
            )
            asked = cur.fetchone()
            cur.execute(
                """
                insert into public.ai_messages
                    (conversation_id, role, content, sources, answer_kind, tokens_in, tokens_out)
                values (%s, 'assistant', %s, %s, %s, %s, %s)
                returning id::text as id, role, content, sources, answer_kind, feedback, created_at
                """,
                (conversation_id, answer, Jsonb(sources), kind, tokens_in, tokens_out),
            )
            answered = cur.fetchone()
        # Every answer the model made counts, including "not found" ones and answers
        # replaced by a check (they cost tokens too); fixed refusals and cached answers
        # are free.
        if used_model:
            conn.execute(
                """
                insert into public.ai_usage
                    (profile_id, day, institution_id, requests, tokens_in, tokens_out)
                values (%s, %s, %s, 1, %s, %s)
                on conflict (profile_id, day) do update
                   set requests = ai_usage.requests + 1,
                       tokens_in = ai_usage.tokens_in + excluded.tokens_in,
                       tokens_out = ai_usage.tokens_out + excluded.tokens_out
                """,
                (user.profile_id, today, institution_id, tokens_in, tokens_out),
            )
            if cacheable and kind == "model":
                conn.execute(
                    """
                    insert into public.ai_answer_cache
                        (institution_id, question_hash, answer, sources, expires_at)
                    values (%s, %s, %s, %s, now() + %s)
                    on conflict (institution_id, question_hash) do update
                       set answer = excluded.answer, sources = excluded.sources,
                           created_at = now(), expires_at = excluded.expires_at
                    """,
                    (
                        institution_id,
                        _cache_key(question),
                        answer,
                        Jsonb(sources),
                        timedelta(hours=CACHE_HOURS),
                    ),
                )
        title = conn.execute(
            "select title from public.ai_conversations where id = %s", (conversation_id,)
        ).fetchone()[0]
    log.info(
        "ai_chat kind=%s topics=%s tokens_in=%s tokens_out=%s",
        kind,
        ",".join(t.name for t in topics) or "-",
        tokens_in,
        tokens_out,
    )
    return {
        "conversation_id": conversation_id,
        "conversation_title": title,
        "question": _message(asked),
        "message": _message(answered),
    }


def list_conversations(user: CurrentUser) -> list[dict[str, Any]]:
    require_student(user)
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select c.id::text as id, c.title, c.created_at, c.updated_at,
                   (select count(*) from public.ai_messages m
                    where m.conversation_id = c.id) as message_count
            from public.ai_conversations c
            where c.profile_id = %s
            order by c.updated_at desc
            limit %s
            """,
            (user.profile_id, CONVERSATIONS_LISTED),
        )
        return serialise(cur.fetchall())


def get_conversation(user: CurrentUser, conversation_id: str) -> dict[str, Any]:
    require_student(user)
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, title, created_at, updated_at
            from public.ai_conversations where id = %s and profile_id = %s
            """,
            (conversation_id, user.profile_id),
        )
        conversation = cur.fetchone()
        if conversation is None:
            raise NotFoundError("Conversation not found.")
        cur.execute(
            """
            select id::text as id, role, content, sources, answer_kind, feedback, created_at
            from public.ai_messages
            where conversation_id = %s order by created_at, role desc
            """,
            (conversation_id,),
        )
        messages = [_message(r) for r in cur.fetchall()]
    return serialise({**conversation, "messages": messages})


def delete_conversation(user: CurrentUser, conversation_id: str) -> dict[str, bool]:
    require_student(user)
    with db().connection() as conn:
        deleted = conn.execute(
            "delete from public.ai_conversations where id = %s and profile_id = %s",
            (conversation_id, user.profile_id),
        ).rowcount
    if not deleted:
        raise NotFoundError("Conversation not found.")
    return {"deleted": True}


def feedback(user: CurrentUser, message_id: str, body: dict[str, Any]) -> dict[str, Any]:
    require_student(user)
    value = body.get("feedback")
    if value is not None and value not in FEEDBACK:
        raise ValidationError(details={"feedback": ["Use helpful, unhelpful or null."]})
    with db().connection() as conn:
        updated = conn.execute(
            """
            update public.ai_messages m set feedback = %s
            from public.ai_conversations c
            where m.id = %s and m.role = 'assistant' and c.id = m.conversation_id
              and c.profile_id = %s
            """,
            (value, message_id, user.profile_id),
        ).rowcount
    if not updated:
        raise NotFoundError("Message not found.")
    return {"id": message_id, "feedback": value}


# ------------------------------------------------------------------ admins


def get_settings(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        institution_id = institution_scope(user, conn)
        inst = _institution(conn, institution_id)
    settings = current_app.extensions["settings"]
    return {
        "ai_enabled": bool(inst["ai_enabled"]),
        "ai_daily_limit": int(inst["ai_daily_limit"]),
        "configured": client() is not None,
        "model": settings.groq_model if client() is not None else None,
    }


def update_settings(user: CurrentUser, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    changes: dict[str, Any] = {}
    if "ai_enabled" in body:
        changes["ai_enabled"] = bool_field(body, "ai_enabled", errors, default=False)
    if "ai_daily_limit" in body:
        changes["ai_daily_limit"] = int_field(
            body, "ai_daily_limit", errors, minimum=1, maximum=500
        )
    if not changes and not errors:
        errors.add("ai_enabled", "Nothing to change.")
    errors.raise_if_any()
    with db().connection() as conn, conn.transaction():
        institution_id = institution_scope(user, conn)
        for column, value in changes.items():
            conn.execute(
                sql.SQL("update public.institutions set {} = %s where id = %s").format(
                    sql.Identifier(column)
                ),
                (value, institution_id),
            )
        audit_service.record(
            conn,
            "ai.settings_updated",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=institution_id,
            entity_type="institution",
            entity_id=institution_id,
            metadata=changes,
        )
    return get_settings(user)


def usage(user: CurrentUser, days: int) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution_id = institution_scope(user, conn)
        start = institution_today(conn, institution_id) - timedelta(days=days - 1)
        cur.execute(
            """
            select day, sum(requests)::int as requests, sum(tokens_in)::int as tokens_in,
                   sum(tokens_out)::int as tokens_out, count(*)::int as students
            from public.ai_usage
            where institution_id = %s and day >= %s
            group by day order by day desc
            """,
            (institution_id, start),
        )
        rows = cur.fetchall()
        cur.execute(
            """
            select count(*) filter (where m.feedback = 'helpful')::int as helpful,
                   count(*) filter (where m.feedback = 'unhelpful')::int as unhelpful,
                   count(*) filter (where m.answer_kind = 'not_found')::int as not_found,
                   count(*) filter (where m.answer_kind = 'refusal')::int as refused,
                   count(*) filter (where m.answer_kind = 'cache')::int as cached
            from public.ai_messages m
            join public.ai_conversations c on c.id = m.conversation_id
            where c.institution_id = %s and m.role = 'assistant'
              and m.created_at >= %s::date
            """,
            (institution_id, start),
        )
        answers = cur.fetchone()
    totals = {
        "requests": sum(r["requests"] for r in rows),
        "tokens_in": sum(r["tokens_in"] for r in rows),
        "tokens_out": sum(r["tokens_out"] for r in rows),
    }
    return serialise({"from": start, "days": rows, "totals": totals, "answers": answers})
