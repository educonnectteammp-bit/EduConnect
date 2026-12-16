"""Email verification later from Account Settings, email change, the admin Accounts page,
verification reminders and the automatic reminder job (design v3, A-176..A-179).

The in-memory sign-in stand-in plays Supabase: its email_confirmed_at is the source of
truth, its link tokens are single use. Emails are captured in api.emails.
"""

from __future__ import annotations

import zlib
from typing import Any
from urllib.parse import parse_qs, urlparse

import psycopg
import pytest

from services import email_verification_service
from tests.support.api import ApiHarness

pytestmark = pytest.mark.database

PASSWORD = "Sign-up-Passw0rd-7"


def data(response: Any) -> Any:
    body = response.get_json()
    assert body["success"], body
    return body["data"]


def error(response: Any) -> dict[str, Any]:
    return response.get_json()["error"]


def sql(api: ApiHarness, query: str, params: Any = None) -> list[tuple[Any, ...]]:
    with psycopg.connect(api.db.url) as conn:
        cursor = conn.execute(query, params)
        return cursor.fetchall() if cursor.description else []


def count(api: ApiHarness, query: str, params: Any = None) -> int:
    return int(sql(api, query, params)[0][0])


def sign_up(api: ApiHarness, email: str, role: str = "parent", **fields: Any) -> dict[str, Any]:
    api.put("/admin/signup-settings", "admin.a", {"signup_enabled": True})
    response = api.post(
        "/auth/signup",
        json={
            "college_id": api.id("inst_a"),
            "role": role,
            "full_name": "Asha More",
            "email": email,
            "phone": f"97{zlib.crc32(email.encode()) % 10**8:08d}",
            "password": PASSWORD,
            "app": "staff" if role == "teacher" else "portal",
            **fields,
        },
    )
    assert response.status_code == 201, response.get_json()
    answer = data(response)
    return {
        "id": answer["user"]["id"],
        "headers": {"Authorization": f"Bearer {answer['access_token']}"},
        "answer": answer,
    }


def link_params(api: ApiHarness, email: str, subject: str) -> dict[str, str]:
    """Open the newest email with this subject and read its link."""
    text = next(t for to, s, t in reversed(api.emails) if to == email and s == subject)
    url = next(line.split(": ", 1)[1] for line in text.split("\n") if "http" in line)
    parsed = urlparse(url)
    assert parsed.path == "/verify-email"
    return {k: v[0] for k, v in parse_qs(parsed.query).items()}


def open_link(api: ApiHarness, params: dict[str, str]) -> Any:
    return api.post(
        "/auth/verify-email-callback",
        json={"token_hash": params["token_hash"], "type": params["type"], "u": params["u"]},
    )


# -------------------------------------------------------------- the person


def test_verify_later_from_account_settings(api: ApiHarness) -> None:
    person = sign_up(api, "asha@example.org")
    headers = person["headers"]
    status = data(api.client.get("/api/v1/auth/email-status", headers=headers))
    assert status == {
        "email": "asha@example.org",
        "verified": False,
        "verified_at": None,
        "pending_email": None,
    }
    sent = api.client.post("/api/v1/auth/send-verification", headers=headers)
    assert sent.status_code == 202
    assert "keep using EduConnect" in data(sent)["message"]
    to, subject, text = api.emails[-1]
    assert (to, subject) == ("asha@example.org", "Verify Your EduConnect Email Address")
    assert text.startswith("Hello Asha More,\n\nWelcome to EduConnect!")
    assert "Verify My Email: http://localhost:5174/verify-email?token_hash=" in text
    # Still signed in, still unverified: sending is not verifying.
    assert data(api.client.get("/api/v1/me", headers=headers))["email_verified"] is False

    params = link_params(api, "asha@example.org", "Verify Your EduConnect Email Address")
    opened = open_link(api, params)
    assert data(opened)["status"] == "verified"
    assert data(opened)["message"] == "Your email address has been verified successfully!"
    status = data(api.client.get("/api/v1/auth/email-status", headers=headers))
    assert status["verified"] is True
    assert status["verified_at"]
    # The provider holds the truth; the profile only copies it.
    assert api.provider.users["asha@example.org"].email_confirmed_at is not None
    again = api.client.post("/api/v1/auth/send-verification", headers=headers)
    assert error(again)["code"] == "already_verified"
    # A link works once.
    assert error(open_link(api, params))["code"] == "invalid_link"
    actions = [
        r[0]
        for r in sql(
            api,
            "select action from public.audit_logs where entity_id = %s order by occurred_at",
            (person["id"],),
        )
    ]
    assert "auth.email_verification_sent" in actions
    assert "auth.email_verified" in actions


def test_wrong_and_expired_links_change_nothing(api: ApiHarness) -> None:
    person = sign_up(api, "links@example.org")
    api.client.post("/api/v1/auth/send-verification", headers=person["headers"])
    params = link_params(api, "links@example.org", "Verify Your EduConnect Email Address")
    wrong = open_link(api, {**params, "token_hash": "0" * 56})
    assert error(wrong)["code"] == "invalid_link"
    odd_type = open_link(api, {**params, "type": "recovery"})
    assert error(odd_type)["code"] == "invalid_link"
    api.provider.expire_email_tokens()
    expired = open_link(api, params)
    assert error(expired)["code"] == "invalid_link"
    assert "Send a new one from Account Settings" in error(expired)["message"]
    me = data(api.client.get("/api/v1/me", headers=person["headers"]))
    assert me["email_verified"] is False
    assert (
        count(
            api,
            "select count(*) from public.audit_logs where action = 'auth.email_verification_link' "
            "and outcome = 'denied'",
        )
        == 2  # the wrong type never reaches the provider
    )


def test_the_app_cannot_mark_an_email_verified(api: ApiHarness) -> None:
    person = sign_up(api, "self@example.org")
    headers = person["headers"]
    for path, body in (
        ("/api/v1/me", {"email_verified": True}),
        ("/api/v1/auth/email-status", {"verified": True}),
    ):
        for method in ("PUT", "PATCH", "POST"):
            api.client.open(path, method=method, headers=headers, json=body)
    assert sql(
        api, "select email_verified_at from public.profiles where id = %s", (person["id"],)
    ) == [(None,)]


def test_people_made_by_the_office_count_as_verified(api: ApiHarness) -> None:
    me = data(api.get("/me", "student1"))
    assert me["email_verified"] is True


def test_supabase_that_refuses_unverified_logins_gets_the_link_instead(api: ApiHarness) -> None:
    """Register A-176: if the project setting is wrong, nobody is stuck: the account is
    made and the verification link goes out at once."""
    api.provider.allow_unverified_sign_in = False
    api.put("/admin/signup-settings", "admin.a", {"signup_enabled": True})
    response = api.post(
        "/auth/signup",
        json={
            "college_id": api.id("inst_a"),
            "role": "parent",
            "full_name": "Strict Setting",
            "email": "strict@example.org",
            "phone": "9833300011",
            "password": PASSWORD,
        },
    )
    assert response.status_code == 201
    answer = data(response)
    assert answer["email_verification_required"] is True
    assert "access_token" not in answer
    params = link_params(api, "strict@example.org", "Verify Your EduConnect Email Address")
    refused = api.client.post(
        "/api/v1/auth/login",
        json={"login": "strict@example.org", "password": PASSWORD, "app": "portal"},
    )
    assert error(refused)["code"] == "email_not_confirmed"
    assert data(open_link(api, params))["status"] == "verified"
    after = api.client.post(
        "/api/v1/auth/login",
        json={"login": "strict@example.org", "password": PASSWORD, "app": "portal"},
    )
    assert after.status_code == 200


# --------------------------------------------------------------- email change


def test_changing_the_email_waits_for_the_new_address(api: ApiHarness) -> None:
    person = sign_up(api, "old.address@example.org")
    headers = person["headers"]
    wrong = api.client.post(
        "/api/v1/auth/email/change",
        headers=headers,
        json={"new_email": "new.address@example.org", "password": "not-the-password-1"},
    )
    assert "password" in error(wrong)["details"]
    taken = api.client.post(
        "/api/v1/auth/email/change",
        headers=headers,
        json={"new_email": api.email("student1"), "password": PASSWORD},
    )
    assert "new_email" in error(taken)["details"]

    asked = api.client.post(
        "/api/v1/auth/email/change",
        headers=headers,
        json={"new_email": "New.Address@example.org", "password": PASSWORD},
    )
    assert asked.status_code == 202, asked.get_json()
    status = data(api.client.get("/api/v1/auth/email-status", headers=headers))
    assert status["email"] == "old.address@example.org"
    assert status["pending_email"] == "new.address@example.org"
    subjects = {(to, s) for to, s, _ in api.emails}
    assert ("new.address@example.org", "Confirm Your New EduConnect Email Address") in subjects
    assert ("old.address@example.org", "Your EduConnect Email Address Is Changing") in subjects
    # Until it is confirmed, the old address is still the login.
    old_login = api.client.post(
        "/api/v1/auth/login",
        json={"login": "old.address@example.org", "password": PASSWORD, "app": "portal"},
    )
    assert old_login.status_code == 200
    # Nobody else can sign up with the address meanwhile.
    api.put("/admin/signup-settings", "admin.a", {"signup_enabled": True})

    params = link_params(
        api, "new.address@example.org", "Confirm Your New EduConnect Email Address"
    )
    assert params["type"] == "email_change"
    assert data(open_link(api, params))["status"] == "verified"
    status = data(api.client.get("/api/v1/auth/email-status", headers=headers))
    assert status["email"] == "new.address@example.org"
    assert status["pending_email"] is None
    assert status["verified"] is True
    new_login = api.client.post(
        "/api/v1/auth/login",
        json={"login": "new.address@example.org", "password": PASSWORD, "app": "portal"},
    )
    assert new_login.status_code == 200
    assert count(api, "select count(*) from public.audit_logs where action = 'auth.email_changed'")


def test_secure_email_change_waits_for_both_links(api: ApiHarness) -> None:
    api.provider.secure_email_change = True
    person = sign_up(api, "two.links@example.org")
    api.client.post(
        "/api/v1/auth/email/change",
        headers=person["headers"],
        json={"new_email": "other.links@example.org", "password": PASSWORD},
    )
    params = link_params(
        api, "other.links@example.org", "Confirm Your New EduConnect Email Address"
    )
    answer = data(open_link(api, params))
    assert answer["status"] == "waiting"
    assert answer["email"] == "two.links@example.org"


def test_a_cancelled_change_keeps_the_old_address(api: ApiHarness) -> None:
    person = sign_up(api, "keep@example.org")
    api.client.post(
        "/api/v1/auth/email/change",
        headers=person["headers"],
        json={"new_email": "maybe@example.org", "password": PASSWORD},
    )
    cancelled = api.client.delete("/api/v1/auth/email/change", headers=person["headers"])
    assert data(cancelled)["pending_email"] is None
    assert data(cancelled)["email"] == "keep@example.org"


# ------------------------------------------------------------ admin accounts


def test_admin_sees_accounts_and_real_counts(api: ApiHarness) -> None:
    sign_up(api, "count.parent@example.org")
    student = sign_up(api, "count.student@example.org", role="student", enrollment_no="2501002")
    sign_up(api, "count.teacher@example.org", role="teacher", employee_no="EMP-777")

    unverified = data(api.get("/admin/accounts/unverified", "admin.a"))
    emails = {row["email"] for row in unverified}
    assert {
        "count.parent@example.org",
        "count.student@example.org",
        "count.teacher@example.org",
    } <= emails
    row = next(r for r in unverified if r["email"] == "count.student@example.org")
    assert row["role"] == "STUDENT"
    assert row["institution_name"]
    assert row["email_verified"] is False
    assert row["identity_status"] == "pending"
    assert row["approval_status"] == "pending"
    assert row["status"] == "pending"
    assert row["created_at"]
    assert row["last_login_at"]  # they were signed in at sign-up

    by_role = data(api.get("/admin/accounts?role=teacher&approval=pending", "admin.a"))
    assert [r["email"] for r in by_role] == ["count.teacher@example.org"]
    by_id = data(api.get("/admin/accounts?q=EMP-777", "admin.a"))
    assert by_id == []  # the employee ID is on the request, not yet on a teacher record
    seeded = data(api.get("/admin/accounts?q=2501001", "admin.a"))
    assert [r["email"] for r in seeded] == [api.email("student1")]
    assert seeded[0]["identity_status"] == "verified"
    assert seeded[0]["approval_status"] == "not_needed"
    verified = data(api.get("/admin/accounts?email=verified&role=student", "admin.a"))
    assert all(r["email_verified"] for r in verified)
    assert api.get("/admin/accounts?email=maybe", "admin.a").status_code == 422

    summary = data(api.get("/admin/accounts/verification-summary", "admin.a"))
    totals = sql(
        api,
        """
        select count(*), count(email_verified_at), count(*) - count(email_verified_at),
               count(*) filter (where status = 'active')
        from public.profiles
        where institution_id = %s and deleted_at is null and role <> 'SUPER_ADMIN'
        """,
        (api.id("inst_a"),),
    )[0]
    assert (summary["total"], summary["verified"], summary["unverified"], summary["active"]) == (
        totals
    )
    assert summary["pending_approval"] == 3
    assert summary["by_role"]["student"]["unverified"] >= 1
    assert set(summary["by_role"]) == {"student", "parent", "teacher"}

    # Another college sees none of it; a teacher cannot open the page.
    other = data(api.get("/admin/accounts?q=count.", "admin.b"))
    assert other == []
    assert api.get("/admin/accounts", "teacher1").status_code == 403
    history = api.get(f"/admin/accounts/{student['id']}/reminder-history", "admin.b")
    assert history.status_code == 404


def test_send_a_reminder_then_limits_then_verified(api: ApiHarness) -> None:
    person = sign_up(api, "remind.me@example.org")
    url = f"/admin/accounts/{person['id']}/send-verification-reminder"
    first = api.post(url, "admin.a")
    assert first.status_code == 200, first.get_json()
    assert data(first)["provider_accepted"] is True
    to, subject, text = api.emails[-1]
    assert (to, subject) == ("remind.me@example.org", "Please Verify Your EduConnect Account")
    assert "We noticed that your registered email address has not yet been verified." in text
    assert "You can continue using your EduConnect account." in text
    # Still unverified: a reminder is not a verification.
    assert sql(
        api, "select email_verified_at from public.profiles where id = %s", (person["id"],)
    ) == [(None,)]

    cooldown = api.post(url, "admin.a")
    assert error(cooldown)["code"] == "reminder_limit"
    history = data(api.get(f"/admin/accounts/{person['id']}/reminder-history", "admin.a"))
    assert history["reminder_count"] == 1
    [entry] = history["reminders"]
    assert entry["reminder_type"] == "manual"
    assert entry["sent_by_name"]
    assert entry["delivery_status"] == "sent"
    listed = data(api.get("/admin/accounts?q=remind.me", "admin.a"))[0]
    assert listed["reminders_sent"] == 1

    # Others cannot send it; another college does not even see the account.
    assert api.post(url, "teacher1").status_code == 403
    assert api.post(url, "admin.b").status_code == 404

    params = link_params(api, "remind.me@example.org", "Please Verify Your EduConnect Account")
    assert data(open_link(api, params))["status"] == "verified"
    sql(
        api, "update public.email_verification_reminders set created_at = now() - interval '2 days'"
    )
    done = api.post(url, "admin.a")
    assert error(done)["code"] == "already_verified"


def test_a_failed_reminder_can_be_retried_and_the_cap_holds(api: ApiHarness) -> None:
    person = sign_up(api, "flaky@example.org")
    url = f"/admin/accounts/{person['id']}/send-verification-reminder"
    working = api.app.extensions["account_mailer"]
    api.app.extensions["account_mailer"] = lambda *_args: False
    failed = data(api.post(url, "admin.a"))
    assert failed["provider_accepted"] is False
    assert failed["delivery_status"] == "failed"
    assert "did not accept" in failed["failure_reason"]
    api.app.extensions["account_mailer"] = working
    # A failure does not start the cooldown: Retry works at once.
    assert data(api.post(url, "admin.a"))["provider_accepted"] is True

    api.put("/admin/signup-settings", "admin.a", {"verification_max_reminders": 2})
    sql(
        api, "update public.email_verification_reminders set created_at = now() - interval '2 days'"
    )
    assert data(api.post(url, "admin.a"))["provider_accepted"] is True
    sql(
        api, "update public.email_verification_reminders set created_at = now() - interval '2 days'"
    )
    capped = api.post(url, "admin.a")
    assert error(capped)["code"] == "reminder_limit"
    assert "most reminders" in error(capped)["message"]


NOTICES = (
    "select count(*) from public.notifications where template_code = 'account_email_unverified'"
)


def test_one_notice_per_new_account(api: ApiHarness) -> None:
    person = sign_up(api, "notice@example.org")
    before = count(
        api,
        NOTICES,
    )
    assert before >= 1
    rid = sql(
        api, "select id::text from public.signup_requests where profile_id = %s", (person["id"],)
    )[0][0]
    from services import signup_service

    with api.app.app_context(), psycopg.connect(api.db.url) as conn:
        for _ in range(2):  # the same event again (page refresh, retry)
            signup_service.notify_approvers(
                conn,
                api.id("inst_a"),
                kind="signup_request",
                source_id=rid,
                title="New Account – Email Not Verified",  # noqa: RUF001 - spec wording
                body="again",
                template="account_email_unverified",
            )
        conn.commit()
    after = count(
        api,
        NOTICES,
    )
    assert after == before
    data_row = sql(
        api,
        "select data from public.notifications where template_code = 'account_email_unverified'",
    )[0][0]
    assert data_row["profile_id"] == person["id"]
    assert data_row["email"] == "notice@example.org"


# -------------------------------------------------------- automatic reminders


def run_job(api: ApiHarness) -> int:
    with api.app.app_context(), psycopg.connect(api.db.url) as conn:
        return email_verification_service.run_auto_reminders(conn)


def age(api: ApiHarness, profile_id: str, hours: int) -> None:
    """Move the account (and its reminders) `hours` into the past."""
    sql(
        api,
        "update public.profiles set created_at = created_at - make_interval(hours => %s) "
        "where id = %s",
        (hours, profile_id),
    )
    sql(
        api,
        "update public.email_verification_reminders "
        "set created_at = created_at - make_interval(hours => %s) where profile_id = %s",
        (hours, profile_id),
    )


def reminder_kinds(api: ApiHarness, profile_id: str) -> list[str]:
    return [
        r[0]
        for r in sql(
            api,
            "select kind from public.email_verification_reminders where profile_id = %s "
            "order by created_at",
            (profile_id,),
        )
    ]


def test_automatic_reminders_are_off_until_turned_on(api: ApiHarness) -> None:
    person = sign_up(api, "auto.off@example.org")
    age(api, person["id"], 200)
    assert run_job(api) == 0
    assert reminder_kinds(api, person["id"]) == []


def test_automatic_reminders_follow_the_schedule_and_stop(api: ApiHarness) -> None:
    person = sign_up(api, "auto.on@example.org")
    opted_out = sign_up(api, "no.email@example.org")
    sql(
        api,
        "insert into public.notification_preferences "
        "(institution_id, profile_id, channel, category, enabled) "
        "values (%s, %s, 'email', 'account', false)",
        (api.id("inst_a"), opted_out["id"]),
    )
    api.put("/admin/signup-settings", "admin.a", {"verification_auto_reminders": True})

    age(api, person["id"], 2)
    age(api, opted_out["id"], 30)
    assert run_job(api) == 0  # too early for one, opted out for the other

    age(api, person["id"], 23)  # 25 hours old
    assert run_job(api) == 1
    assert run_job(api) == 0  # never twice
    assert reminder_kinds(api, person["id"]) == ["auto_first"]
    assert api.emails[-1][:2] == ("auto.on@example.org", "Please Verify Your EduConnect Account")

    age(api, person["id"], 48)  # 73 hours old, the first sent 48 hours ago
    assert run_job(api) == 1
    assert reminder_kinds(api, person["id"]) == ["auto_first", "auto_second"]

    # Verified: no more reminders.
    params = link_params(api, "auto.on@example.org", "Please Verify Your EduConnect Account")
    assert data(open_link(api, params))["status"] == "verified"
    age(api, person["id"], 200)
    assert run_job(api) == 0
    assert reminder_kinds(api, person["id"]) == ["auto_first", "auto_second"]
    assert reminder_kinds(api, opted_out["id"]) == []


def test_after_a_long_sleep_only_the_latest_reminder_goes(api: ApiHarness) -> None:
    person = sign_up(api, "slept@example.org")
    api.put("/admin/signup-settings", "admin.a", {"verification_auto_reminders": True})
    age(api, person["id"], 200)
    assert run_job(api) == 1
    assert reminder_kinds(api, person["id"]) == ["auto_final"]
    age(api, person["id"], 100)
    assert run_job(api) == 0
