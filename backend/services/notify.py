"""Personalised notifications to students, guardians and staff (Phase 7).

Every message is one `notifications` row with a unique dedupe key and one recipient,
created `pending` (delivery by email / WhatsApp / push is the notification-delivery
phase, register A-61). A repeated run with the same key creates nothing, so callers
can run reminders as often as they like.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


@dataclass(frozen=True)
class Recipient:
    key: str  # stable part of the dedupe key: "student", a parent id or a profile id
    kind: str  # student | guardian | staff
    name: str
    profile_id: str | None
    parent_id: str | None
    student_id: str | None
    student_name: str | None


def students_and_guardians(
    conn: psycopg.Connection,
    student_ids: list[str],
    *,
    students: bool = True,
    guardians: bool = True,
) -> list[Recipient]:
    """The students (with a login) and every linked guardian who receives
    notifications, one entry per (student, person)."""
    if not student_ids:
        return []
    out: list[Recipient] = []
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.id::text as student_id, s.full_name, s.profile_id::text as profile_id
            from public.students s
            where s.id = any(%s::uuid[]) and s.deleted_at is null
            order by s.full_name, s.id
            """,
            (student_ids,),
        )
        rows = cur.fetchall()
        guardian_rows: dict[str, list[dict[str, Any]]] = {}
        if guardians:
            cur.execute(
                """
                select sp.student_id::text as student_id, pa.id::text as parent_id,
                       pa.full_name, pa.profile_id::text as profile_id
                from public.student_parents sp
                join public.parents pa on pa.id = sp.parent_id and pa.deleted_at is null
                where sp.student_id = any(%s::uuid[]) and sp.receives_notifications
                order by sp.is_primary desc, pa.full_name
                """,
                (student_ids,),
            )
            for g in cur.fetchall():
                guardian_rows.setdefault(g["student_id"], []).append(g)
    for s in rows:
        if students and s["profile_id"]:
            out.append(
                Recipient(
                    "student",
                    "student",
                    s["full_name"],
                    s["profile_id"],
                    None,
                    s["student_id"],
                    s["full_name"],
                )
            )
        for g in guardian_rows.get(s["student_id"], []):
            out.append(
                Recipient(
                    g["parent_id"],
                    "guardian",
                    g["full_name"],
                    g["profile_id"],
                    g["parent_id"],
                    s["student_id"],
                    s["full_name"],
                )
            )
    return out


def staff(conn: psycopg.Connection, profile_ids: list[str]) -> list[Recipient]:
    if not profile_ids:
        return []
    rows = conn.execute(
        "select id::text, full_name from public.profiles where id = any(%s::uuid[]) order by id",
        (profile_ids,),
    ).fetchall()
    return [Recipient(r[0], "staff", r[1], r[0], None, None, None) for r in rows]


def send(
    conn: psycopg.Connection,
    *,
    institution: str,
    category: str,
    template_code: str,
    recipients: list[Recipient],
    key: Callable[[Recipient], str],
    message: Callable[[Recipient], tuple[str, str]],
    data: Callable[[Recipient], dict[str, Any]],
    source_type: str,
    source_id: str,
    created_by: str | None,
    priority: str = "normal",
) -> int:
    """Queue one notification per recipient. Returns how many were new."""
    created = 0
    for recipient in recipients:
        title, body = message(recipient)
        row = conn.execute(
            """
            insert into public.notifications
                (institution_id, template_code, category, priority, title, body, data,
                 source_type, source_id, dedupe_key, status, created_by)
            values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'pending', %s)
            on conflict (dedupe_key) do nothing
            returning id
            """,
            (
                institution,
                template_code,
                category,
                priority,
                title[:300],
                body,
                Jsonb({**data(recipient), "recipient": recipient.kind}),
                source_type,
                source_id,
                key(recipient),
                created_by,
            ),
        ).fetchone()
        if row is None:
            continue
        conn.execute(
            """
            insert into public.notification_recipients
                (institution_id, notification_id, profile_id, parent_id, student_id)
            values (%s, %s, %s, %s, %s)
            """,
            (institution, row[0], recipient.profile_id, recipient.parent_id, recipient.student_id),
        )
        created += 1
    return created


def college_name(conn: psycopg.Connection, institution: str) -> str:
    row = conn.execute(
        "select name from public.institutions where id = %s", (institution,)
    ).fetchone()
    return row[0] if row else "your college"


def whose(recipient: Recipient) -> str:
    """'your' for the student, "<name>'s" for a guardian."""
    if recipient.kind == "guardian" and recipient.student_name:
        return f"{recipient.student_name}'s"
    return "your"
