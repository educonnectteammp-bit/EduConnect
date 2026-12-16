"""Phase 9: parent and student portals, queries and contact details.

Seed (college A): student1 (login) and student2 (no login) in CO3-A, student3 (login)
in CO3-B. parent1 -> student1 and student3; parent2 -> student1; parent3 (no login) ->
student2. College B has student.b and parent.b. teacher1 teaches CO3-A, teacher2 CO3-B.

The security rule this file exists for: changing a student id in a request must never
reach another family's records. Every portal read and write is tried with a student
the caller is not linked to, in the same college and in another one, and must answer
404 exactly like a student that does not exist.
"""

from __future__ import annotations

import uuid
from typing import Any

import psycopg
import pytest

from tests.support.api import ApiHarness
from tests.support.db import TEST_PASSWORD
from tests.test_exams import enter_all, scheduled_exam

PDF = b"%PDF-1.4\n%test document\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"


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


def student_urls(api: ApiHarness, handle: str) -> list[str]:
    """Every portal read that takes a student id."""
    sid = api.id(f"{handle}.student")
    return [
        f"/portal/dashboard?student_id={sid}",
        f"/students/{sid}",
        f"/attendance/reports/students/{sid}",
        f"/fees/students/{sid}",
        f"/results/students/{sid}",
        f"/results/students/{sid}/progress",
        f"/documents/students/{sid}",
        f"/portal/forms?student_id={sid}",
    ]


# ====================================================================== relationships


@pytest.mark.database
def test_parents_see_only_linked_children_and_can_switch(api: ApiHarness) -> None:
    one = data(api.get("/portal/dashboard", "parent1"))
    names = [s["full_name"] for s in one["students"]]
    assert names == ["Demo Student One", "Demo Student Three"]
    assert {s["relationship"] for s in one["students"]} == {"father"}
    # The first child by name is shown when none is chosen.
    assert one["selected_student_id"] == api.id("student1.student")
    assert one["student"]["profile"]["full_name"] == "Demo Student One"

    switched = data(
        api.get(f"/portal/dashboard?student_id={api.id('student3.student')}", "parent1")
    )
    assert switched["selected_student_id"] == api.id("student3.student")
    assert switched["student"]["profile"]["division_name"]

    two = data(api.get("/portal/dashboard", "parent2"))
    assert [s["full_name"] for s in two["students"]] == ["Demo Student One"]
    assert two["students"][0]["relationship"] == "mother"

    listed = data(api.get("/portal/students", "parent1"))
    assert len(listed) == 2


@pytest.mark.database
def test_a_student_sees_only_themselves(api: ApiHarness) -> None:
    me = data(api.get("/portal/dashboard", "student1"))
    assert [s["full_name"] for s in me["students"]] == ["Demo Student One"]
    assert me["student"]["profile"]["relationship"] is None
    for url in student_urls(api, "student3"):
        response = api.get(url, "student1")
        assert response.status_code == 404, url


@pytest.mark.database
@pytest.mark.parametrize(
    ("user", "target"),
    [
        ("parent2", "student3"),  # same college, not linked
        ("parent2", "student2"),  # same college, someone else's child
        ("parent1", "student.b"),  # another college
        ("parent.b", "student1"),
        ("student3", "student1"),
    ],
)
def test_changing_the_student_id_never_reaches_another_family(
    api: ApiHarness, user: str, target: str
) -> None:
    for url in student_urls(api, target):
        response = api.get(url, user)
        assert response.status_code == 404, (url, response.get_json())
        # Same answer as a student that does not exist: nothing to probe.
        assert error(response)["code"] == "not_found"
    upload = api.upload(
        f"/documents/students/{api.id(f'{target}.student')}",
        user,
        "proof.pdf",
        PDF,
        title="Identity proof",
        category="identity",
    )
    assert upload.status_code == 404
    query = api.post(
        "/portal/queries",
        user,
        {
            "category": "general",
            "subject": "Probe",
            "message": "Hello",
            "student_id": api.id(f"{target}.student"),
        },
    )
    assert query.status_code == 404
    assert sql(api, "select count(*) from public.feedback_queries")[0][0] == 0
    assert (
        sql(
            api,
            "select count(*) from public.documents where student_id = %s",
            (api.id(f"{target}.student"),),
        )[0][0]
        == 0
    )


@pytest.mark.database
def test_unknown_and_malformed_ids_look_the_same(api: ApiHarness) -> None:
    missing = api.get(f"/portal/dashboard?student_id={uuid.uuid4()}", "parent1")
    assert missing.status_code == 404
    malformed = api.get("/portal/dashboard?student_id=not-a-uuid", "parent1")
    assert malformed.status_code == 404


@pytest.mark.database
def test_staff_cannot_use_portal_endpoints(api: ApiHarness) -> None:
    for user in ("teacher1", "admin.a"):
        assert api.get("/portal/dashboard", user).status_code == 403
        assert api.get("/portal/profile", user).status_code == 403
        assert api.get("/portal/queries", user).status_code == 403
    assert api.get("/portal/dashboard").status_code == 401


# ====================================================================== dashboard


@pytest.mark.database
def test_dashboard_shows_real_attendance_fees_forms_and_notices(api: ApiHarness) -> None:
    from database.seed import seed_activity

    with psycopg.connect(api.db.url) as conn:
        seed_activity(conn, api.db.ids)
    dash = data(api.get("/portal/dashboard", "parent1"))["student"]
    attendance = dash["attendance"]
    assert attendance["threshold"] > 0
    assert attendance["overall"]["counted"] > 0
    assert attendance["subjects"]
    assert attendance["is_short"] == bool(
        attendance["overall"]["is_short"] or attendance["short_subjects"]
    )
    days = attendance["days"]
    overall = attendance["overall"]
    marked = overall["present"] + overall["absent"] + overall["approved_leave"]
    assert 0 < days["working"] <= marked
    assert days["working"] == days["present"] + days["absent"] + days["leave"]
    fees = dash["fees"]
    assert fees["visibility"] == "full"
    assert fees["pending"]
    assert all(f["display_status"] in ("unpaid", "partial", "overdue") for f in fees["pending"])
    assert dash["forms"]["summary"]["to_do"] >= 0
    assert {d["kind"] for d in dash["deadlines"]} <= {"fee", "form", "exam", "event"}
    dates = [d["date"] for d in dash["deadlines"]]
    assert dates == sorted(dates)


@pytest.mark.database
def test_students_fee_view_follows_the_college_setting(api: ApiHarness) -> None:
    sql(
        api,
        "update public.institutions set settings = settings || "
        '\'{"fee_student_visibility": "hidden"}\' where id = %s',
        (api.id("inst_a"),),
    )
    student = data(api.get("/portal/dashboard", "student1"))["student"]
    assert student["fees"] == {"visibility": "hidden"}
    parent = data(api.get("/portal/dashboard", "parent1"))["student"]
    assert parent["fees"]["visibility"] == "full"


@pytest.mark.database
def test_unpublished_marks_never_reach_the_portal(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    enter_all(api, ctx, submit=True)
    for user in ("parent1", "student1"):
        results = data(api.get("/portal/dashboard", user))["student"]["results"]
        assert results["latest"] is None
        assert results["published_count"] == 0
        assert results["progress"]["trend"] == []
        # The scheduled examination is shown, with its timetable and no marks.
        upcoming = results["upcoming"][0]
        assert upcoming["id"] == ctx["id"]
        assert "total_obtained" not in str(upcoming)
        sid = api.id("student1.student")
        assert api.get(f"/results/students/{sid}/exams/{ctx['id']}", user).status_code == 404

    data(api.post(f"/admin/exams/{ctx['id']}/publish", "admin.a"))
    results = data(api.get("/portal/dashboard", "parent1"))["student"]["results"]
    assert results["latest"]["percentage"] == 77.5
    assert results["progress"]["trend"][0]["percentage"] == 77.5


@pytest.mark.database
def test_inbox_belongs_to_the_caller(api: ApiHarness) -> None:
    sql(
        api,
        """
        with n as (
            insert into public.notifications
                (institution_id, category, title, body, status, planned_at)
            values (%(i)s, 'general', 'Hello parent one', 'Body', 'sent', now()) returning id
        )
        insert into public.notification_recipients
            (institution_id, notification_id, profile_id, student_id)
        select %(i)s, n.id, %(p)s, %(s)s from n
        """,
        {
            "i": api.id("inst_a"),
            "p": api.id("parent1"),
            "s": api.id("student1.student"),
        },
    )
    mine = api.get("/me/notifications", "parent1")
    items = data(mine)
    assert items[0]["student_name"] == "Demo Student One"
    assert mine.get_json()["meta"]["unread"] == 1
    other = api.post(f"/me/notifications/{items[0]['id']}/read", "parent2")
    assert other.status_code == 404
    assert data(api.post(f"/me/notifications/{items[0]['id']}/read", "parent1"))["read"]
    assert api.get("/me/notifications", "parent1").get_json()["meta"]["unread"] == 0
    dash = data(api.get("/portal/dashboard", "parent1"))
    assert dash["notifications"]["unread"] == 0


@pytest.mark.database
def test_inbox_search_categories_archive_and_sender(api: ApiHarness) -> None:
    """S-40..S-42 (A-202): categories from what each message records, search, archive."""
    sql(
        api,
        """
        insert into public.notifications
            (id, institution_id, category, priority, title, body, status, planned_at, data,
             created_by, template_code)
        values
            ('00000000-0000-4000-8000-0000000000a1', %(i)s, 'fee', 'normal',
             'Fee due soon', 'Semester fee due on 20 December', 'sent', now(), '{}', null,
             'fee_due'),
            ('00000000-0000-4000-8000-0000000000a2', %(i)s, 'announcement', 'important',
             'Sports day', 'Annual sports day on the ground', 'sent', now(),
             '{"kind": "event"}', %(admin)s, 'announcement_published'),
            ('00000000-0000-4000-8000-0000000000a3', %(i)s, 'form', 'normal',
             'Fill the scholarship form', 'Closes Friday', 'sent', now(), '{}', null,
             'form_assigned')
        """,
        {"i": api.id("inst_a"), "admin": api.id("admin.a")},
    )
    sql(
        api,
        """
        insert into public.notification_recipients
            (institution_id, notification_id, profile_id, student_id)
        select %(i)s, id, %(p)s, %(s)s from public.notifications
        where id::text like '00000000-0000-4000-8000-0000000000a%%'
        """,
        {
            "i": api.id("inst_a"),
            "p": api.id("student1"),
            "s": api.id("student1.student"),
            "admin": api.id("admin.a"),
        },
    )

    def inbox(query: str = "") -> list[dict]:
        return data(api.get(f"/me/notifications{query}", "student1"))

    by_title = {n["title"]: n for n in inbox()}
    assert by_title["Fee due soon"]["inbox_category"] == "fees"
    assert by_title["Sports day"]["inbox_category"] == "events"
    assert by_title["Fill the scholarship form"]["inbox_category"] == "academic"
    # The sender: the staff member, or the college for automatic messages.
    assert by_title["Sports day"]["automatic"] is False
    assert by_title["Fee due soon"]["automatic"] is True
    assert by_title["Fee due soon"]["sender"]  # the college's name

    assert [n["title"] for n in inbox("?category=events")] == ["Sports day"]
    assert [n["title"] for n in inbox("?category=important")] == ["Sports day"]
    assert [n["title"] for n in inbox("?q=scholarship")] == ["Fill the scholarship form"]
    assert inbox("?q=%25") == []  # the user's wildcards are plain text

    fee = by_title["Fee due soon"]["id"]
    assert api.post(f"/me/notifications/{fee}/archive", "parent1").status_code == 404
    data(api.post(f"/me/notifications/{fee}/archive", "student1"))
    assert "Fee due soon" not in [n["title"] for n in inbox()]
    archived = inbox("?archived=true")
    assert [n["title"] for n in archived] == ["Fee due soon"]
    assert archived[0]["read_at"] is not None  # archiving marks it read
    data(api.post(f"/me/notifications/{fee}/unarchive", "student1"))
    assert "Fee due soon" in [n["title"] for n in inbox()]


# ====================================================================== documents


@pytest.mark.database
def test_families_upload_documents_only_for_their_own_students(api: ApiHarness) -> None:
    s3 = api.id("student3.student")
    uploaded = api.upload(
        f"/documents/students/{s3}",
        "parent1",
        "aadhaar.pdf",
        PDF,
        title="Aadhaar card",
        category="identity",
    )
    assert uploaded.status_code == 201, uploaded.get_json()
    doc = data(uploaded)
    assert doc["verification_status"] == "pending"
    assert "storage_path" not in doc
    own = api.upload(
        f"/documents/students/{api.id('student1.student')}",
        "student1",
        "mark.pdf",
        PDF,
        title="SSC marksheet",
        category="marksheet",
    )
    assert own.status_code == 201
    # The other parent of student3? There is none: parent2 is not linked.
    assert api.get(f"/documents/{doc['id']}/file", "parent2").status_code == 404
    assert api.get(f"/documents/{doc['id']}/file", "student1").status_code == 404
    assert api.get(f"/documents/{doc['id']}/file", "student3").status_code == 200
    summary = data(api.get(f"/portal/dashboard?student_id={s3}", "parent1"))["student"]
    assert summary["documents"]["pending"] == 1
    bad = api.upload(
        f"/documents/students/{s3}",
        "parent1",
        "virus.exe",
        b"MZ\x90\x00",
        title="Bad file",
        category="other",
    )
    assert bad.status_code == 422


# ====================================================================== queries


def _query(api: ApiHarness, user: str, student: str | None = "student1", **extra: Any) -> dict:
    body: dict[str, Any] = {
        "category": "attendance",
        "subject": "Absent on Monday",
        "message": "My child was unwell on Monday. Please mark the leave.",
        **extra,
    }
    if student:
        body["student_id"] = api.id(f"{student}.student")
    response = api.post("/portal/queries", user, body)
    assert response.status_code == 201, response.get_json()
    return data(response)


@pytest.mark.database
def test_query_lifecycle_through_admin_and_assigned_teacher(api: ApiHarness) -> None:
    q = _query(api, "parent2")
    assert q["status"] == "open"
    assert q["student_name"] == "Demo Student One"
    assert q["relationship"] == "mother"
    assert "assigned_to" not in q

    # Other families never see it.
    assert api.get(f"/portal/queries/{q['id']}", "parent1").status_code == 404
    assert api.get(f"/portal/queries/{q['id']}", "student1").status_code == 404
    assert data(api.get("/portal/queries", "parent1"))["queries"] == []

    # The office queue.
    queue = api.get("/staff/queries?status=active", "admin.a")
    assert [r["id"] for r in data(queue)] == [q["id"]]
    assert queue.get_json()["meta"]["counts"]["unassigned"] == 1
    assert api.get(f"/staff/queries/{q['id']}", "admin.b").status_code == 404
    detail = data(api.get(f"/staff/queries/{q['id']}", "admin.a"))
    assert detail["guardians"]  # the office can call back

    # Teachers see nothing until it is assigned, and cannot assign.
    assert data(api.get("/staff/queries", "teacher1")) == []
    assert api.get(f"/staff/queries/{q['id']}", "teacher1").status_code == 404
    refused = api.post(
        f"/staff/queries/{q['id']}/assign", "teacher1", {"assigned_to": api.id("teacher1")}
    )
    assert refused.status_code == 403

    bad = api.post(
        f"/staff/queries/{q['id']}/assign", "admin.a", {"assigned_to": api.id("teacher.b")}
    )
    assert bad.status_code == 422
    assigned = data(
        api.post(
            f"/staff/queries/{q['id']}/assign",
            "admin.a",
            {"assigned_to": api.id("teacher1"), "priority": "high"},
        )
    )
    assert assigned["status"] == "in_progress"
    assert assigned["assigned_to_name"] == "Demo Teacher One"

    # Only the assigned teacher sees it, and without guardian contacts (A-30).
    assert api.get(f"/staff/queries/{q['id']}", "teacher2").status_code == 404
    mine = data(api.get(f"/staff/queries/{q['id']}", "teacher1"))
    assert "guardians" not in mine
    assert mine["can_respond"]
    assert not mine["can_assign"]
    replied = data(
        api.post(
            f"/staff/queries/{q['id']}/respond",
            "teacher1",
            {"response": "Leave recorded. Please send the medical note."},
        )
    )
    assert replied["status"] == "resolved"

    # The sender reads the reply and gets an in-app notice that is never emailed.
    seen = data(api.get(f"/portal/queries/{q['id']}", "parent2"))
    assert seen["response"].startswith("Leave recorded")
    assert seen["responded_by_name"] == "Demo Teacher One"
    inbox = data(api.get("/me/notifications", "parent2"))
    assert inbox[0]["link"] == f"/queries/{q['id']}"
    assert (
        sql(
            api,
            "select count(*) from public.notification_deliveries d join public.notifications n"
            " on n.id = d.notification_id where n.template_code = 'query_reply'",
        )[0][0]
        == 0
    )
    assert (
        sql(
            api,
            "select planned_at is not null from public.notifications"
            " where template_code = 'query_reply'",
        )[0][0]
        is True
    )

    closed = data(api.post(f"/portal/queries/{q['id']}/close", "parent2"))
    assert closed["status"] == "closed"
    assert api.post(f"/portal/queries/{q['id']}/close", "parent2").status_code == 409
    late = api.post(f"/staff/queries/{q['id']}/respond", "teacher1", {"response": "More"})
    assert late.status_code == 409
    reopened = data(api.post(f"/staff/queries/{q['id']}/status", "admin.a", {"status": "open"}))
    assert reopened["status"] == "open"
    actions = {
        r[0]
        for r in sql(
            api,
            "select action from public.audit_logs where entity_id = %s",
            (q["id"],),
        )
    }
    assert {
        "query.submitted",
        "query.assigned",
        "query.responded",
        "query.closed_by_sender",
        "query.status_changed",
    } <= actions


@pytest.mark.database
def test_a_students_query_is_always_about_themselves(api: ApiHarness) -> None:
    q = _query(api, "student1", student=None, category="exam", subject="Revaluation")
    assert q["student_id"] == api.id("student1.student")
    general = _query(api, "parent1", student=None, category="suggestion", subject="Canteen")
    assert general["student_id"] is None
    invalid = api.post("/portal/queries", "parent1", {"category": "nonsense", "subject": "x"})
    assert invalid.status_code == 422
    assert set(error(invalid)["details"]) >= {"category", "subject", "message"}


# ====================================================================== contact details


@pytest.mark.database
def test_parents_change_phones_at_once_but_not_email_or_name(api: ApiHarness) -> None:
    profile = data(api.get("/portal/profile", "parent2"))
    assert profile["editable"] == ["phone", "whatsapp_phone"]
    refused = api.patch(
        "/portal/profile", "parent2", {"email": "new@example.org", "full_name": "Someone Else"}
    )
    assert refused.status_code == 422
    assert set(error(refused)["details"]) == {"email", "full_name"}

    changed = data(api.patch("/portal/profile", "parent2", {"phone": "98765 43210"}))
    assert changed["details"]["phone"] == "+919876543210"
    assert changed["whatsapp_needs_consent"] is False

    # Opt in for the number on record, then change it: consent does not follow.
    data(api.put("/me/notification-preferences", "parent2", {"whatsapp_consent": True}))
    moved = data(api.patch("/portal/profile", "parent2", {"whatsapp_phone": "+919811112222"}))
    assert moved["whatsapp_needs_consent"] is True
    prefs = data(api.get("/me/notification-preferences", "parent2"))
    assert prefs["whatsapp"]["number"] == "+919811112222"
    assert prefs["whatsapp"]["consent"]["status"] == "no_consent"

    audit = sql(
        api,
        "select count(*) from public.audit_logs where action = 'portal.contact_updated'"
        " and actor_profile_id = %s",
        (api.id("parent2"),),
    )
    assert audit[0][0] == 2
    assert api.patch("/portal/profile", "parent2", {"phone": "12"}).status_code == 422


@pytest.mark.database
def test_email_changes_wait_for_the_office(api: ApiHarness) -> None:
    created = api.post(
        "/portal/profile/email-request", "parent2", {"email": "Mother.New@Example.org"}
    )
    assert created.status_code == 201, created.get_json()
    assert data(created)["email_request"]["new_value"] == "mother.new@example.org"
    again = api.post("/portal/profile/email-request", "parent2", {"email": "x@example.org"})
    assert again.status_code == 409
    # Nothing changed yet.
    assert (
        sql(api, "select email from public.parents where id = %s", (api.id("parent2.parent"),))[0][
            0
        ]
        == "parent2@educonnect.test"
    )

    listing = api.get("/admin/contact-requests", "admin.a")
    rows = data(listing)
    assert listing.get_json()["meta"]["pending"] == 1
    assert rows[0]["children"] == "Demo Student One"
    assert data(api.get("/admin/contact-requests", "admin.b")) == []
    assert (
        api.post(f"/admin/contact-requests/{rows[0]['id']}/approve", "admin.b").status_code == 404
    )
    assert api.get("/admin/contact-requests", "teacher1").status_code == 403

    approved = data(api.post(f"/admin/contact-requests/{rows[0]['id']}/approve", "admin.a", {}))
    assert approved["status"] == "approved"
    assert (
        api.post(f"/admin/contact-requests/{rows[0]['id']}/approve", "admin.a").status_code == 409
    )
    assert (
        sql(api, "select email from public.profiles where id = %s", (api.id("parent2"),))[0][0]
        == "mother.new@example.org"
    )
    # The sign-in moved with it.
    signed_in = api.client.post(
        "/api/v1/auth/login",
        json={"email": "mother.new@example.org", "password": TEST_PASSWORD, "app": "portal"},
    )
    assert signed_in.status_code == 200, signed_in.get_json()
    assert "admin_update_email" in api.provider.calls


@pytest.mark.database
def test_office_rejects_with_a_reason_and_duplicates_are_refused(api: ApiHarness) -> None:
    data(api.post("/portal/profile/email-request", "parent2", {"email": "parent1@educonnect.test"}))
    rid = data(api.get("/admin/contact-requests", "admin.a"))[0]["id"]
    clash = api.post(f"/admin/contact-requests/{rid}/approve", "admin.a", {})
    assert clash.status_code == 409
    no_reason = api.post(f"/admin/contact-requests/{rid}/reject", "admin.a", {})
    assert no_reason.status_code == 422
    data(api.post(f"/admin/contact-requests/{rid}/reject", "admin.a", {"note": "Already used"}))
    profile = data(api.get("/portal/profile", "parent2"))
    assert profile["email_request"] is None
    assert profile["last_decision"]["status"] == "rejected"
    assert profile["last_decision"]["decision_note"] == "Already used"
    # Withdrawing works only while a request waits.
    data(api.post("/portal/profile/email-request", "parent2", {"email": "m2@example.org"}))
    assert data(api.delete("/portal/profile/email-request", "parent2"))["email_request"] is None
    assert api.delete("/portal/profile/email-request", "parent2").status_code == 404


@pytest.mark.database
def test_students_change_phone_and_address_but_not_email(api: ApiHarness) -> None:
    profile = data(api.get("/portal/profile", "student1"))
    assert profile["kind"] == "student"
    assert profile["details"]["enrollment_no"] == "2501001"
    updated = data(
        api.patch(
            "/portal/profile", "student1", {"phone": "9123456780", "address": "12 MG Road, Sangli"}
        )
    )
    assert updated["details"]["phone"] == "+919123456780"
    assert updated["details"]["address"] == "12 MG Road, Sangli"
    refused = api.patch("/portal/profile", "student1", {"email": "me@example.org"})
    assert refused.status_code == 422
    assert "office" in error(refused)["details"]["email"][0]
    assert (
        api.post(
            "/portal/profile/email-request", "student1", {"email": "me@example.org"}
        ).status_code
        == 422
    )
    # The edit reached only the student's own record.
    other = sql(
        api, "select phone from public.students where id = %s", (api.id("student3.student"),)
    )
    assert other[0][0] is None


def test_attendance_days_count_each_day_once() -> None:
    """A-198: lectures are marked one by one; the dashboard counts days."""
    from services.attendance_policy import day_counts as _days

    def lecture(day: str, status: str, session: str = "submitted") -> dict[str, str]:
        return {"session_date": day, "status": status, "session_status": session}

    history = [
        lecture("2026-12-01", "present"),
        lecture("2026-12-01", "absent"),  # present for part of the day: a present day
        lecture("2026-12-02", "absent"),
        lecture("2026-12-02", "absent"),
        lecture("2026-12-03", "approved_leave"),
        lecture("2026-12-04", "present", session="open"),  # not taken place yet
    ]
    assert _days(history) == {"working": 3, "present": 1, "leave": 1, "absent": 1}
    assert _days([]) == {"working": 0, "present": 0, "leave": 0, "absent": 0}


@pytest.mark.database
def test_printing_a_result_follows_the_college_setting(api: ApiHarness) -> None:
    """S-33 / A-200: printing is offered only when the college allows it."""
    ctx = scheduled_exam(api)
    enter_all(api, ctx, submit=True)
    data(api.post(f"/admin/exams/{ctx['id']}/publish", "admin.a"))
    path = f"/results/students/{api.id('student1.student')}/exams/{ctx['id']}"
    assert data(api.get(path, "student1"))["printable"] is False
    sql(
        api,
        "update public.institutions set settings = settings || "
        "'{\"results_print_enabled\": true}' where id = %s",
        (api.id("inst_a"),),
    )
    assert data(api.get(path, "student1"))["printable"] is True
    assert data(api.get(path, "parent1"))["printable"] is True


# ====================================================================== Phase 8 (A-204)


@pytest.mark.database
def test_questions_take_follow_ups_and_files(api: ApiHarness) -> None:
    q = _query(api, "parent2", category="admission", subject="Admission documents")
    assert q["category_label"] == "Admission"
    assert q["status_label"] == "Submitted"
    url = f"/portal/queries/{q['id']}"

    # A file on the question: private to the sender and the office.
    added = api.upload(f"{url}/attachments", "parent2", "leave.pdf", PDF)
    assert added.status_code == 201, added.get_json()
    files = data(added)["attachments"]
    assert [f["original_name"] for f in files] == ["leave.pdf"]
    file_id = files[0]["id"]
    assert api.get(f"/portal/queries/attachments/{file_id}/file", "parent2").status_code == 200
    assert api.get(f"/portal/queries/attachments/{file_id}/file", "parent1").status_code == 404
    assert api.get(f"/staff/queries/attachments/{file_id}/file", "admin.a").status_code == 200
    assert api.get(f"/staff/queries/attachments/{file_id}/file", "admin.b").status_code == 404
    assert api.get(f"/staff/queries/attachments/{file_id}/file", "teacher1").status_code == 404
    assert api.upload(f"{url}/attachments", "parent1", "x.pdf", PDF).status_code == 404
    bad = api.upload(f"{url}/attachments", "parent2", "x.exe", b"MZ\x90\x00not a pdf")
    assert bad.status_code == 422
    staff_view = data(api.get(f"/staff/queries/{q['id']}", "admin.a"))
    assert [f["id"] for f in staff_view["attachments"]] == [file_id]

    # The office answers; a follow-up sends it back to the queue.
    answered = api.post(
        f"/staff/queries/{q['id']}/respond",
        "admin.a",
        {"response": "Bring the originals on Monday.", "resolve": True},
    )
    assert answered.status_code == 200, answered.get_json()
    assert data(api.get(url, "parent2"))["status_label"] == "Answered"
    more = api.post(f"{url}/messages", "parent2", {"message": "Which originals exactly?"})
    assert more.status_code == 201, more.get_json()
    after = data(more)
    assert after["status"] == "open"
    assert after["history"][-1]["kind"] == "follow_up"
    assert after["history"][-1]["body"] == "Which originals exactly?"
    assert api.post(f"{url}/messages", "parent1", {"message": "x"}).status_code == 404
    assert api.post(f"{url}/messages", "parent2", {"message": " "}).status_code == 422
    staff_history = data(api.get(f"/staff/queries/{q['id']}", "admin.a"))["history"]
    assert any(e["kind"] == "follow_up" for e in staff_history)

    # Closed: no more messages or files.
    data(api.post(f"{url}/close", "parent2"))
    closed = data(api.get(url, "parent2"))
    assert closed["can_follow_up"] is False
    assert api.post(f"{url}/messages", "parent2", {"message": "Again"}).status_code == 409
    assert api.upload(f"{url}/attachments", "parent2", "y.pdf", PDF).status_code == 409


@pytest.mark.database
def test_students_ask_the_office_to_correct_their_details(api: ApiHarness) -> None:
    profile = data(api.get("/portal/profile", "student1"))
    assert {c["value"] for c in profile["correctable"]} == {"full_name", "date_of_birth", "email"}
    assert profile["corrections"] == []

    asked = api.post(
        "/portal/profile/corrections",
        "student1",
        {"field": "full_name", "value": "Demo Student Prime", "note": "Spelling on my 10th"},
    )
    assert asked.status_code == 201, asked.get_json()
    waiting = data(asked)["corrections"][0]
    assert waiting["status"] == "pending"
    assert waiting["old_value"] == "Demo Student One"
    again = api.post(
        "/portal/profile/corrections", "student1", {"field": "full_name", "value": "Other Name"}
    )
    assert again.status_code == 409
    same = api.post(
        "/portal/profile/corrections",
        "student1",
        {"field": "full_name", "value": "Demo Student One"},
    )
    assert same.status_code == 422
    bad_date = api.post(
        "/portal/profile/corrections", "student1", {"field": "date_of_birth", "value": "31/02"}
    )
    assert bad_date.status_code == 422
    assert (
        api.post(
            "/portal/profile/corrections", "parent1", {"field": "full_name", "value": "X Y"}
        ).status_code
        == 404
    )
    dob = data(
        api.post(
            "/portal/profile/corrections",
            "student1",
            {"field": "date_of_birth", "value": "2008-04-05"},
        )
    )
    dob_id = next(c["id"] for c in dob["corrections"] if c["field"] == "date_of_birth")
    assert api.delete(f"/portal/profile/corrections/{dob_id}", "student3").status_code in (
        403,
        404,
    )
    assert data(api.delete(f"/portal/profile/corrections/{dob_id}", "student1"))

    # The office queue shows it with the student's name and decides it.
    queue = api.get("/admin/contact-requests?status=pending", "admin.a")
    row = next(r for r in data(queue) if r["id"] == waiting["id"])
    assert row["requester_kind"] == "student"
    assert row["student_name"] == "Demo Student One"
    assert row["field_label"] == "Full name"
    assert api.get("/admin/contact-requests", "admin.b").status_code == 200
    assert waiting["id"] not in [
        r["id"] for r in data(api.get("/admin/contact-requests", "admin.b"))
    ]
    approved = api.post(f"/admin/contact-requests/{waiting['id']}/approve", "admin.a", {})
    assert approved.status_code == 200, approved.get_json()
    details = data(api.get("/portal/profile", "student1"))["details"]
    assert details["full_name"] == "Demo Student Prime"
    names = sql(
        api,
        "select s.full_name, p.full_name from public.students s "
        "join public.profiles p on p.id = s.profile_id where s.id = %s",
        (api.id("student1.student"),),
    )
    assert names == [("Demo Student Prime", "Demo Student Prime")]
