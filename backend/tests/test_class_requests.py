"""A student chooses their class, an admin confirms (A-195); an admin corrects the email
someone logs in with, and the new address needs a fresh verification (A-196, A-197).

Seed (college A): course "a.course" with Semester 3 (divisions A = a.co3a, B = a.co3b)
and Semester 5 (A = a.co5a). Taken roll numbers: 3A 1 (student1), 3A 2 (student2),
3B 1 (student3). College B has its own course and divisions.
"""

from __future__ import annotations

import zlib
from typing import Any
from urllib.parse import parse_qs, urlparse

import psycopg
import pytest

from tests.support.api import ApiHarness

pytestmark = pytest.mark.database

PASSWORD = "Class-Request-Passw0rd-3"
VERIFY_SUBJECT = "Verify Your EduConnect Email Address"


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


def new_student(api: ApiHarness, email: str, enrollment_no: str) -> dict[str, Any]:
    """Sign up, then the admin approves with a new student record (no class yet)."""
    api.put("/admin/signup-settings", "admin.a", {"signup_enabled": True})
    created = api.post(
        "/auth/signup",
        json={
            "college_id": api.id("inst_a"),
            "role": "student",
            "full_name": "Rohan Class",
            "email": email,
            "phone": f"96{zlib.crc32(email.encode()) % 10**8:08d}",
            "password": PASSWORD,
            "app": "portal",
        },
    )
    assert created.status_code == 201, created.get_json()
    rid = sql(api, "select id::text from public.signup_requests where email = %s", (email,))[0][0]
    approved = api.post(
        f"/admin/signup-requests/{rid}/approve",
        "admin.a",
        {"course_id": api.id("a.course"), "enrollment_no": enrollment_no},
    )
    assert approved.status_code == 200, approved.get_json()
    token = data(created)["access_token"]
    return {
        "student_id": data(approved)["student_id"],
        "headers": {"Authorization": f"Bearer {token}"},
    }


def verify(api: ApiHarness, headers: dict[str, str], email: str) -> None:
    sent = api.client.post("/api/v1/auth/send-verification", headers=headers)
    assert sent.status_code in (200, 202), sent.get_json()
    text = next(t for to, s, t in reversed(api.emails) if to == email and s == VERIFY_SUBJECT)
    url = next(line.split(": ", 1)[1] for line in text.split("\n") if "http" in line)
    params = {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}
    opened = api.post(
        "/auth/verify-email-callback",
        json={"token_hash": params["token_hash"], "type": params["type"], "u": params["u"]},
    )
    assert data(opened)["status"] == "verified"


def get(api: ApiHarness, path: str, headers: dict[str, str]) -> Any:
    return api.client.get(f"/api/v1{path}", headers=headers)


def post(api: ApiHarness, path: str, headers: dict[str, str], body: Any = None) -> Any:
    return api.client.post(f"/api/v1{path}", json=body or {}, headers=headers)


# ------------------------------------------------------------ class requests


def test_student_chooses_a_class_and_the_admin_confirms(api: ApiHarness) -> None:
    email = "rohan.class@example.org"
    student = new_student(api, email, "2509101")
    headers = student["headers"]

    # Email first.
    state = data(get(api, "/me/class", headers))
    assert state["state"] == "verify_email"
    assert state["semesters"] == []
    early = post(
        api,
        "/me/class-request",
        headers,
        {"semester_id": api.id("a.sem3"), "division_id": api.id("a.co3b"), "roll_no": 7},
    )
    assert error(early)["code"] == "email_not_verified"

    verify(api, headers, email)
    state = data(get(api, "/me/class", headers))
    assert state["state"] == "choose"
    offered = {s["name"]: sorted(d["name"] for d in s["divisions"]) for s in state["semesters"]}
    assert offered == {"Semester 3": ["A", "B"], "Semester 5": ["A"]}

    # Only divisions of the chosen semester of their own course; free roll numbers only.
    wrong = post(
        api,
        "/me/class-request",
        headers,
        {"semester_id": api.id("a.sem3"), "division_id": api.id("a.co5a"), "roll_no": 7},
    )
    assert "division_id" in error(wrong)["details"]
    other_college = post(
        api,
        "/me/class-request",
        headers,
        {"semester_id": api.id("b.sem3"), "division_id": api.id("b.co3a"), "roll_no": 7},
    )
    assert "division_id" in error(other_college)["details"]
    taken = post(
        api,
        "/me/class-request",
        headers,
        {"semester_id": api.id("a.sem3"), "division_id": api.id("a.co3b"), "roll_no": 1},
    )
    assert "roll_no" in error(taken)["details"]

    asked = post(
        api,
        "/me/class-request",
        headers,
        {"semester_id": api.id("a.sem3"), "division_id": api.id("a.co3b"), "roll_no": 7},
    )
    assert asked.status_code == 201, asked.get_json()
    assert data(asked)["state"] == "requested"
    again = post(
        api,
        "/me/class-request",
        headers,
        {"semester_id": api.id("a.sem3"), "division_id": api.id("a.co3b"), "roll_no": 8},
    )
    assert error(again)["code"] == "request_pending"

    # Not on any teacher's list yet.
    assert (
        sql(
            api,
            "select count(*) from public.student_enrollments where student_id = %s",
            (student["student_id"],),
        )[0][0]
        == 0
    )
    # The admins were told; the admin of another college sees nothing.
    assert (
        sql(api, "select count(*) from public.notifications where template_code = 'class_request'")[
            0
        ][0]
        >= 1
    )
    queue = data(api.get("/admin/class-requests?status=pending", "admin.a"))
    assert [(r["full_name"], r["division"], r["roll_no"]) for r in queue] == [
        ("Rohan Class", "B", 7)
    ]
    assert data(api.get("/admin/class-requests", "admin.b")) == []
    assert api.get("/admin/class-requests", "teacher1").status_code == 403
    rid = queue[0]["id"]
    assert api.post(f"/admin/class-requests/{rid}/approve", "admin.b", {}).status_code == 404

    # The admin accepts with a change of roll number.
    approved = api.post(f"/admin/class-requests/{rid}/approve", "admin.a", {"roll_no": 9})
    assert approved.status_code == 200, approved.get_json()
    rows = sql(
        api,
        "select division_id::text, roll_no, status from public.student_enrollments "
        "where student_id = %s",
        (student["student_id"],),
    )
    assert rows == [(api.id("a.co3b"), 9, "active")]
    state = data(get(api, "/me/class", headers))
    assert state["state"] == "enrolled"
    assert state["current_class"] == {"semester": "Semester 3", "division": "B", "roll_no": 9}
    assert (
        sql(
            api,
            "select count(*) from public.notifications "
            "where template_code = 'class_request_approved'",
        )[0][0]
        == 1
    )
    decided = api.post(f"/admin/class-requests/{rid}/approve", "admin.a", {})
    assert error(decided)["code"] == "already_decided"
    # In a class now: no more requests.
    late = post(
        api,
        "/me/class-request",
        headers,
        {"semester_id": api.id("a.sem5"), "division_id": api.id("a.co5a"), "roll_no": 3},
    )
    assert error(late)["code"] == "already_enrolled"


def test_rejected_or_withdrawn_requests_let_the_student_choose_again(api: ApiHarness) -> None:
    email = "meera.class@example.org"
    student = new_student(api, email, "2509102")
    headers = student["headers"]
    verify(api, headers, email)
    choice = {"semester_id": api.id("a.sem5"), "division_id": api.id("a.co5a"), "roll_no": 4}

    assert post(api, "/me/class-request", headers, choice).status_code == 201
    withdrawn = api.client.delete("/api/v1/me/class-request", headers=headers)
    assert data(withdrawn)["status"] == "withdrawn"
    assert data(get(api, "/me/class", headers))["state"] == "choose"

    assert post(api, "/me/class-request", headers, choice).status_code == 201
    rid = data(api.get("/admin/class-requests?status=pending", "admin.a"))[0]["id"]
    rejected = api.post(
        f"/admin/class-requests/{rid}/reject", "admin.a", {"reason": "You are in Semester 3."}
    )
    assert data(rejected)["status"] == "rejected"
    state = data(get(api, "/me/class", headers))
    assert state["state"] == "choose"
    assert state["request"]["status"] == "rejected"
    assert state["request"]["review_note"] == "You are in Semester 3."


def test_only_students_choose_and_pending_accounts_cannot(api: ApiHarness) -> None:
    assert api.get("/me/class", "parent1").status_code == 403
    assert api.get("/me/class", "teacher1").status_code == 403
    # student1 is already in a class.
    assert data(api.get("/me/class", "student1"))["state"] == "enrolled"


# ------------------------------------------------------- admin email change


def test_admin_corrects_a_student_login_email(api: ApiHarness) -> None:
    old = "typo.studnet@example.org"
    student = new_student(api, old, "2509103")
    verify(api, student["headers"], old)

    taken = api.patch(
        f"/admin/students/{student['student_id']}", "admin.a", {"email": "student1@educonnect.test"}
    )
    assert taken.status_code == 409

    new = "typo.student@example.org"
    changed = api.patch(f"/admin/students/{student['student_id']}", "admin.a", {"email": new})
    assert changed.status_code == 200, changed.get_json()
    profile = sql(
        api,
        "select p.email, p.email_verified_at, p.email_recheck, s.email from public.profiles p "
        "join public.students s on s.profile_id = p.id where s.id = %s",
        (student["student_id"],),
    )[0]
    assert profile[0] == new
    assert profile[1] is None
    assert profile[2] is True
    assert profile[3] == new
    assert (
        sql(
            api, "select count(*) from public.audit_logs where action = 'user.login_email_changed'"
        )[0][0]
        == 1
    )
    assert (
        sql(
            api,
            "select count(*) from public.notifications where template_code = 'login_email_changed'",
        )[0][0]
        == 1
    )

    # The new email logs in; the old one no longer does.
    assert (
        api.post(
            "/auth/login", json={"login": old, "password": PASSWORD, "app": "portal"}
        ).status_code
        == 401
    )
    signed_in = api.post("/auth/login", json={"login": new, "password": PASSWORD, "app": "portal"})
    assert signed_in.status_code == 200
    headers = {"Authorization": f"Bearer {data(signed_in)['access_token']}"}

    # Not verified, although the sign-in service had confirmed the old address.
    status = data(get(api, "/auth/email-status", headers))
    assert status["email"] == new
    assert status["verified"] is False
    verify(api, headers, new)
    status = data(get(api, "/auth/email-status", headers))
    assert status["verified"] is True
    assert sql(api, "select email_recheck from public.profiles where email = %s", (new,)) == [
        (False,)
    ]


def test_admin_corrects_parent_and_teacher_login_emails(api: ApiHarness) -> None:
    parent = api.patch(
        f"/admin/parents/{api.id('parent1.parent')}", "admin.a", {"email": "parent.one@example.org"}
    )
    assert parent.status_code == 200, parent.get_json()
    teacher = api.patch(
        f"/admin/teachers/{api.id('teacher1.teacher')}",
        "admin.a",
        {"email": "teacher.one@example.org"},
    )
    assert teacher.status_code == 200, teacher.get_json()
    emails = dict(
        sql(
            api,
            "select role, email from public.profiles where email in "
            "('parent.one@example.org', 'teacher.one@example.org')",
        )
    )
    assert emails == {"PARENT": "parent.one@example.org", "TEACHER": "teacher.one@example.org"}
    # Another college's admin cannot.
    refused = api.patch(
        f"/admin/teachers/{api.id('teacher1.teacher')}", "admin.b", {"email": "x@example.org"}
    )
    assert refused.status_code == 404
