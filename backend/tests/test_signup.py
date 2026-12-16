"""Self sign-up: create the account and log in at once, limited until a person at the
college approves it, children (ADR-055, design v3, register §14 A-148..A-179).

Seed (college A): student1 and student3 have logins; student2 (admission number 2501002)
has no login and no email on record; parent1 -> student1, student3; parent2 -> student1;
parent3 (no login, parent3@educonnect.test, +919800000003) -> student2. College B has its
own admin and records. Emails are captured in api.emails (no email is sent).
"""

from __future__ import annotations

import zlib
from typing import Any

import psycopg
import pytest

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


def open_signup(api: ApiHarness, **settings: Any) -> None:
    body = {"signup_enabled": True, **settings}
    response = api.put("/admin/signup-settings", "admin.a", body)
    assert response.status_code == 200, response.get_json()


def phone_for(email: Any) -> str:
    """One mobile number per test email: numbers already in use are refused (A-174)."""
    return f"97{zlib.crc32(str(email).encode()) % 10**8:08d}"


def apply(api: ApiHarness, **fields: Any) -> Any:
    body = {
        "college_id": api.id("inst_a"),
        "full_name": "New Applicant",
        "phone": phone_for(fields.get("email")),
        "password": PASSWORD,
        # Teachers use the staff app on the web; students and parents the portal.
        "app": "staff" if fields.get("role") == "teacher" else "portal",
        **fields,
    }
    return api.post("/auth/signup", json=body)


def login(api: ApiHarness, email: str, app: str = "portal", password: str = PASSWORD) -> Any:
    return api.client.post(
        "/api/v1/auth/login", json={"login": email, "password": password, "app": app}
    )


def request_id(api: ApiHarness, email: str) -> str:
    return str(
        sql(
            api,
            "select id from public.signup_requests where email = %s order by created_at desc",
            (email,),
        )[0][0]
    )


def student_applies(api: ApiHarness, email: str = "new.student@example.org") -> str:
    response = apply(api, role="student", email=email, enrollment_no="2501002")
    assert response.status_code == 201, response.get_json()
    return request_id(api, email)


def bearer(response: Any) -> dict[str, str]:
    """The session the sign-up answer carries."""
    return {"Authorization": f"Bearer {data(response)['access_token']}"}


def count(api: ApiHarness, query: str, params: Any = None) -> int:
    return int(sql(api, query, params)[0][0])


# ---------------------------------------------------------------- settings


def test_signup_is_closed_until_an_admin_opens_it(api: ApiHarness) -> None:
    response = apply(api, role="parent", email="p@example.org")
    assert response.status_code == 422
    assert "college_id" in error(response)["details"]
    assert data(api.get("/auth/signup/colleges")) == []

    # Only college admins change the switches; a teacher cannot.
    denied = api.put("/admin/signup-settings", "teacher1", {"signup_enabled": True})
    assert denied.status_code == 403
    assert data(api.get("/admin/signup-settings", "admin.a")) == {
        "signup_enabled": False,
        "verification_auto_reminders": False,
        "verification_first_after_hours": 24,
        "verification_second_after_hours": 72,
        "verification_final_after_hours": 168,
        "verification_cooldown_hours": 24,
        "verification_max_reminders": 3,
        "link_code_hours": 48,
    }
    open_signup(api)
    colleges = data(api.get("/auth/signup/colleges"))
    assert [c["id"] for c in colleges] == [api.id("inst_a")]
    assert any(d["id"] == api.id("a.dept") for d in colleges[0]["departments"])
    # One setting at a time; the others keep their value.
    turned = api.put(
        "/admin/signup-settings",
        "admin.a",
        {"verification_auto_reminders": True, "verification_first_after_hours": 12},
    )
    assert data(turned)["signup_enabled"] is True
    assert data(turned)["verification_auto_reminders"] is True
    assert data(turned)["verification_first_after_hours"] == 12
    bad = api.put("/admin/signup-settings", "admin.a", {"verification_auto_reminders": "yes"})
    assert bad.status_code == 422
    out_of_order = api.put(
        "/admin/signup-settings", "admin.a", {"verification_second_after_hours": 6}
    )
    assert "verification_second_after_hours" in error(out_of_order)["details"]
    too_many = api.put("/admin/signup-settings", "admin.a", {"verification_max_reminders": 50})
    assert "verification_max_reminders" in error(too_many)["details"]
    # The old automatic-start switch is gone (A-177).
    gone = api.put("/admin/signup-settings", "admin.a", {"signup_auto_approve": True})
    assert gone.status_code == 422
    assert (
        count(
            api, "select count(*) from public.audit_logs where action = 'signup.settings_changed'"
        )
        == 2
    )


def test_each_college_opens_its_own_signup(api: ApiHarness) -> None:
    open_signup(api)
    assert len(data(api.get("/auth/signup/colleges"))) == 1
    api.put("/admin/signup-settings", "admin.b", {"signup_enabled": True})
    assert len(data(api.get("/auth/signup/colleges"))) == 2
    # College B closing its sign-up does not close college A's.
    api.put("/admin/signup-settings", "admin.b", {"signup_enabled": False})
    assert [c["id"] for c in data(api.get("/auth/signup/colleges"))] == [api.id("inst_a")]
    closed = apply(api, college_id=api.id("inst_b"), role="parent", email="bp@example.org")
    assert closed.status_code == 422
    assert "college_id" in error(closed)["details"]


# ------------------------------------------------------------- the form


def test_fields_are_validated(api: ApiHarness) -> None:
    open_signup(api)
    student = apply(api, role="student", email="s@example.org", phone=None, password="short")
    # Name, mobile number, email and password are the only required fields (A-174).
    assert set(error(student)["details"]) == {"phone", "password"}
    nameless = apply(api, role="parent", email="p@example.org", full_name="")
    assert set(error(nameless)["details"]) == {"full_name"}
    teacher = apply(
        api,
        role="teacher",
        email="t@example.org",
        employee_no="E-1",
        department_id=api.id("b.dept"),
    )
    assert "department_id" in error(teacher)["details"]
    parent = apply(
        api, role="parent", email="p@example.org", children=[{"admission_no": "2501002"}]
    )
    assert "children" in error(parent)["details"]
    assert count(api, "select count(*) from public.profiles where email like '%%@example.org'") == 0


def test_the_form_is_checked_against_the_college_records(api: ApiHarness) -> None:
    open_signup(api)
    unknown = apply(api, role="student", email="s@example.org", enrollment_no="9999999")
    assert "could not find this admission number" in error(unknown)["details"]["enrollment_no"][0]
    has_login = apply(api, role="student", email="s@example.org", enrollment_no="2501001")
    assert "already has an account" in error(has_login)["details"]["enrollment_no"][0]
    teacher = apply(api, role="teacher", email="t@example.org", employee_no="EMP-001")
    assert "already has an account" in error(teacher)["details"]["employee_no"][0]
    child = apply(
        api,
        role="parent",
        email="p@example.org",
        children=[{"admission_no": "9999999", "relationship": "mother"}],
    )
    assert "children" in error(child)["details"]
    # College B's admission numbers mean nothing at college A (and the other way round).
    assert count(api, "select count(*) from public.profiles where email like '%%@example.org'") == 0
    assert api.emails == []


# ------------------------------------------------------- created, then waiting


def test_account_is_created_and_signed_in_at_once(api: ApiHarness) -> None:
    open_signup(api)
    email = "new.student@example.org"
    response = apply(api, role="student", email=email, enrollment_no="2501002")
    assert response.status_code == 201, response.get_json()
    answer = data(response)
    assert answer["message"] == "Account Created Successfully! Welcome to EduConnect!"
    assert answer["access_token"]
    assert answer["refresh_token"]
    user = answer["user"]
    assert user["role"] == "STUDENT"
    assert user["status"] == "pending"
    assert user["limited"] is True
    assert user["email_verified"] is False
    assert user["signup"]["status"] == "pending"
    # No email at all: verification is for later, from Account Settings.
    assert api.emails == []
    # The login is real: a Supabase user with the chosen password, email not confirmed.
    provider_user = api.provider.users[email]
    assert provider_user.email_confirmed_at is None
    assert login(api, email).status_code == 200
    assert login(api, user["phone"]).status_code == 200  # by mobile number too

    headers = bearer(response)
    me = data(api.client.get("/api/v1/me", headers=headers))
    assert me["id"] == user["id"]
    assert data(api.client.get("/api/v1/auth/me", headers=headers))["id"] == user["id"]
    # Nothing academic until the college approves it.
    for path in (
        "/api/v1/me/link-code",
        f"/api/v1/students/{api.id('student2.student')}",
        "/api/v1/portal/dashboard",
        "/api/v1/portal/students",
    ):
        refused = api.client.get(path, headers=headers)
        assert refused.status_code == 403, path
        assert error(refused)["code"] == "account_pending"

    rid = request_id(api, email)
    # The approvers got one notice, and the queue shows the account.
    notices = sql(
        api,
        "select title, body from public.notifications "
        "where template_code = 'account_email_unverified'",
    )
    assert notices == [
        (
            "New Account – Email Not Verified",  # noqa: RUF001 - wording from the spec
            f"New Applicant registered as a Student but has not verified their email "
            f"address ({email}). Review the account under Sign-ups.",
        )
    ]
    assert data(api.get("/admin/signup-requests/summary", "admin.a")) == {
        "accounts": 1,
        "accounts_ready": 1,
        "links": 0,
    }
    queue = data(api.get("/admin/signup-requests?status=pending&role=student", "admin.a"))
    assert [r["id"] for r in queue] == [rid]
    assert queue[0]["email_verified"] is False
    match = queue[0]["student_matches"][0]
    assert match["id"] == api.id("student2.student")
    assert match["has_login"] is False

    # The admin approves without waiting for the email; the same session opens up.
    approved = api.post(
        f"/admin/signup-requests/{rid}/approve",
        "admin.a",
        {"student_id": api.id("student2.student")},
    )
    assert approved.status_code == 200, approved.get_json()
    me = data(api.client.get("/api/v1/me", headers=headers))
    assert me["student_id"] == api.id("student2.student")
    assert me["status"] == "active"
    assert me["limited"] is False
    assert me["email_verified"] is False  # approval is not email verification
    link_code = data(api.client.get("/api/v1/me/link-code", headers=headers))
    assert len(link_code["code"]) == 6
    actions = {
        r[0] for r in sql(api, "select action from public.audit_logs where entity_id = %s", (rid,))
    }
    assert {"signup.submitted", "signup.approved"} <= actions
    assert (
        count(
            api, "select count(*) from public.notifications where template_code = 'signup_approved'"
        )
        == 1
    )
    again = api.post(f"/admin/signup-requests/{rid}/reject", "admin.a", {})
    assert error(again)["code"] == "already_decided"


def test_matching_records_never_start_an_account_by_themselves(api: ApiHarness) -> None:
    """Without proof of the email, admission number + name + email could be guessed, so a
    person at the college approves every account (A-177). A verified email alone opens
    nothing either."""
    open_signup(api)
    email = "student.two@example.org"
    sql(
        api,
        "update public.students set email = %s where id = %s",
        (email, api.id("student2.student")),
    )
    response = apply(
        api, role="student", email=email, enrollment_no="2501002", full_name="demo student TWO"
    )
    headers = bearer(response)
    assert data(response)["user"]["status"] == "pending"
    sent = api.client.post("/api/v1/auth/send-verification", headers=headers)
    assert sent.status_code == 202
    token = api.provider.email_token_for(data(response)["user"]["id"])
    confirmed = api.post(
        "/auth/verify-email-callback", json={"token_hash": token, "type": "signup"}
    )
    assert data(confirmed)["status"] == "verified"
    me = data(api.client.get("/api/v1/me", headers=headers))
    assert me["email_verified"] is True
    assert me["status"] == "pending"
    assert api.client.get("/api/v1/me/link-code", headers=headers).status_code == 403
    assert sql(api, "select status from public.signup_requests where email = %s", (email,)) == [
        ("pending",)
    ]


def test_teachers_sign_up_for_the_staff_app_or_the_phone(api: ApiHarness) -> None:
    open_signup(api)
    portal = apply(api, role="teacher", email="web.teacher@example.org", app="portal")
    assert "app" in error(portal)["details"]
    assert count(api, "select count(*) from public.profiles where email like '%%@example.org'") == 0
    mobile = apply(api, role="teacher", email="phone.teacher@example.org", app="mobile")
    assert mobile.status_code == 201, mobile.get_json()


def test_role_specific_register_addresses(api: ApiHarness) -> None:
    open_signup(api)
    body = {
        "college_id": api.id("inst_a"),
        "full_name": "Path Parent",
        "email": "path.parent@example.org",
        "phone": phone_for("path.parent@example.org"),
        "password": PASSWORD,
        # The role comes from the address, not the body.
        "role": "teacher",
    }
    response = api.post("/auth/parent/register", json=body)
    assert response.status_code == 201, response.get_json()
    assert data(response)["user"]["role"] == "PARENT"
    assert api.post("/auth/admin/register", json=body).status_code == 404


def test_email_or_mobile_number_already_in_use_is_refused(api: ApiHarness) -> None:
    open_signup(api)
    student1 = api.email("student1")
    taken = apply(api, role="student", email=student1, enrollment_no="2501002")
    assert error(taken)["details"]["email"] == [
        "This email already has an EduConnect account. Log in, or use Forgot password."
    ]
    # parent1's number is already used to log in, so a new account cannot take it.
    parent1_phone = sql(
        api,
        "select pa.phone from public.parents pa join public.profiles p on p.id = pa.profile_id "
        "where p.email = %s",
        (api.email("parent1"),),
    )[0][0]
    assert parent1_phone
    same_phone = apply(api, role="parent", email="new.parent@example.org", phone=parent1_phone)
    assert "already has an EduConnect account" in error(same_phone)["details"]["phone"][0]
    # Two new people cannot share a number either.
    assert (
        apply(api, role="parent", email="first@example.org", phone="9822200001").status_code == 201
    )
    second = apply(api, role="parent", email="second@example.org", phone="+91 98222 00001")
    assert "phone" in error(second)["details"]
    # Nothing was created for the refused attempts, and each was audited.
    assert (
        count(
            api,
            "select count(*) from public.profiles where email in (%s, %s)",
            ("new.parent@example.org", "second@example.org"),
        )
        == 0
    )
    assert api.emails == []
    # The email of an account still waiting for approval is in use as well.
    waiting = apply(api, role="parent", email="first@example.org", phone="9822200002")
    assert "email" in error(waiting)["details"]
    assert (
        count(
            api,
            "select count(*) from public.audit_logs where action = 'signup.submitted' "
            "and outcome = 'denied'",
        )
        == 4
    )


def test_admin_sees_when_the_name_does_not_match_the_record(api: ApiHarness) -> None:
    open_signup(api)
    email = "student.two@example.org"
    sql(
        api,
        "update public.students set email = %s where id = %s",
        (email, api.id("student2.student")),
    )
    apply(api, role="student", email=email, enrollment_no="2501002", full_name="Savi Jadhav")
    pending = data(api.get(f"/admin/signup-requests/{request_id(api, email)}", "admin.a"))
    [match] = pending["student_matches"]
    assert match["full_name"] == "Demo Student Two"
    assert match["name_matches"] is False


def test_ids_are_optional_and_the_admin_finds_the_record(api: ApiHarness) -> None:
    open_signup(api)
    # A student without an admission number waits; the admin is shown the record that
    # shares the email.
    email = "student.two@example.org"
    sql(
        api,
        "update public.students set email = %s where id = %s",
        (email, api.id("student2.student")),
    )
    assert apply(api, role="student", email=email, full_name="Demo Student Two").status_code == 201
    rid = request_id(api, email)
    pending = data(api.get(f"/admin/signup-requests/{rid}", "admin.a"))
    assert [m["id"] for m in pending["student_matches"]] == [api.id("student2.student")]
    assert pending["student_matches"][0]["name_matches"] is True
    approved = api.post(
        f"/admin/signup-requests/{rid}/approve",
        "admin.a",
        {"student_id": api.id("student2.student")},
    )
    assert approved.status_code == 200, approved.get_json()
    # A teacher without an employee ID waits; the admin gives the ID when approving.
    teacher = "no.id.teacher@example.org"
    assert apply(api, role="teacher", email=teacher, app="staff").status_code == 201
    trid = request_id(api, teacher)
    missing = api.post(f"/admin/signup-requests/{trid}/approve", "admin.a", {})
    assert "employee_no" in error(missing)["details"]
    done = api.post(f"/admin/signup-requests/{trid}/approve", "admin.a", {"employee_no": "EMP-900"})
    assert done.status_code == 200, done.get_json()


def test_approving_a_student_without_a_record_creates_the_record(api: ApiHarness) -> None:
    """No admission number and no matching record: the admin approves anyway, picking the
    course and the admission number; the student record is made from the application."""
    open_signup(api)
    email = "brand.new.student@example.org"
    assert apply(api, role="student", email=email, full_name="Brand New Student").status_code == 201
    rid = request_id(api, email)
    assert data(api.get(f"/admin/signup-requests/{rid}", "admin.a"))["student_matches"] == []

    # The course and the admission number are needed for a new record.
    missing = api.post(f"/admin/signup-requests/{rid}/approve", "admin.a", {})
    assert set(error(missing)["details"]) == {"enrollment_no", "course_id"}
    other_college = api.post(
        f"/admin/signup-requests/{rid}/approve",
        "admin.a",
        {"course_id": api.id("b.course"), "enrollment_no": "2509001"},
    )
    assert "course_id" in error(other_college)["details"]
    taken = api.post(
        f"/admin/signup-requests/{rid}/approve",
        "admin.a",
        {"course_id": api.id("a.course"), "enrollment_no": "2501002"},
    )
    assert taken.status_code == 409
    assert "enrollment_no" in error(taken)["details"]

    approved = api.post(
        f"/admin/signup-requests/{rid}/approve",
        "admin.a",
        {"course_id": api.id("a.course"), "enrollment_no": "2509001"},
    )
    assert approved.status_code == 200, approved.get_json()
    student_id = data(approved)["student_id"]
    record = sql(
        api,
        "select s.full_name, s.email, s.enrollment_no, s.course_id, p.status "
        "from public.students s join public.profiles p on p.id = s.profile_id where s.id = %s",
        (student_id,),
    )[0]
    assert record[:3] == ("Brand New Student", email, "2509001")
    assert str(record[3]) == api.id("a.course")
    assert record[4] == "active"
    # The new student gets a parent link code, like any approved student.
    assert (
        count(
            api,
            "select count(*) from public.student_link_codes where student_id = %s",
            (student_id,),
        )
        == 1
    )
    # Their own session opens up.
    me = login(api, email)
    token = {"Authorization": f"Bearer {data(me)['access_token']}"}
    assert api.client.get("/api/v1/me/link-code", headers=token).status_code == 200


def test_reject_then_apply_again(api: ApiHarness) -> None:
    open_signup(api)
    email = "rejected@example.org"
    rid = student_applies(api, email)
    response = api.post(
        f"/admin/signup-requests/{rid}/reject", "admin.a", {"reason": "Not enrolled here."}
    )
    assert response.status_code == 200
    denied = login(api, email)
    assert error(denied)["code"] == "account_rejected"
    assert "Not enrolled here." in error(denied)["message"]
    assert (
        count(
            api, "select count(*) from public.notifications where template_code = 'signup_rejected'"
        )
        == 1
    )

    again = apply(
        api, role="student", email=email, enrollment_no="2501002", password="Another-Passw0rd-8"
    )
    assert again.status_code == 201
    assert sql(api, "select status from public.profiles where email = %s", (email,)) == [
        ("pending",)
    ]
    # The newest password replaced the old one.
    assert login(api, email).status_code == 401
    assert login(api, email, password="Another-Passw0rd-8").status_code == 200
    assert sql(
        api,
        "select status from public.signup_requests where email = %s order by created_at",
        (email,),
    ) == [("rejected",), ("pending",)]


def test_admin_asks_for_more_information_and_the_applicant_answers(api: ApiHarness) -> None:
    open_signup(api)
    email = "unclear@example.org"
    rid = student_applies(api, email)
    blank = api.post(f"/admin/signup-requests/{rid}/request-info", "admin.a", {})
    assert "message" in error(blank)["details"]
    asked = api.post(
        f"/admin/signup-requests/{rid}/request-info",
        "admin.a",
        {"message": "Please give the admission number on your ID card."},
    )
    assert data(asked)["status"] == "needs_info"
    assert (
        count(
            api,
            "select count(*) from public.notifications where template_code = 'signup_needs_info'",
        )
        == 1
    )
    listed = data(api.get("/admin/signup-requests?status=needs_info", "admin.a"))
    assert [r["id"] for r in listed] == [rid]
    assert (
        count(api, "select count(*) from public.audit_logs where action = 'signup.info_requested'")
        == 1
    )

    # The account stays: the applicant still logs in and sees the question (Phase 2, S-12).
    signed_in = login(api, email)
    assert signed_in.status_code == 200
    headers = bearer(signed_in)
    me = data(api.client.get("/api/v1/auth/me", headers=headers))
    assert me["status"] == "pending"
    assert me["limited"] is True
    assert me["signup"]["status"] == "needs_info"
    assert me["signup"]["note"] == "Please give the admission number on your ID card."
    assert me["signup"]["reply"] is None

    empty = api.client.post("/api/v1/me/signup/reply", json={}, headers=headers)
    assert "message" in error(empty)["details"]
    answered = api.client.post(
        "/api/v1/me/signup/reply", json={"message": "It is 2501002."}, headers=headers
    )
    assert data(answered)["status"] == "pending"
    me = data(api.client.get("/api/v1/auth/me", headers=headers))
    assert me["signup"]["status"] == "pending"
    assert me["signup"]["reply"] == "It is 2501002."
    assert me["signup"]["replied_at"]
    # Back in the queue with the answer; the approvers were told.
    pending = data(api.get("/admin/signup-requests?status=pending", "admin.a"))
    assert [(r["id"], r["applicant_reply"]) for r in pending] == [(rid, "It is 2501002.")]
    assert (
        count(
            api,
            "select count(*) from public.notifications where source_id = %s "
            "and title like '%%answered your question'",
            (rid,),
        )
        == 1
    )
    assert (
        count(api, "select count(*) from public.audit_logs where action = 'signup.info_answered'")
        == 1
    )
    # Nothing left to answer now; the admin can approve as usual.
    again = api.client.post("/api/v1/me/signup/reply", json={"message": "Again"}, headers=headers)
    assert error(again)["code"] == "nothing_to_answer"
    approved = api.post(
        f"/admin/signup-requests/{rid}/approve",
        "admin.a",
        {"student_id": api.id("student2.student")},
    )
    assert approved.status_code == 200, approved.get_json()


def test_only_the_applicant_can_answer(api: ApiHarness) -> None:
    open_signup(api)
    rid = student_applies(api, "asked@example.org")
    api.post(f"/admin/signup-requests/{rid}/request-info", "admin.a", {"message": "Which class?"})
    # An approved student has nothing to answer and cannot answer someone else's question.
    refused = api.post("/me/signup/reply", "student1", {"message": "Class A"})
    assert error(refused)["code"] == "nothing_to_answer"
    assert api.post("/me/signup/reply", "admin.a", {"message": "x"}).status_code == 409


def test_teacher_waits_and_gets_no_classes(api: ApiHarness) -> None:
    open_signup(api)
    email = "new.teacher@example.org"
    response = apply(
        api,
        role="teacher",
        email=email,
        employee_no="EMP-901",
        department_id=api.id("a.dept"),
        designation="Lecturer",
        # Fields a teacher might try to grant themselves are ignored.
        permissions=["signups.approve"],
        role_override="COLLEGE_ADMIN",
        app="staff",
    )
    assert response.status_code == 201
    assert data(response)["user"]["role"] == "TEACHER"
    refused = api.client.get("/api/v1/admin/users", headers=bearer(response))
    assert error(refused)["code"] == "account_pending"
    rid = request_id(api, email)
    row = data(api.get(f"/admin/signup-requests/{rid}", "admin.a"))
    assert row["employee_no_taken"] is False
    assert row["department_name"]
    approved = api.post(f"/admin/signup-requests/{rid}/approve", "admin.a", {})
    assert approved.status_code == 200, approved.get_json()
    teacher = sql(
        api,
        "select t.employee_no, t.designation, p.role from public.teachers t "
        "join public.profiles p on p.id = t.profile_id where p.email = %s",
        (email,),
    )
    assert teacher == [("EMP-901", "Lecturer", "TEACHER")]
    assert login(api, email, app="staff").status_code == 200
    teacher_id = data(approved)["teacher_id"]
    assert (
        count(
            api,
            "select count(*) from public.teacher_assignments where teacher_id = %s",
            (teacher_id,),
        )
        == 0
    )
    assert (
        count(
            api,
            "select count(*) from public.profile_permissions pp join public.profiles p "
            "on p.id = pp.profile_id where p.email = %s",
            (email,),
        )
        == 0
    )


# --------------------------------------------------------------- deciding


def test_other_colleges_cannot_see_or_decide(api: ApiHarness) -> None:
    open_signup(api)
    rid = student_applies(api)
    assert api.get(f"/admin/signup-requests/{rid}", "admin.b").status_code == 404
    response = api.post(
        f"/admin/signup-requests/{rid}/approve",
        "admin.b",
        {"student_id": api.id("student2.student")},
    )
    assert response.status_code == 404
    info = api.post(f"/admin/signup-requests/{rid}/request-info", "admin.b", {"message": "x"})
    assert info.status_code == 404
    assert data(api.get("/admin/signup-requests", "admin.b")) == []
    assert api.get("/admin/signup-requests", "teacher1").status_code == 403
    assert api.get("/admin/signup-requests", "parent1").status_code == 403


def test_granted_teacher_can_decide(api: ApiHarness) -> None:
    open_signup(api)
    rid = student_applies(api)
    sql(
        api,
        "insert into public.profile_permissions (institution_id, profile_id, permission) "
        "values (%s, %s, 'signups.approve')",
        (api.id("inst_a"), api.id("teacher1")),
    )
    rows = data(api.get("/admin/signup-requests", "teacher1"))
    assert [r["id"] for r in rows] == [rid]


def test_approving_a_student_record_that_has_a_login_is_refused(api: ApiHarness) -> None:
    open_signup(api)
    rid = student_applies(api)
    response = api.post(
        f"/admin/signup-requests/{rid}/approve",
        "admin.a",
        {"student_id": api.id("student1.student")},
    )
    assert response.status_code == 409
    assert sql(api, "select status from public.signup_requests where id = %s", (rid,)) == [
        ("pending",)
    ]


# ------------------------------------------------------------- parents


def student_code(api: ApiHarness, handle: str = "student1") -> str:
    return str(data(api.get("/me/link-code", handle))["code"])


def test_parent_signup_with_a_child_code_then_link_approval(api: ApiHarness) -> None:
    open_signup(api)
    code = student_code(api, "student3")
    email = "new.parent@example.org"
    wrong = apply(
        api,
        role="parent",
        email=email,
        children=[{"code": "100000" if code != "100000" else "100001", "relationship": "mother"}],
    )
    assert "children" in error(wrong)["details"]

    response = apply(
        api, role="parent", email=email, children=[{"code": code, "relationship": "mother"}]
    )
    assert response.status_code == 201
    headers = bearer(response)
    rid = request_id(api, email)
    links = data(api.get("/admin/link-requests", "admin.a"))
    assert len(links) == 1
    assert links[0]["student_id"] == api.id("student3.student")
    assert links[0]["method"] == "code"  # the admin sees the child shared their code
    early = api.post(f"/admin/link-requests/{links[0]['id']}/approve", "admin.a", {})
    assert error(early)["code"] == "account_not_approved"

    # While waiting, the parent sees their own link requests, not the child.
    student_url = f"/api/v1/students/{api.id('student3.student')}"
    assert error(api.client.get(student_url, headers=headers))["code"] == "account_pending"
    waiting = data(api.client.get("/api/v1/me/link-requests", headers=headers))
    assert waiting[0]["status"] == "pending"

    assert api.post(f"/admin/signup-requests/{rid}/approve", "admin.a", {}).status_code == 200
    assert api.client.get(student_url, headers=headers).status_code == 404
    mine = data(api.client.get("/api/v1/me/link-requests", headers=headers))
    assert mine[0]["status"] == "pending"
    assert mine[0]["student_name"] is None

    approved = api.post(f"/admin/link-requests/{links[0]['id']}/approve", "admin.a", {})
    assert approved.status_code == 200, approved.get_json()
    assert api.client.get(student_url, headers=headers).status_code == 200
    mine = data(api.client.get("/api/v1/me/link-requests", headers=headers))
    assert mine[0]["status"] == "approved"
    assert mine[0]["student_name"]


def test_parent_signup_with_admission_numbers(api: ApiHarness) -> None:
    open_signup(api)
    email = "two.children@example.org"
    response = apply(
        api,
        role="parent",
        email=email,
        children=[
            {"admission_no": "2501002", "relationship": "father"},
            {"admission_no": "2501003", "relationship": "father"},
            {"admission_no": "2501003", "relationship": "father"},  # the same child twice
        ],
    )
    assert response.status_code == 201, response.get_json()
    assert sql(
        api,
        "select method, count(*) from public.parent_link_requests l join public.profiles p "
        "on p.id = l.parent_profile_id where p.email = %s group by method",
        (email,),
    ) == [("admission_no", 2)]
    links = data(api.get("/admin/link-requests", "admin.a"))
    assert {link["method"] for link in links} == {"admission_no"}


def test_waiting_parent_asks_for_another_child(api: ApiHarness) -> None:
    open_signup(api)
    response = apply(api, role="parent", email="later.child@example.org")
    headers = bearer(response)
    code = student_code(api, "student3")
    asked = api.client.post(
        "/api/v1/me/link-requests",
        headers=headers,
        json={"code": code, "relationship": "father"},
    )
    assert asked.status_code == 201, asked.get_json()
    student = f"/api/v1/students/{api.id('student3.student')}"
    assert error(api.client.get(student, headers=headers))["code"] == "account_pending"


def test_parent_can_attach_to_an_existing_parent_record(api: ApiHarness) -> None:
    open_signup(api)
    email = "parent.three@example.org"
    # parent3's number is on a record without a login, so it is free to use.
    response = apply(api, role="parent", email=email, phone="+919800000003")
    assert response.status_code == 201, response.get_json()
    rid = request_id(api, email)
    row = data(api.get(f"/admin/signup-requests/{rid}", "admin.a"))
    assert [m["id"] for m in row["parent_matches"]] == [api.id("parent3.parent")]
    approved = api.post(
        f"/admin/signup-requests/{rid}/approve", "admin.a", {"parent_id": api.id("parent3.parent")}
    )
    assert approved.status_code == 200
    headers = bearer(response)
    assert (
        api.client.get(
            f"/api/v1/students/{api.id('student2.student')}", headers=headers
        ).status_code
        == 200
    )


def test_signed_in_parent_adds_a_child(api: ApiHarness) -> None:
    code = student_code(api, "student1")
    already = api.post("/me/link-requests", "parent1", {"code": code, "relationship": "father"})
    assert error(already)["code"] == "already_linked"
    other = api.post("/me/link-requests", "parent.b", {"code": code, "relationship": "father"})
    assert other.status_code == 422

    code3 = student_code(api, "student3")
    created = api.post("/me/link-requests", "parent2", {"code": code3, "relationship": "mother"})
    assert created.status_code == 201
    duplicate = api.post(
        "/me/link-requests", "parent2", {"admission_no": "2501003", "relationship": "mother"}
    )
    assert error(duplicate)["code"] == "already_requested"
    request = created.get_json()["data"]["id"]
    assert api.delete(f"/me/link-requests/{request}", "parent2").status_code == 200

    by_number = api.post(
        "/me/link-requests", "parent2", {"admission_no": "2501003", "relationship": "mother"}
    )
    assert by_number.status_code == 201
    unknown = api.post(
        "/me/link-requests", "parent2", {"admission_no": "0000000", "relationship": "mother"}
    )
    assert "admission_no" in error(unknown)["details"]


def test_wrong_codes_lock_code_entry(api: ApiHarness) -> None:
    real = {student_code(api, "student1"), student_code(api, "student3")}
    wrong = [c for c in (str(n) for n in range(900000, 900020)) if c not in real]
    for code in wrong[:5]:
        response = api.post("/me/link-requests", "parent2", {"code": code, "relationship": "other"})
        assert response.status_code == 422
    locked = api.post("/me/link-requests", "parent2", {"code": wrong[5], "relationship": "other"})
    assert locked.status_code == 429
    assert error(locked)["code"] == "link_code_locked"
    assert (
        count(api, "select count(*) from public.audit_logs where action = 'link_request.failed'")
        == 5
    )


def test_regenerating_makes_the_old_code_stop_working(api: ApiHarness) -> None:
    old = student_code(api, "student3")
    new = data(api.post("/me/link-code/regenerate", "student3"))["code"]
    assert new != old
    response = api.post("/me/link-requests", "parent2", {"code": old, "relationship": "mother"})
    assert response.status_code == 422
    assert api.get("/me/link-code", "parent1").status_code == 403


def test_guardian_limit(api: ApiHarness) -> None:
    code = student_code(api, "student1")  # student1 already has parent1 and parent2
    for n in (4, 5):
        sql(
            api,
            "insert into public.parents (institution_id, full_name, phone) values (%s, %s, %s)",
            (api.id("inst_a"), f"Extra Guardian {n}", f"+9198000000{n}0"),
        )
    sql(
        api,
        "insert into public.student_parents (institution_id, student_id, parent_id, relationship)"
        " select %s, %s, id, 'other' from public.parents where full_name like 'Extra Guardian%%'",
        (api.id("inst_a"), api.id("student1.student")),
    )
    open_signup(api)
    full = apply(
        api,
        role="parent",
        email="fifth@example.org",
        children=[{"code": code, "relationship": "other"}],
    )
    assert full.status_code == 422
    assert "most guardians" in str(error(full)["details"])


def test_applicants_are_not_in_the_user_list(api: ApiHarness) -> None:
    open_signup(api)
    student_applies(api, "listed@example.org")
    users = data(api.get("/admin/users?q=listed", "admin.a"))
    assert users == []


# ------------------------------------------------------- Phase 10 (S-63..S-70)


def test_link_codes_are_hashed_expire_and_are_limited(api: ApiHarness) -> None:
    card = data(api.get("/me/link-code", "student3"))
    code = card["code"]
    assert card["status"] == "active"
    assert card["valid_hours"] == 48
    assert card["generations_left"] == 4  # the first code counts
    stored = sql(
        api,
        "select code_hash, code_secret from public.student_link_codes where student_id = %s",
        (api.id("student3.student"),),
    )[0]
    # S-66: never in plain text.
    assert code not in stored[0]
    assert code not in stored[1]

    # Expired: shown as expired, and it no longer matches.
    sql(
        api,
        "update public.student_link_codes set expires_at = now() - interval '1 minute' "
        "where student_id = %s",
        (api.id("student3.student"),),
    )
    expired = data(api.get("/me/link-code", "student3"))
    assert expired["status"] == "expired"
    assert expired["code"] is None
    wrong = api.post("/me/link-requests", "parent2", {"code": code, "relationship": "mother"})
    assert wrong.status_code == 422

    # A college can shorten the validity; new codes follow it.
    assert error(api.put("/admin/signup-settings", "admin.a", {"link_code_hours": 200}))["details"][
        "link_code_hours"
    ]
    assert api.put("/admin/signup-settings", "admin.a", {"link_code_hours": 6}).status_code == 200
    for left in (3, 2, 1, 0):
        fresh = data(api.post("/me/link-code/regenerate", "student3"))
        assert fresh["status"] == "active"
        assert fresh["generations_left"] == left
    assert fresh["valid_hours"] == 6
    hours = sql(
        api,
        "select extract(epoch from expires_at - now()) / 3600 from public.student_link_codes "
        "where student_id = %s",
        (api.id("student3.student"),),
    )[0][0]
    assert 5.9 < float(hours) <= 6
    limited = api.post("/me/link-code/regenerate", "student3")
    assert limited.status_code == 429
    assert error(limited)["code"] == "link_code_limit"
    # The live code still works.
    ok_request = api.post(
        "/me/link-requests", "parent2", {"code": fresh["code"], "relationship": "mother"}
    )
    assert ok_request.status_code == 201


def test_the_student_is_told_when_a_guardian_is_linked(api: ApiHarness) -> None:
    code = student_code(api, "student3")
    assert (
        api.post(
            "/me/link-requests", "parent2", {"code": code, "relationship": "mother"}
        ).status_code
        == 201
    )
    link = data(api.get("/admin/link-requests", "admin.a"))[0]
    assert api.post(f"/admin/link-requests/{link['id']}/approve", "admin.a", {}).status_code == 200
    titles = [n["title"] for n in data(api.get("/me/notifications", "student3"))]
    assert any(t.endswith("is now linked to you") for t in titles)


def test_students_see_guardians_and_ask_the_college_to_remove_one(api: ApiHarness) -> None:
    mine = data(api.get("/me/guardians", "student1"))
    by_name = {g["name"]: g for g in mine["guardians"]}
    assert len(by_name) == 2
    other = next(g for g in mine["guardians"] if not g["is_primary"])
    parent_id = other["parent_id"]
    assert "phone" not in other
    assert "email" not in other

    url = f"/me/guardians/{parent_id}/removal-request"
    assert "reason" in error(api.post(url, "student1", {}))["details"]
    assert api.post(url, "student1", {"reason": "Not my guardian any more."}).status_code == 201
    assert api.post(url, "student1", {"reason": "Again"}).status_code == 409
    not_linked = api.post(
        f"/me/guardians/{api.id('parent3.parent')}/removal-request", "student1", {"reason": "x"}
    )
    assert not_linked.status_code == 404
    assert api.get("/me/guardians", "parent1").status_code == 403

    queue = data(api.get("/admin/guardian-removals", "admin.a"))
    assert len(queue) == 1
    assert queue[0]["still_linked"] is True
    assert data(api.get("/admin/guardian-removals", "admin.b")) == []  # other college
    declined = api.post(
        f"/admin/guardian-removals/{queue[0]['id']}/reject", "admin.a", {"note": "Please visit."}
    )
    assert declined.status_code == 200, declined.get_json()
    again = api.post(f"/admin/guardian-removals/{queue[0]['id']}/approve", "admin.a", {})
    assert again.status_code == 409, again.get_json()

    # Withdraw a second request, then ask again and the college approves.
    second = data(api.post(url, "student1", {"reason": "Still wrong."}))
    waiting = next(r for r in second["removal_requests"] if r["status"] == "pending")
    assert api.delete(f"/me/guardian-removals/{waiting['id']}", "student1").status_code == 200
    assert api.delete(f"/me/guardian-removals/{waiting['id']}", "student1").status_code == 404
    api.post(url, "student1", {"reason": "Still wrong."})
    pending = data(api.get("/admin/guardian-removals", "admin.a"))[0]
    assert (
        api.post(f"/admin/guardian-removals/{pending['id']}/approve", "admin.a", {}).status_code
        == 200
    )
    after = data(api.get("/me/guardians", "student1"))
    assert len(after["guardians"]) == 1
    statuses = sorted(r["status"] for r in after["removal_requests"])
    assert statuses == ["approved", "cancelled", "rejected"]
    titles = [n["title"] for n in data(api.get("/me/notifications", "student1"))]
    assert "Guardian not removed" in titles
    assert any(t.endswith("is no longer linked to you") for t in titles)
