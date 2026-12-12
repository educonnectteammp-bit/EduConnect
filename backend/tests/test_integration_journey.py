"""Integration: one new student's term, through every module (Phase 11).

Each module has its own tests; this one checks they are wired together. Everything
starts from people the office creates through the API (a new teacher, student and
guardian who then set their passwords and sign in), so nothing relies on the seed's
shortcuts. External providers are the mock email and WhatsApp providers; the Brevo
webhook is called with its real payload shape and secret.

Checklist items (Phase 11 prompt) are marked [n].
"""

from __future__ import annotations

import io
import json
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg
import pytest

from tests.support.api import ApiHarness
from tests.test_announcements import create as create_notice
from tests.test_announcements import feed_titles
from tests.test_announcements import publish as publish_notice
from tests.test_exams import entry, save, scheduled_exam, sheet
from tests.test_fees import TODAY, daily
from tests.test_fees import settings as fee_settings
from tests.test_forms import ANSWERS, published_form, run_reminders
from tests.test_notification_engine import (  # noqa: F401 (napi is a fixture)
    Engine,
    approve,
    brevo_post,
    deliveries,
    napi,
)

PDF = b"%PDF-1.4\n%test document\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"
PASSWORD = "Journey-Pass-2026"


def data(response: Any) -> Any:
    assert response.status_code in (200, 201), response.get_json()
    return response.get_json()["data"]


def sql(api: ApiHarness, query: str, params: Any = None) -> list[tuple[Any, ...]]:
    with psycopg.connect(api.db.url) as conn:
        cursor = conn.execute(query, params)
        rows = cursor.fetchall() if cursor.description else []
        conn.commit()
        return rows


def sign_in(api: ApiHarness, handle: str, email: str, app: str) -> None:
    """Follow the invite: set a password from the emailed link, then sign in."""
    token_hash = next(r[2] for r in reversed(api.provider.sent_resets) if r[0] == email)
    reset = api.client.post(
        "/api/v1/auth/password/reset", json={"token_hash": token_hash, "new_password": PASSWORD}
    )
    assert reset.status_code == 200, reset.get_json()
    login = api.client.post(
        "/api/v1/auth/login", json={"email": email, "password": PASSWORD, "app": app}
    )
    api.tokens[handle] = data(login)


def report_rows(api: ApiHarness, key: str, **filters: Any) -> list[list[Any]]:
    query = "&".join(f"{k}={v}" for k, v in filters.items())
    return data(api.get(f"/reports/{key}?{query}", "admin.a"))["table"]["rows"]


def mentions(rows: list[list[Any]], text: str) -> bool:
    return any(text in str(cell) for row in rows for cell in row)


@pytest.mark.database
def test_a_new_students_term_through_every_module(napi: ApiHarness) -> None:  # noqa: F811
    api = napi
    co3a = api.id("a.co3a")

    # ------------------------------------------------------------------ people [1-4]
    teacher = data(
        api.post(
            "/admin/teachers",
            "admin.a",
            {
                "full_name": "Meera Joshi",
                "email": "meera.joshi@educonnect.test",
                "phone": "98220 11111",
                "employee_no": "EMP-100",
                "designation": "Lecturer",
                "joined_on": "2026-07-01",
                "department_id": api.id("a.dept"),
            },
        )
    )
    sign_in(api, "meera", "meera.joshi@educonnect.test", "staff")
    data(
        api.post(
            "/admin/assignments",
            "admin.a",
            {
                "teacher_id": teacher["id"],
                "division_id": co3a,
                "assignment_type": "subject",
                "subject_id": api.id("a.dbm"),
            },
        )
    )

    student = data(
        api.post(
            "/admin/students",
            "admin.a",
            {
                "enrollment_no": "2501050",
                "full_name": "Kiran More",
                "date_of_birth": "2008-03-14",
                "gender": "female",
                "phone": "9876543210",
                "email": "kiran.more@educonnect.test",
                "course_id": api.id("a.course"),
                "enrollment": {"semester_id": api.id("a.sem3"), "division_id": co3a, "roll_no": 50},
            },
        )
    )
    sid = student["id"]
    data(api.post(f"/admin/students/{sid}/portal-access", "admin.a"))
    sign_in(api, "kiran", "kiran.more@educonnect.test", "portal")

    guardian = data(
        api.post(
            "/admin/parents",
            "admin.a",
            {
                "full_name": "Rekha More",
                "phone": "+919811113333",
                "email": "rekha.more@educonnect.test",
                "create_login": True,
                "link": {"student_id": sid, "relationship": "mother"},
            },
        )
    )
    sign_in(api, "rekha", "rekha.more@educonnect.test", "portal")
    # The new teacher's class list now has the new student; the guardian sees only her.
    roster = data(api.get(f"/divisions/{co3a}/students", "meera"))
    assert sid in {s["id"] for s in roster["students"]}
    children = data(api.get("/portal/students", "rekha"))
    assert [c["id"] for c in children] == [sid]
    assert api.get(f"/students/{api.id('student1.student')}", "rekha").status_code in (403, 404)

    # The guardian agrees to WhatsApp messages; the college's template is approved.
    data(
        api.put(
            f"/admin/notifications/parents/{guardian['id']}/preferences",
            "admin.a",
            {"whatsapp_consent": True, "consent_source": "admission_form"},
        )
    )
    approve(api, "attendance_low")

    # ------------------------------------------------------------- attendance [5-7]
    def lecture(who: str, day: Any, kiran: str, reason: str | None = None) -> Any:
        body: dict[str, Any] = {
            "division_id": co3a,
            "subject_id": api.id("a.dbm"),
            "session_date": day.isoformat(),
            "period_no": 3,
            "records": [
                {"student_id": api.id("student1.student"), "status": "present"},
                {"student_id": api.id("student2.student"), "status": "present"},
                {"student_id": sid, "status": kiran},
            ],
        }
        if reason:
            body["reason"] = reason
        return data(api.post("/attendance/sessions", who, body))

    # Nine past lectures from the paper register (6 present, 3 absent), then today.
    for index, status in enumerate(["present"] * 6 + ["absent"] * 3):
        lecture("admin.a", TODAY - timedelta(days=30 - index), status, "From the paper register")
    today = lecture("meera", TODAY, "absent")
    alerts = sql(
        api,
        "select event_type, condition from public.attendance_alert_events "
        "where student_id = %s and subject_id is null",
        (sid,),
    )
    assert [a[0] for a in alerts] == ["crossed_below"]
    assert alerts[0][1]["percentage"] == 60.0  # 6 of 10
    assert today["alert_events"]
    short = report_rows(api, "attendance-shortage")
    assert mentions(short, "Kiran More")

    # ---------------------------------------------- notifications and webhooks [19, 21]
    engine = Engine(api)
    engine.run()
    rekha_mail = [
        d
        for d in deliveries(api, "channel = 'email'")
        if d["destination"] == "rekha.more@educonnect.test"
    ]
    assert rekha_mail
    assert {d["status"] for d in rekha_mail} == {"accepted"}
    sent = rekha_mail[0]
    assert any(m.to_email == "rekha.more@educonnect.test" for m in engine.email.sent)
    delivered = {
        "event": "delivered",
        "email": "rekha.more@educonnect.test",
        "message-id": sent["provider_message_id"],
        "ts_epoch": int(datetime.now(UTC).timestamp() * 1000),
    }
    assert data(brevo_post(api, delivered))["applied"] == 1
    after = next(d for d in deliveries(api) if d["id"] == sent["id"])
    assert after["status"] == "delivered"
    # [20] WhatsApp, with the approved template, to the guardian's number.
    whatsapp = [
        d
        for d in deliveries(api, "channel = 'whatsapp' and template_code = 'attendance_low'")
        if d["parent_id"] == guardian["id"]
    ]
    assert [d["status"] for d in whatsapp] == ["accepted", "accepted"]  # overall + DBM
    assert whatsapp[0]["destination"] == "+919811113333"
    assert any(m.to_phone == "+919811113333" for m in engine.whatsapp.sent)

    # ----------------------------------------------------------------- fees [8-10]
    fee_settings(api, fee_reminder_days=7, fee_overdue_reminder_days=7)
    structure = data(
        api.post(
            "/admin/fees/structures",
            "admin.a",
            {
                "academic_year_id": api.id("a.year"),
                "course_id": api.id("a.course"),
                "semester_number": 3,
                "name": "Semester 3 tuition fee",
                "category": "tuition",
                "amount": "15000",
                "due_date": (TODAY + timedelta(days=3)).isoformat(),
            },
        )
    )
    data(
        api.post(
            f"/admin/fees/structures/{structure['id']}/assign",
            "admin.a",
            {"division_ids": [co3a]},
        )
    )
    fees = data(
        api.get(
            f"/admin/fees/student-fees?structure_id={structure['id']}&student_id={sid}", "admin.a"
        )
    )
    fee_id = fees[0]["id"]
    data(
        api.post(
            f"/admin/fees/student-fees/{fee_id}/payments",
            "admin.a",
            {"amount": "5000", "method": "cash"},
        )
    )
    assert data(api.get(f"/admin/fees/student-fees/{fee_id}", "admin.a"))["balance"] == 10000
    family_fees = data(api.get(f"/fees/students/{sid}", "rekha"))
    assert family_fees["summary"]["paid"] == 5000
    assert family_fees["summary"]["balance"] == 10000
    assert api.get(f"/fees/students/{api.id('student1.student')}", "rekha").status_code == 404

    # A failing mailbox for the reminder, to follow retries [10, 22, 23].
    sql(
        api,
        "update public.parents set email = 'rekha.more+down@educonnect.test' where id = %s",
        (guardian["id"],),
    )
    assert daily(api, TODAY)["reminders"]["upcoming"] >= 1
    reminder = sql(
        api,
        "select n.template_code from public.notifications n "
        "join public.notification_recipients r on r.notification_id = n.id "
        "where r.parent_id = %s and n.category = 'fee'",
        (guardian["id"],),
    )
    assert sorted(r[0] for r in reminder) == ["fee_payment_confirmation", "fee_upcoming"]
    start = datetime.now(UTC)
    for day in range(5):
        engine.run(at=start + timedelta(days=day))
    failing = [
        d
        for d in deliveries(api, "channel = 'email' and template_code = 'fee_upcoming'")
        if d["destination"].startswith("rekha.more+down")
    ]
    assert len(failing) == 1
    assert failing[0]["status"] == "dead"
    sql(
        api,
        "update public.parents set email = 'rekha.more@educonnect.test' where id = %s",
        (guardian["id"],),
    )
    retried = data(api.post(f"/admin/notifications/deliveries/{failing[0]['id']}/retry", "admin.a"))
    assert retried["queued"] == [failing[0]["id"]]
    engine.run(at=start + timedelta(days=5))
    log = data(api.get(f"/admin/notifications/deliveries/{failing[0]['id']}", "admin.a"))
    assert log["status"] == "accepted"
    assert len(log["attempts"]) == 6  # five failures kept, then the retry

    # ------------------------------------------------------------- results [11-13]
    ctx = scheduled_exam(api)
    dsu, dbm = ctx["dsu"]["id"], ctx["dbm"]["id"]
    kiran = {"student_id": sid}
    save(
        api,
        "teacher1",
        sheet(dsu, "co3a", api),
        [
            entry(api, "student1", 25, 60),
            entry(api, "student2", 20, 50),
            {**kiran, "internal_marks": 20, "external_marks": 55},
        ],
    )
    save(
        api,
        "meera",
        sheet(dbm, "co3a", api),
        [
            entry(api, "student1", 20, 50),
            entry(api, "student2", 20, 40),
            {**kiran, "internal_marks": 18, "external_marks": 50},
        ],
    )
    save(api, "admin.a", sheet(dsu, "co3b", api), [entry(api, "student3", 15, 40)])
    save(api, "teacher2", sheet(dbm, "co3b", api), [entry(api, "student3", 12, 28)])
    for user, paper, division in (
        ("teacher1", dsu, "co3a"),
        ("meera", dbm, "co3a"),
        ("admin.a", dsu, "co3b"),
        ("teacher2", dbm, "co3b"),
    ):
        data(api.post(sheet(paper, division, api) + "/submit", user))
    # Nothing is visible before publication.
    assert data(api.get(f"/results/students/{sid}", "kiran"))["results"] == []
    data(api.post(f"/admin/exams/{ctx['id']}/publish", "admin.a"))
    for user in ("kiran", "rekha"):
        mine = data(api.get(f"/results/students/{sid}/exams/{ctx['id']}", user))
        assert mine["percentage"] == 71.5  # (20+55+18+50) / 200
    assert api.get(f"/results/students/{sid}", "parent1").status_code == 404

    # ------------------------------------------------------------------ forms [14-17]
    form = published_form(api)
    assignment = sql(
        api,
        "select id::text from public.student_form_assignments where form_id = %s "
        "and student_id = %s",
        (form["id"], sid),
    )[0][0]
    submitted = api.client.post(
        f"/api/v1/portal/forms/{assignment}/submit",
        headers=api.headers("kiran"),
        data={
            "response": json.dumps(ANSWERS),
            "doc_income_certificate": (io.BytesIO(PDF), "income.pdf"),
        },
        content_type="multipart/form-data",
    )
    assert submitted.status_code == 201, submitted.get_json()
    status = {f["title"]: f["status"] for f in data(api.get("/portal/forms", "rekha"))["forms"]}
    assert status["Scholarship application"] == "submitted"
    sql(
        api,
        "update public.forms set due_at = now() + interval '20 hours' where id = %s",
        (form["id"],),
    )
    counts = run_reminders(api)
    assert counts["form_due"] >= 1  # the classmates who have not submitted
    reminded = sql(
        api,
        "select count(*) from public.notifications n "
        "join public.notification_recipients r on r.notification_id = n.id "
        "where r.parent_id = %s and n.template_code = 'form_due'",
        (guardian["id"],),
    )
    assert reminded == [(0,)]  # Kiran has submitted: her mother is not reminded

    # ----------------------------------------------------------- announcements [18]
    notice = create_notice(api)
    publish_notice(api, notice["id"])
    for user in ("kiran", "rekha"):
        assert "Annual sports day" in feed_titles(api, user)

    # ------------------------------------------------------------------ queries [25]
    query = data(
        api.post(
            "/portal/queries",
            "rekha",
            {"category": "fee", "subject": "Receipt", "message": "Please send the receipt."},
        )
    )
    data(
        api.post(
            f"/staff/queries/{query['id']}/respond",
            "admin.a",
            {"response": "Receipt sent to your email."},
        )
    )
    seen = data(api.get(f"/portal/queries/{query['id']}", "rekha"))
    assert seen["response"] == "Receipt sent to your email."
    assert api.get(f"/portal/queries/{query['id']}", "parent1").status_code == 404

    # ---------------------------------------------------------------- portals [24]
    for user in ("kiran", "rekha"):
        assert "Kiran More" in json.dumps(data(api.get("/portal/dashboard", user)))

    # ---------------------------------------------------------------- reports [26]
    assert mentions(report_rows(api, "students", student_id=sid), "2501050")
    day = TODAY.isoformat()
    assert mentions(report_rows(api, "fee-collection", **{"from": day, "to": day}), "Kiran More")
    assert mentions(report_rows(api, "exam-results", examination_id=ctx["id"]), "Kiran More")
    assert mentions(report_rows(api, "form-submissions", form_id=form["id"]), "Kiran More")
    history = report_rows(api, "parent-communication", parent_id=guardian["id"])
    assert {(row[1], row[5]) for row in history if row[2] == "Attendance"} >= {
        ("Email", "Delivered"),
        ("WhatsApp", "Accepted"),
    }
