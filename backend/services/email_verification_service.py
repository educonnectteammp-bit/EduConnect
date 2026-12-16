"""Email verification after sign-up, email change, and the admin Accounts page with
verification reminders (design v3, docs/architecture/email-verification-design.md).

Source of truth: Supabase Auth's email_confirmed_at. The API never decides that an
address is verified: it asks the provider for a one-time token (generate_link), sends
it inside a portal link through Brevo, and when the person opens it, passes the token
to the provider's /verify. Only after the provider confirms does the API copy the
date into profiles.email_verified_at (`sync`). Reminders and admins never change it.

Four statuses stay separate (design §2): email verification (this module), identity
(the profile is linked to a college record), approval (signup_requests) and the
account (profiles.status).
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import urlencode

import psycopg
from flask import current_app
from psycopg.rows import dict_row

from config import Settings
from models.auth import CurrentUser
from services import audit_service, email_codes
from services.admin_common import db
from services.auth.provider import (
    AuthProvider,
    AuthProviderError,
    EmailLink,
    InvalidCredentialsError,
    InvalidTokenError,
    UserAlreadyExistsError,
)
from utils.errors import (
    ApiError,
    ConflictError,
    NotFoundError,
    ServiceUnavailableError,
    ValidationError,
)

logger = logging.getLogger(__name__)

PEOPLE_ROLES = ("STUDENT", "PARENT", "TEACHER")
AUTO_KINDS = ("auto_first", "auto_second", "auto_final")

VERIFY_SUBJECT = "Verify Your EduConnect Email Address"
REMINDER_SUBJECT = "Please Verify Your EduConnect Account"
CHANGE_SUBJECT = "Confirm Your New EduConnect Email Address"
CHANGE_NOTICE_SUBJECT = "Your EduConnect Email Address Is Changing"

LINK_EXPIRED = "This link has expired or was already used. Send a new one from Account Settings."
VERIFIED_MESSAGE = "Your email address has been verified successfully!"
ALREADY_VERIFIED = "This email address is already verified."
SENT_MESSAGE = (
    "We sent a verification link to {email}. Open it to verify your email. "
    "You can keep using EduConnect meanwhile."
)


def _provider() -> AuthProvider:
    provider = current_app.extensions.get("auth_provider")
    if provider is None:
        raise ServiceUnavailableError(
            "Sign-in is not configured on this server.", code="auth_not_configured"
        )
    return provider  # type: ignore[no-any-return]


def _settings() -> Settings:
    return current_app.extensions["settings"]  # type: ignore[no-any-return]


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


# ------------------------------------------------------------------- emails


def _link(link: EmailLink, profile_id: str) -> str:
    """Our portal page, which hands the token to POST /auth/verify-email-callback."""
    query = urlencode({"token_hash": link.token_hash, "type": link.token_type, "u": profile_id})
    return f"{_settings().portal_app_url}/verify-email?{query}"


def verify_text(name: str, url: str) -> str:
    return (
        f"Hello {name},\n\n"
        "Welcome to EduConnect!\n\n"
        "Please verify your email address to help ensure you receive important college "
        "announcements, academic updates and account notifications.\n\n"
        "Click below to verify your email address.\n\n"
        f"Verify My Email: {url}\n\n"
        "This link works once and expires after a while; you can ask for a new one in "
        "Account Settings.\n\n"
        "Thank you,\n\nEduConnect Team."
    )


def reminder_text(name: str, url: str) -> str:
    return (
        f"Hello {name},\n\n"
        "Welcome to EduConnect!\n\n"
        "We noticed that your registered email address has not yet been verified.\n\n"
        "Please verify your email address to help ensure that you receive the latest "
        "college announcements, attendance updates, academic information and other "
        "important notifications.\n\n"
        "Click below to complete verification:\n\n"
        f"Verify My Email: {url}\n\n"
        "You can continue using your EduConnect account. However, verifying your email "
        "helps ensure reliable communication.\n\n"
        "Thank you,\n\nEduConnect Team."
    )


def _send_link(profile: dict[str, Any], subject: str, text_for: Any) -> tuple[bool, str | None]:
    """Make a provider token and email it. (accepted by the email provider?, failure)."""
    try:
        link = _provider().admin_email_link("verify", profile["email"])
    except AuthProviderError:
        logger.exception("verification_link_failed")
        return False, "The sign-in service could not make a verification link."
    sent = email_codes.mailer()(
        profile["email"],
        profile["full_name"],
        subject,
        text_for(profile["full_name"], _link(link, profile["id"])),
    )
    return (True, None) if sent else (False, "The email service did not accept the email.")


# --------------------------------------------------------------------- sync


def _profile(conn: psycopg.Connection, profile_id: str) -> dict[str, Any] | None:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select id::text as id, email, full_name, role, status, pending_email,
                   email_verified_at, email_recheck,
                   institution_id::text as institution_id, created_at
            from public.profiles where id = %s and deleted_at is null
            """,
            (profile_id,),
        )
        return cur.fetchone()


def sync(conn: psycopg.Connection, profile_id: str) -> dict[str, Any] | None:
    """Read the provider and bring the profile's copy up to date: the verified date, and
    a confirmed new address becoming the login email. Returns the fresh profile."""
    profile = _profile(conn, profile_id)
    if profile is None:
        return None
    try:
        user = _provider().admin_get_user(profile_id)
    except AuthProviderError:
        logger.exception("verification_status_failed")
        return profile  # keep the last known state
    if user is None:
        return profile
    if profile["pending_email"] and user.email == profile["pending_email"]:
        conn.execute(
            """
            update public.profiles
            set email = pending_email, pending_email = null, email_verified_at = %s,
                email_recheck = false
            where id = %s
            """,
            (user.email_confirmed_at or datetime.now(UTC), profile_id),
        )
        audit_service.record(
            conn,
            "auth.email_changed",
            actor_profile_id=profile_id,
            actor_role=profile["role"],
            institution_id=profile["institution_id"],
            entity_type="profile",
            entity_id=profile_id,
        )
    elif (
        user.email == profile["email"].lower()
        and user.email_confirmed_at is not None
        and profile["email_verified_at"] is None
        # An admin changed the address (A-197): the provider's old confirmation does
        # not count; only a link opened from the new inbox does (see confirm).
        and not profile["email_recheck"]
    ):
        conn.execute(
            "update public.profiles set email_verified_at = %s where id = %s",
            (user.email_confirmed_at, profile_id),
        )
        audit_service.record(
            conn,
            "auth.email_verified",
            actor_profile_id=profile_id,
            actor_role=profile["role"],
            institution_id=profile["institution_id"],
            entity_type="profile",
            entity_id=profile_id,
        )
    return _profile(conn, profile_id)


def _status(profile: dict[str, Any]) -> dict[str, Any]:
    return {
        "email": profile["email"],
        "verified": profile["email_verified_at"] is not None,
        "verified_at": _iso(profile["email_verified_at"]),
        "pending_email": profile["pending_email"],
    }


# --------------------------------------------------------- the person's own


def email_status(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        profile = sync(conn, user.profile_id)
    if profile is None:
        raise NotFoundError()
    return _status(profile)


def send_verification(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        profile = sync(conn, user.profile_id)
        conn.commit()
        if profile is None:
            raise NotFoundError()
        if profile["email_verified_at"] is not None:
            raise ConflictError(ALREADY_VERIFIED, code="already_verified")
        accepted, failure = _send_link(profile, VERIFY_SUBJECT, verify_text)
        audit_service.record(
            conn,
            "auth.email_verification_sent",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=user.institution_id,
            entity_type="profile",
            entity_id=user.profile_id,
            outcome="success" if accepted else "failure",
            metadata={} if accepted else {"reason": failure},
        )
    if not accepted:
        raise ServiceUnavailableError(f"{failure} Please try again in a few minutes.")
    return {"message": SENT_MESSAGE.format(email=profile["email"]), "email": profile["email"]}


def send_link_for_new_account(email: str) -> None:
    """When the provider refuses unconfirmed sign-ins (A-176): the new account gets its
    verification link at once instead of a session."""
    with db().connection() as conn:
        row = conn.execute(
            "select id::text from public.profiles where lower(email) = lower(%s)", (email,)
        ).fetchone()
        profile = _profile(conn, row[0]) if row else None
    if profile is not None:
        _send_link(profile, VERIFY_SUBJECT, verify_text)


def confirm(token_hash: str, token_type: str, profile_hint: str | None) -> dict[str, Any]:
    """The link from the email (public: the person may open it on another device).
    The provider checks the token; we only read the result."""
    if token_type not in ("signup", "magiclink", "email_change"):
        raise ApiError(LINK_EXPIRED, code="invalid_link", status_code=400)
    provider = _provider()
    try:
        user_id = provider.verify_email_link(token_hash, token_type)
    except InvalidTokenError:
        with db().connection() as conn:
            audit_service.record(
                conn,
                "auth.email_verification_link",
                outcome="denied",
                metadata={"reason": "invalid_or_expired", "type": token_type},
            )
        raise ApiError(LINK_EXPIRED, code="invalid_link", status_code=400) from None
    except AuthProviderError as exc:
        raise ServiceUnavailableError() from exc
    with db().connection() as conn:
        if user_id:
            # The provider accepted a link sent to the current address: that proves the
            # inbox, also for an address an admin set (A-197).
            rechecked = conn.execute(
                """
                update public.profiles
                set email_verified_at = now(), email_recheck = false
                where id = %s and email_recheck and pending_email is null
                returning id
                """,
                (user_id,),
            ).fetchone()
            if rechecked:
                audit_service.record(
                    conn,
                    "auth.email_verified",
                    actor_profile_id=user_id,
                    entity_type="profile",
                    entity_id=user_id,
                    metadata={"after": "admin_change"},
                )
        profile = sync(conn, user_id or profile_hint or "") if (user_id or profile_hint) else None
    if profile is None:
        return {
            "status": "verified",
            "message": VERIFIED_MESSAGE,
        }
    if profile["pending_email"]:
        return {
            "status": "waiting",
            "message": "Link accepted. Also open the link we sent to your old email address "
            "to finish the change.",
            **_status(profile),
        }
    return {
        "status": "verified",
        "message": VERIFIED_MESSAGE,
        **_status(profile),
    }


def change_email(user: CurrentUser, new_email: str, password: str) -> dict[str, Any]:
    """The new address replaces the login only after its confirmation link is used; until
    then it is `pending_email` and the old address (and its verified date) stay."""
    provider = _provider()
    new_email = new_email.strip().lower()
    if new_email == user.email.lower():
        raise ValidationError(details={"new_email": ["This is already your email address."]})
    try:
        check = provider.sign_in(user.email, password)
    except InvalidCredentialsError:
        raise ValidationError(details={"password": ["The password is incorrect."]}) from None
    except AuthProviderError as exc:
        raise ServiceUnavailableError() from exc
    try:
        provider.sign_out(check.access_token)
    except AuthProviderError:
        logger.warning("check_session_sign_out_failed")
    with db().connection() as conn:
        taken = conn.execute(
            """
            select 1 from public.profiles
            where id <> %(me)s and deleted_at is null
              and (lower(email) = %(e)s or pending_email = %(e)s)
            """,
            {"me": user.profile_id, "e": new_email},
        ).fetchone()
        if taken:
            raise ValidationError(
                details={"new_email": ["This email already has an EduConnect account."]}
            )
        try:
            link = provider.admin_email_link("email_change", user.email, new_email)
        except UserAlreadyExistsError:
            raise ValidationError(
                details={"new_email": ["This email already has an EduConnect account."]}
            ) from None
        except AuthProviderError as exc:
            raise ServiceUnavailableError() from exc
        conn.execute(
            "update public.profiles set pending_email = %s where id = %s",
            (new_email, user.profile_id),
        )
        sent = email_codes.mailer()(
            new_email,
            user.full_name,
            CHANGE_SUBJECT,
            f"Hello {user.full_name},\n\nYou asked to use this address for EduConnect. "
            f"Confirm it here:\n\nConfirm My New Email: {_link(link, user.profile_id)}\n\n"
            "Until you confirm, your account keeps using your old address.\n\n"
            "Thank you,\n\nEduConnect Team.",
        )
        email_codes.mailer()(
            user.email,
            user.full_name,
            CHANGE_NOTICE_SUBJECT,
            f"Hello {user.full_name},\n\nSomeone signed in to your EduConnect account asked "
            f"to change its email to {new_email}. Nothing changes until the new address is "
            "confirmed. If this was not you, change your password and contact the college "
            "office.\n\nThank you,\n\nEduConnect Team.",
        )
        audit_service.record(
            conn,
            "auth.email_change_requested",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=user.institution_id,
            entity_type="profile",
            entity_id=user.profile_id,
            outcome="success" if sent else "failure",
        )
    if not sent:
        raise ServiceUnavailableError("The email service did not accept the email. Try again.")
    return {
        "message": f"We sent a link to {new_email}. Your email changes when you open it.",
        "pending_email": new_email,
    }


def cancel_email_change(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn:
        conn.execute(
            "update public.profiles set pending_email = null where id = %s", (user.profile_id,)
        )
        profile = _profile(conn, user.profile_id)
    assert profile is not None
    return _status(profile)


# ------------------------------------------------------------ admin accounts


_ACCOUNT_SELECT = """
select p.id::text as id, p.full_name, p.role, p.email, p.phone, p.status,
       p.institution_id::text as institution_id, i.name as institution_name,
       p.email_verified_at, p.pending_email, p.created_at, p.last_login_at,
       st.enrollment_no as student_id_no, t.employee_no,
       r.status as approval_status,
       case
           when p.role not in ('STUDENT', 'PARENT', 'TEACHER') then 'not_needed'
           when coalesce(st.id, t.id, pa.id) is not null then 'verified'
           when r.status = 'rejected' then 'rejected'
           else 'pending'
       end as identity_status,
       (select count(*) from public.email_verification_reminders v
         where v.profile_id = p.id and v.provider_accepted) as reminders_sent,
       (select max(v.created_at) from public.email_verification_reminders v
         where v.profile_id = p.id and v.provider_accepted) as last_reminder_at,
       (select v.provider_accepted from public.email_verification_reminders v
         where v.profile_id = p.id order by v.created_at desc limit 1) as last_reminder_ok
from public.profiles p
left join public.institutions i on i.id = p.institution_id
left join public.students st on st.profile_id = p.id and st.deleted_at is null
left join public.teachers t on t.profile_id = p.id and t.deleted_at is null
left join public.parents pa on pa.profile_id = p.id and pa.deleted_at is null
left join lateral (
    select sr.status from public.signup_requests sr
    where sr.profile_id = p.id order by sr.created_at desc limit 1
) r on true
"""

_ACCOUNT_WHERE = """
where p.deleted_at is null and p.role <> 'SUPER_ADMIN'
  and (%(institution)s::uuid is null or p.institution_id = %(institution)s::uuid)
  and (%(role)s::text is null or p.role = %(role)s)
  and (%(email)s::text is null
       or (%(email)s = 'verified' and p.email_verified_at is not null)
       or (%(email)s = 'unverified' and p.email_verified_at is null))
  and (%(approval)s::text is null or r.status = %(approval)s)
  and (%(status)s::text is null or p.status = %(status)s)
  and (%(since)s::date is null or p.created_at >= %(since)s::date)
  and (%(until)s::date is null or p.created_at < %(until)s::date + 1)
  and (%(q)s::text is null or p.full_name ilike %(q)s or p.email ilike %(q)s
       or st.enrollment_no ilike %(q)s or t.employee_no ilike %(q)s)
"""


_SUMMARY_SQL = f"""
    with a as ({_ACCOUNT_SELECT} {_ACCOUNT_WHERE})
    select role,
           count(*) as total,
           count(*) filter (where email_verified_at is not null) as verified,
           count(*) filter (where email_verified_at is null) as unverified,
           count(*) filter (where approval_status = 'pending') as pending_approval,
           count(*) filter (where status = 'active') as active
    from a group by rollup (role)
"""  # noqa: S608 - fixed text; every value is a bound parameter


def _scope(user: CurrentUser, institution_id: str | None) -> str | None:
    """College admins see their own college only; the super admin may pick one."""
    return institution_id if user.is_super_admin else user.institution_id


def _account(row: dict[str, Any]) -> dict[str, Any]:
    row["email_verified"] = row["email_verified_at"] is not None
    for key in ("email_verified_at", "created_at", "last_login_at", "last_reminder_at"):
        row[key] = _iso(row[key])
    row["approval_status"] = row["approval_status"] or "not_needed"
    row.pop("total", None)
    return row


def list_accounts(
    user: CurrentUser, filters: dict[str, Any], page: int, page_size: int
) -> tuple[list[dict[str, Any]], int]:
    params = {
        **filters,
        "institution": _scope(user, filters.get("institution")),
        "q": f"%{filters['q']}%" if filters.get("q") else None,
        "limit": page_size,
        "offset": (page - 1) * page_size,
    }
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _ACCOUNT_SELECT.replace(
                "select p.id::text", "select count(*) over () as total, p.id::text", 1
            )
            + _ACCOUNT_WHERE
            + " order by p.created_at desc, p.id limit %(limit)s offset %(offset)s",
            params,
        )
        rows = cur.fetchall()
    total = int(rows[0]["total"]) if rows else 0
    return [_account(r) for r in rows], total


def summary(user: CurrentUser, filters: dict[str, Any]) -> dict[str, Any]:
    """Counts straight from the database, with the same date and college filters."""
    params = {
        "institution": _scope(user, filters.get("institution")),
        "role": None,
        "email": None,
        "approval": None,
        "status": None,
        "q": None,
        "since": filters.get("since"),
        "until": filters.get("until"),
    }
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _SUMMARY_SQL,
            params,
        )
        rows = cur.fetchall()
    keys = ("total", "verified", "unverified", "pending_approval", "active")
    empty = dict.fromkeys(keys, 0)
    by_role = {r["role"]: {k: int(r[k]) for k in keys} for r in rows if r["role"] is not None}
    overall = next(({k: int(r[k]) for k in keys} for r in rows if r["role"] is None), empty)
    return {
        **overall,
        "by_role": {role.lower(): by_role.get(role, dict(empty)) for role in PEOPLE_ROLES},
    }


def _account_in_scope(
    conn: psycopg.Connection, user: CurrentUser, profile_id: str
) -> dict[str, Any]:
    profile = _profile(conn, profile_id)
    if (
        profile is None
        or profile["role"] == "SUPER_ADMIN"
        or (not user.is_super_admin and profile["institution_id"] != user.institution_id)
    ):
        raise NotFoundError("Account not found.")  # never say it exists elsewhere
    return profile


def reminder_history(user: CurrentUser, profile_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        profile = _account_in_scope(conn, user, profile_id)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select v.id::text as id, v.profile_id::text as user_id, v.email,
                       v.kind as reminder_type, v.provider_accepted, v.delivery_status,
                       v.failure_reason, v.created_at as sent_at,
                       s.full_name as sent_by_name
                from public.email_verification_reminders v
                left join public.profiles s on s.id = v.sent_by
                where v.profile_id = %s order by v.created_at desc
                """,
                (profile_id,),
            )
            rows = cur.fetchall()
    for row in rows:
        row["sent_at"] = _iso(row["sent_at"])
        row["sent_by_name"] = row["sent_by_name"] or "Automatic"
    return {
        "user_id": profile_id,
        "email": profile["email"],
        "email_verified": profile["email_verified_at"] is not None,
        "reminders": rows,
        "reminder_count": sum(1 for r in rows if r["provider_accepted"]),
    }


def _limits(conn: psycopg.Connection, institution: str) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select verification_auto_reminders as auto, verification_first_after_hours as first,
                   verification_second_after_hours as second,
                   verification_final_after_hours as final,
                   verification_cooldown_hours as cooldown,
                   verification_max_reminders as max
            from public.institutions where id = %s
            """,
            (institution,),
        )
        row = cur.fetchone()
    assert row is not None
    return row


def _reminder_block(
    conn: psycopg.Connection, profile_id: str, limits: dict[str, Any]
) -> str | None:
    """Why no reminder may go now (cap or cooldown); failed sends do not count."""
    sent, last = conn.execute(
        """
        select count(*), max(created_at) from public.email_verification_reminders
        where profile_id = %s and provider_accepted
        """,
        (profile_id,),
    ).fetchone() or (0, None)
    if sent >= limits["max"]:
        return f"This account has had the most reminders allowed ({limits['max']})."
    if last is not None and last > datetime.now(UTC) - timedelta(hours=limits["cooldown"]):
        wait = last + timedelta(hours=limits["cooldown"]) - datetime.now(UTC)
        hours = max(1, round(wait.total_seconds() / 3600))
        return f"A reminder was sent recently. Try again in about {hours} hour(s)."
    return None


def _record_reminder(
    conn: psycopg.Connection,
    profile: dict[str, Any],
    kind: str,
    sent_by: str | None,
    accepted: bool,
    failure: str | None,
) -> dict[str, Any]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            insert into public.email_verification_reminders
                (institution_id, profile_id, email, sent_by, kind, provider_accepted,
                 delivery_status, failure_reason)
            values (%s, %s, %s, %s, %s, %s, %s, %s)
            returning id::text as id, kind as reminder_type, provider_accepted,
                      delivery_status, failure_reason, created_at as sent_at
            """,
            (
                profile["institution_id"],
                profile["id"],
                profile["email"],
                sent_by,
                kind,
                accepted,
                "sent" if accepted else "failed",
                failure,
            ),
        )
        row = cur.fetchone()
    assert row is not None
    row["sent_at"] = _iso(row["sent_at"])
    return row


def send_reminder(user: CurrentUser, profile_id: str) -> dict[str, Any]:
    """Checks in order: the account exists here, its email is still unverified, the
    limits allow it (the permission is checked by the route). Then a real provider
    link goes out and the attempt is recorded, accepted or not. Never verifies."""
    with db().connection() as conn:
        _account_in_scope(conn, user, profile_id)
        profile = sync(conn, profile_id)
        conn.commit()
        assert profile is not None
        if profile["email_verified_at"] is not None:
            raise ConflictError(
                "This email is already verified, so no reminder is needed.",
                code="already_verified",
            )
        block = _reminder_block(conn, profile_id, _limits(conn, profile["institution_id"]))
        if block:
            raise ConflictError(block, code="reminder_limit")
        accepted, failure = _send_link(profile, REMINDER_SUBJECT, reminder_text)
        row = _record_reminder(conn, profile, "manual", user.profile_id, accepted, failure)
        audit_service.record(
            conn,
            "account.verification_reminder",
            actor_profile_id=user.profile_id,
            actor_role=user.role.value,
            institution_id=profile["institution_id"],
            entity_type="profile",
            entity_id=profile_id,
            outcome="success" if accepted else "failure",
            metadata={"kind": "manual", **({} if accepted else {"reason": failure})},
        )
    return {
        **row,
        "message": f"Reminder sent to {profile['email']}."
        if accepted
        else f"The reminder could not be sent: {failure} You can retry.",
    }


# ------------------------------------------------------- automatic reminders


def run_auto_reminders(conn: psycopg.Connection) -> int:
    """Background job (every 10 minutes): colleges that turned automatic reminders on
    remind unverified people after the first, second and final delay. Each kind goes
    once per account (unique index); verified accounts, people who turned account
    emails off, and accounts at the cap or in the cooldown are skipped."""
    rows = conn.execute(
        """
        select p.id::text, p.created_at, i.verification_first_after_hours,
               i.verification_second_after_hours, i.verification_final_after_hours
        from public.profiles p
        join public.institutions i on i.id = p.institution_id
        where i.verification_auto_reminders and i.deleted_at is null
          and p.deleted_at is null and p.email_verified_at is null
          and p.role in ('STUDENT', 'PARENT', 'TEACHER')
          and p.status in ('pending', 'invited', 'active')
          and p.created_at <= now() - make_interval(hours => i.verification_first_after_hours)
          and not exists (
              select 1 from public.notification_preferences np
              where np.profile_id = p.id and np.channel = 'email'
                and np.category in ('all', 'account')
                and (not np.enabled or np.opted_out_at is not null))
        order by p.created_at
        limit 200
        """
    ).fetchall()
    sent = 0
    now = datetime.now(UTC)
    for profile_id, created_at, first, second, final in rows:
        age = now - created_at
        due = [
            kind
            for kind, hours in zip(AUTO_KINDS, (first, second, final), strict=True)
            if age >= timedelta(hours=hours)
        ]
        done = {
            r[0]
            for r in conn.execute(
                "select kind from public.email_verification_reminders "
                "where profile_id = %s and kind <> 'manual'",
                (profile_id,),
            ).fetchall()
        }
        latest_done = max((AUTO_KINDS.index(k) for k in done), default=-1)
        if len(due) - 1 <= latest_done:
            continue
        kind = due[-1]  # after a long sleep, send only the latest one due
        profile = sync(conn, profile_id)
        if profile is None or profile["email_verified_at"] is not None:
            conn.commit()
            continue
        if _reminder_block(conn, profile_id, _limits(conn, profile["institution_id"])):
            continue
        accepted, failure = _send_link(profile, REMINDER_SUBJECT, reminder_text)
        try:
            with conn.transaction():
                _record_reminder(conn, profile, kind, None, accepted, failure)
        except psycopg.errors.UniqueViolation:
            continue  # another process sent it
        conn.commit()
        sent += int(accepted)
    return sent
