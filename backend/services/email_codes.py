"""6-digit email codes for creating an account (self sign-up design v2, register A-167).

The applicant types the code from the email to prove they own the address. Only an HMAC of
the code is stored, one live code per applicant:

* valid for CODE_TTL; MAX_TRIES wrong tries end it (a new one must be requested);
* a new code at most every RESEND_AFTER and MAX_SENDS_PER_HOUR an hour per applicant.

The email goes out at once through the email provider the notification engine uses (Brevo
in production), not through the notification queue: a code must not wait for quiet hours.
"""

from __future__ import annotations

import hashlib
import hmac
import html
import logging
import secrets
import uuid
from collections.abc import Callable
from datetime import timedelta
from typing import Literal

import psycopg
from flask import current_app

from services.notifications.providers.base import EmailMessage

logger = logging.getLogger(__name__)

CODE_TTL = timedelta(minutes=10)
RESEND_AFTER = timedelta(seconds=60)
MAX_TRIES = 5
MAX_SENDS_PER_HOUR = 5

# (to_email, to_name, subject, text) -> sent?
Mailer = Callable[[str, str, str, str], bool]
CheckResult = Literal["ok", "wrong", "expired", "used_up", "none"]


def provider_mailer(email_provider: object | None) -> Mailer:
    """Send through a notification email provider (BrevoEmailProvider, MockEmailProvider)."""

    def send(to_email: str, to_name: str, subject: str, text: str) -> bool:
        if email_provider is None:
            logger.warning("account_email_not_configured")
            return False
        body = "".join(f"<p>{html.escape(line)}</p>" for line in text.split("\n\n"))
        message = EmailMessage(
            delivery_id=str(uuid.uuid4()),
            to_email=to_email,
            to_name=to_name,
            subject=subject,
            html=body,
            text=text,
            tags=("account",),
        )
        try:
            result = email_provider.send_email(message)  # type: ignore[attr-defined]
        except Exception:  # a provider failure must not leak details
            logger.exception("account_email_failed")
            return False
        return getattr(result, "status", "") == "sent"

    return send


def mailer() -> Mailer:
    return current_app.extensions["account_mailer"]  # type: ignore[no-any-return]


def send_mail(to_email: str, to_name: str, subject: str, text: str) -> bool:
    sent = mailer()(to_email, to_name, subject, text)
    if not sent:
        logger.warning("account_email_not_sent", extra={"subject": subject})
    return sent


def _digest(profile_id: str, code: str) -> str:
    key = current_app.config["SECRET_KEY"].encode()
    return hmac.new(key, f"{profile_id}:{code}".encode(), hashlib.sha256).hexdigest()


def can_send(conn: psycopg.Connection, profile_id: str) -> bool:
    """At most MAX_SENDS_PER_HOUR an hour; while a code is still live, one per
    RESEND_AFTER (a used or expired code may be replaced at once)."""
    row = conn.execute(
        """
        select count(*) filter (where created_at > now() - interval '1 hour'),
               coalesce(max(created_at) > now() - %s, false)
               and exists (select 1 from public.email_verification_codes c
                           where c.profile_id = %s and c.expires_at > now()
                             and c.attempts < %s)
        from public.email_code_sends where profile_id = %s
        """,
        (RESEND_AFTER, profile_id, MAX_TRIES, profile_id),
    ).fetchone()
    assert row is not None
    sent_last_hour, too_soon = int(row[0]), bool(row[1])
    return sent_last_hour < MAX_SENDS_PER_HOUR and not too_soon


def issue(
    conn: psycopg.Connection,
    profile_id: str,
    email: str,
    name: str,
    college: str,
    purpose: Literal["signup", "reset"] = "signup",
) -> bool:
    """Make a new code, store its hash and email it. False when the limits say wait."""
    if not can_send(conn, profile_id):
        return False
    code = f"{secrets.randbelow(1_000_000):06d}"
    conn.execute(
        """
        insert into public.email_verification_codes (profile_id, code_hash, expires_at)
        values (%s, %s, now() + %s)
        on conflict (profile_id) do update
        set code_hash = excluded.code_hash, expires_at = excluded.expires_at,
            attempts = 0, created_at = now()
        """,
        (profile_id, _digest(profile_id, code), CODE_TTL),
    )
    conn.execute("insert into public.email_code_sends (profile_id) values (%s)", (profile_id,))
    minutes = int(CODE_TTL.total_seconds() // 60)
    if purpose == "reset":
        text = (
            f"Hello {name},\n\n"
            f"Your code to choose a new EduConnect password is: {code}\n\n"
            f"It works for {minutes} minutes.\n\n"
            "If you did not ask for a new password, ignore this email: your password "
            "stays the same."
        )
    else:
        text = (
            f"Hello {name},\n\n"
            f"Your code to create your EduConnect account at {college} is: {code}\n\n"
            f"It works for {minutes} minutes. Type it on the screen where you created "
            "your account.\n\n"
            "If you did not try to create an account, you can ignore this email."
        )
    send_mail(email, name, f"{code} is your EduConnect code", text)
    return True


def check(
    conn: psycopg.Connection, profile_id: str, code: str, *, consume: bool = True
) -> CheckResult:
    """Compare a typed code. consume=False checks it without using it up (the password
    reset asks for the code first and the new password on the next screen)."""
    row = conn.execute(
        """
        select code_hash, expires_at < now(), attempts
        from public.email_verification_codes where profile_id = %s for update
        """,
        (profile_id,),
    ).fetchone()
    if row is None:
        return "none"
    stored, expired, attempts = row
    if attempts >= MAX_TRIES:
        return "used_up"
    if expired:
        return "expired"
    if hmac.compare_digest(stored, _digest(profile_id, code)):
        if consume:
            conn.execute(
                "delete from public.email_verification_codes where profile_id = %s",
                (profile_id,),
            )
        return "ok"
    conn.execute(
        "update public.email_verification_codes set attempts = attempts + 1 where profile_id = %s",
        (profile_id,),
    )
    return "used_up" if attempts + 1 >= MAX_TRIES else "wrong"
