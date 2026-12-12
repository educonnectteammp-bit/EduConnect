"""Phase 10: reports, analytics, query history and audit logs.

Seed (college A): student1 and student2 in CO3-A, student3 in CO3-B; seed_activity adds
ten DSU lectures in CO3-A (student2 below 75%), a Semester 3 tuition fee with two
payments, an examination and a scholarship form. College B is the other college.

What this file proves:
  * every one of the 14 reports runs, and its CSV export holds exactly the rows of
    the JSON report (export accuracy), the PDF is a PDF, and downloads are audited;
  * totals equal what the database holds, computed independently with SQL;
  * filters narrow the rows, and bad, unknown or missing filters answer 422, while an
    id from another college answers 404;
  * only administrators reach reports and analytics;
  * query history keeps every reply, internal notes stay internal, and the history and
    the audit log cannot be changed.
"""

from __future__ import annotations

import csv
import io
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import psycopg
import pytest

from tests.support.api import ApiHarness
from tests.test_exams import enter_all, scheduled_exam
from tests.test_notification_engine import (  # noqa: F401  (napi is a fixture)
    Engine,
    deliveries,
    napi,
    produce,
)
from utils.exports import _safe_cell

PDF = b"%PDF-1.4\n%test document\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"

KEYS = (
    "students",
    "attendance-daily",
    "attendance-monthly",
    "attendance-subject",
    "attendance-shortage",
    "fee-collection",
    "fee-pending",
    "fee-defaulters",
    "exam-results",
    "academic-performance",
    "form-submissions",
    "incomplete-documents",
    "notification-delivery",
    "parent-communication",
)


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


def activity(api: ApiHarness) -> None:
    from database.seed import seed_activity

    with psycopg.connect(api.db.url) as conn:
        seed_activity(conn, api.db.ids)


def report(api: ApiHarness, key: str, user: str = "admin.a", **filters: Any) -> dict[str, Any]:
    query = "&".join(f"{k}={v}" for k, v in filters.items())
    return data(api.get(f"/reports/{key}?{query}", user))


def csv_rows(api: ApiHarness, key: str, **filters: Any) -> list[list[str]]:
    query = "&".join(f"{k}={v}" for k, v in {**filters, "format": "csv"}.items())
    response = api.get(f"/reports/{key}?{query}", "admin.a")
    assert response.status_code == 200, response.data[:300]
    assert response.mimetype == "text/csv"
    text = response.data.decode("utf-8-sig")
    lines = list(csv.reader(io.StringIO(text)))
    # Title, subtitle lines, a blank line, the header, then the rows.
    header = lines.index([]) + 1
    return lines[header + 1 :]


def minimal_filters(api: ApiHarness, key: str, exam_id: str | None = None) -> dict[str, str]:
    today = date.today()
    return {
        "attendance-daily": {"from": (today - timedelta(days=1)).isoformat()},
        "attendance-monthly": {"from": today.isoformat(), "division_id": api.id("a.co3a")},
        "attendance-subject": {"division_id": api.id("a.co3a"), "subject_id": api.id("a.dsu")},
        "exam-results": {"examination_id": exam_id or ""},
        "parent-communication": {"parent_id": api.id("parent1.parent")},
    }.get(key, {})


def published_exam(api: ApiHarness) -> str:
    ctx = scheduled_exam(api)
    enter_all(api, ctx, submit=True)
    data(api.post(f"/admin/exams/{ctx['id']}/publish", "admin.a"))
    return str(ctx["id"])


# ====================================================================== catalogue and access


@pytest.mark.database
def test_catalogue_lists_the_fourteen_reports(api: ApiHarness) -> None:
    catalogue = data(api.get("/reports", "admin.a"))
    assert tuple(r["key"] for r in catalogue) == KEYS
    for entry in catalogue:
        assert set(entry["required"]) <= set(entry["filters"])
    options = data(api.get("/reports/options", "admin.a"))
    # Only this college's records are offered.
    assert {d["id"] for d in options["divisions"]} >= {api.id("a.co3a"), api.id("a.co3b")}
    assert api.id("b.co3a") not in {d["id"] for d in options["divisions"]}
    assert options["notification_types"]
    assert options["delivery_statuses"]


@pytest.mark.database
@pytest.mark.parametrize("user", ["teacher1", "parent1", "student1"])
def test_only_administrators_reach_reports_and_analytics(api: ApiHarness, user: str) -> None:
    for path in (
        "/reports",
        "/reports/options",
        "/reports/students",
        "/reports/students?format=csv",
        "/analytics",
    ):
        assert api.get(path, user).status_code == 403, path
    assert api.get("/reports/students").status_code == 401
    assert api.get("/analytics").status_code == 401


@pytest.mark.database
def test_every_report_runs_and_its_csv_matches_the_json(api: ApiHarness) -> None:
    activity(api)
    exam_id = published_exam(api)
    for key in KEYS:
        filters = minimal_filters(api, key, exam_id)
        body = report(api, key, **filters)
        table = body["table"]
        assert table["title"], key
        assert table["columns"], key
        assert all(len(row) == len(table["columns"]) for row in table["rows"]), key
        exported = csv_rows(api, key, **filters)
        # The CSV neutralises cells that a spreadsheet would run as a formula.
        assert exported == [[_safe_cell(v) for v in row] for row in table["rows"]], key
        pdf = api.get(
            f"/reports/{key}?"
            + "&".join(f"{k}={v}" for k, v in {**filters, "format": "pdf"}.items()),
            "admin.a",
        )
        assert pdf.status_code == 200, key
        assert pdf.data.startswith(b"%PDF"), key
        assert "attachment" in pdf.headers["Content-Disposition"]
    exports = sql(
        api,
        "select metadata ->> 'report', metadata ->> 'format' from public.audit_logs "
        "where action = 'report.exported' and institution_id = %s",
        (api.id("inst_a"),),
    )
    assert {r[0] for r in exports} == set(KEYS)
    assert {r[1] for r in exports} == {"csv", "pdf"}


@pytest.mark.database
def test_filters_are_validated(api: ApiHarness) -> None:
    cases = [
        ("/reports/students?subject_id=" + api.id("a.dsu"), "subject_id"),  # not used here
        ("/reports/students?division_id=not-a-uuid", "division_id"),
        ("/reports/attendance-daily", "from"),  # required
        ("/reports/fee-collection?from=2026-12-10&to=2026-12-01", "to"),
        ("/reports/fee-collection?from=2024-01-01&to=2026-12-01", "from"),  # too long
        ("/reports/students?status=expelled", "status"),
        ("/reports/notification-delivery?delivery_status=lost", "delivery_status"),
        ("/reports/notification-delivery?notification_type=nope", "notification_type"),
        ("/reports/students?format=xlsx", "format"),
        ("/analytics?from=31-12-2026", "from"),
    ]
    for path, field in cases:
        response = api.get(path, "admin.a")
        assert response.status_code == 422, path
        assert field in error(response)["details"], (path, error(response))
    assert api.get("/reports/no-such-report", "admin.a").status_code == 404


@pytest.mark.database
def test_ids_from_another_college_answer_not_found(api: ApiHarness) -> None:
    for path in (
        f"/reports/students?division_id={api.id('b.co3a')}",
        f"/reports/students?student_id={api.id('student.b.student')}",
        f"/reports/fee-pending?department_id={api.id('b.dept')}",
        f"/reports/parent-communication?parent_id={api.id('parent.b.parent')}",
        f"/analytics?course_id={api.id('b.course')}",
    ):
        response = api.get(path, "admin.a")
        assert response.status_code == 404, path
        assert error(response)["code"] == "not_found"


# ====================================================================== totals


@pytest.mark.database
def test_student_report_totals_and_filters_match_the_database(api: ApiHarness) -> None:
    everyone = report(api, "students")
    (expected,) = sql(
        api,
        "select count(*) from public.students where institution_id = %s and deleted_at is null",
        (api.id("inst_a"),),
    )[0]
    assert everyone["summary"]["students"] == expected == len(everyone["table"]["rows"])

    division = report(api, "students", division_id=api.id("a.co3a"))
    (in_division,) = sql(
        api,
        "select count(distinct student_id) from public.student_enrollments where division_id = %s",
        (api.id("a.co3a"),),
    )[0]
    assert division["summary"]["students"] == in_division
    names = {row[1] for row in division["table"]["rows"]}
    assert "Demo Student Three" not in names  # CO3-B

    one = report(api, "students", student_id=api.id("student1.student"))
    assert [row[0] for row in one["table"]["rows"]] == [
        sql(
            api,
            "select enrollment_no from public.students where id = %s",
            (api.id("student1.student"),),
        )[0][0]
    ]
    # Guardians are listed with their relationship and phone.
    assert "father" in one["table"]["rows"][0][-1]


@pytest.mark.database
def test_fee_reports_add_up_to_the_ledger(api: ApiHarness) -> None:
    activity(api)
    inst = api.id("inst_a")
    collection = report(api, "fee-collection", **{"from": date.today().replace(day=1).isoformat()})
    (paid,) = sql(
        api,
        "select coalesce(sum(amount), 0) from public.fee_payments where institution_id = %s "
        "and status = 'completed' and verification_status = 'verified'",
        (inst,),
    )[0]
    assert Decimal(str(collection["summary"]["collected"])) == Decimal(paid)
    assert collection["table"]["rows"][-1][0] == "Total collected"
    assert collection["table"]["rows"][-1][-2] == f"{Decimal(paid):.2f}"

    pending = report(api, "fee-pending")
    (balance,) = sql(
        api,
        "select coalesce(sum(balance), 0) from public.student_fees where institution_id = %s "
        "and deleted_at is null and status in ('unpaid', 'partial') and balance > 0",
        (inst,),
    )[0]
    assert Decimal(str(pending["summary"]["outstanding"])) == Decimal(balance)

    # Nothing is overdue yet; move one fee's due date into the past.
    assert report(api, "fee-defaulters")["summary"]["students"] == 0
    sql(
        api,
        "update public.student_fees set due_date = current_date - 10 where id = ("
        " select id from public.student_fees where student_id = %s limit 1)",
        (api.id("student2.student"),),
    )
    defaulters = report(api, "fee-defaulters")
    assert defaulters["summary"]["students"] == 1
    assert defaulters["table"]["rows"][0][0] == "Demo Student Two"
    assert defaulters["table"]["rows"][0][7] == 10  # days overdue
    overdue = report(api, "fee-pending", status="overdue")
    assert overdue["summary"]["overdue_count"] == overdue["summary"]["fees"] == 1

    # A filter on another division leaves nothing of CO3-A.
    other = report(api, "fee-pending", division_id=api.id("a.co5a"))
    assert other["summary"]["fees"] == 0


@pytest.mark.database
def test_shortage_report_uses_the_attendance_records(api: ApiHarness) -> None:
    activity(api)
    body = report(api, "attendance-shortage")
    short = {row[3] for row in body["table"]["rows"]}
    assert "Demo Student Two" in short
    assert "Demo Student One" not in short
    assert body["summary"]["threshold"] == 75
    for row in body["table"]["rows"]:
        assert float(row[7]) < 75
    # The subject filter keeps subject rows only.
    by_subject = report(api, "attendance-shortage", subject_id=api.id("a.dsu"))
    assert {row[4] for row in by_subject["table"]["rows"]} == {"DSU Data Structures Using C"}
    # CO3-B has no lectures, so nobody there is short.
    assert report(api, "attendance-shortage", division_id=api.id("a.co3b"))["table"]["rows"] == []


@pytest.mark.database
def test_examination_reports_count_published_results_only(api: ApiHarness) -> None:
    ctx = scheduled_exam(api)
    enter_all(api, ctx, submit=True)
    # Not published yet: nothing in academic performance.
    assert report(api, "academic-performance")["summary"]["examinations"] == 0
    data(api.post(f"/admin/exams/{ctx['id']}/publish", "admin.a"))
    performance = report(api, "academic-performance")
    assert performance["summary"]["examinations"] == 1
    rows = {row[1]: row for row in performance["table"]["rows"]}
    assert rows["Demo Student One"][5] == "77.50"
    assert rows["Demo Student One"][8] == 1  # passed
    one = report(api, "academic-performance", student_id=api.id("student1.student"))
    assert [row[1] for row in one["table"]["rows"]] == ["Demo Student One"]

    sheet = report(api, "exam-results", examination_id=ctx["id"])
    assert sheet["summary"]["students"] == len(sheet["table"]["rows"])
    assert sheet["summary"]["passed"] >= 1
    only = report(
        api, "exam-results", examination_id=ctx["id"], student_id=api.id("student1.student")
    )
    assert len(only["table"]["rows"]) == 1


@pytest.mark.database
def test_form_and_document_reports(api: ApiHarness) -> None:
    activity(api)
    sql(
        api,
        "update public.forms set required_documents = %s::jsonb "
        "where title = 'Scholarship documents'",
        ('[{"key": "income", "label": "Income certificate", "required": true}]',),
    )
    forms = report(api, "form-submissions")
    counts = dict(
        sql(
            api,
            "select a.status, count(*) from public.student_form_assignments a "
            "join public.forms f on f.id = a.form_id where a.institution_id = %s "
            "and f.status in ('published', 'closed') and f.deleted_at is null group by 1",
            (api.id("inst_a"),),
        )
    )
    assert forms["summary"]["assignments"] == sum(counts.values())
    assert forms["summary"]["pending"] == counts.get("pending", 0)
    pending = report(api, "form-submissions", status="pending")
    assert len(pending["table"]["rows"]) == counts.get("pending", 0)

    documents = report(api, "incomplete-documents")
    missing = [row for row in documents["table"]["rows"] if row[5] == "Not uploaded"]
    assert documents["summary"]["missing"] == len(missing)
    # Only students who have not submitted yet (student1, student3) miss the upload.
    assert sorted(row[0] for row in missing) == ["Demo Student One", "Demo Student Three"]
    assert {row[4] for row in missing} == {"Income certificate"}
    one = report(api, "incomplete-documents", student_id=api.id("student1.student"))
    assert [row[0] for row in one["table"]["rows"]] == ["Demo Student One"]


@pytest.mark.database
def test_notification_reports_and_parent_history(napi: ApiHarness) -> None:  # noqa: F811
    api = napi
    sql(
        api,
        "update public.parents set email = 'parent1+down@educonnect.test' where id = %s",
        (api.id("parent1.parent"),),
    )
    produce(api, students=("student1",))
    # The email provider is down: retries back off and the message ends up dead.
    engine = Engine(api)
    start = datetime.now(UTC)
    for day in range(5):
        engine.run(at=start + timedelta(days=day))
    rows = deliveries(api)
    assert rows
    body = report(api, "notification-delivery")
    assert body["summary"]["messages"] == len(rows) == len(body["table"]["rows"])
    failed = [r for r in rows if r["status"] in ("failed", "dead")]
    assert body["summary"]["failed"] == len(failed) >= 1
    only_failed = report(api, "notification-delivery", delivery_status="failed")
    assert len(only_failed["table"]["rows"]) == sum(1 for r in rows if r["status"] == "failed")
    email = report(api, "notification-delivery", channel="email")
    assert {row[1] for row in email["table"]["rows"]} == {"Email"}
    # Scoped to a class with no such messages.
    assert report(api, "notification-delivery", division_id=api.id("a.co3b"))["table"]["rows"] == []

    # The guardian asks a question and gets a reply: both are in the history.
    query = data(
        api.post(
            "/portal/queries",
            "parent1",
            {"category": "fee", "subject": "Receipt", "message": "Where is it?"},
        )
    )
    data(api.post(f"/staff/queries/{query['id']}/respond", "admin.a", {"response": "Sent."}))
    history = report(api, "parent-communication", parent_id=api.id("parent1.parent"))
    kinds = {row[1] for row in history["table"]["rows"]}
    assert {"In-app", "Email", "Query", "Reply"} <= kinds
    assert any(row[6] == "Sent." for row in history["table"]["rows"])
    dates = [row[0] for row in history["table"]["rows"]]
    assert len(dates) == history["summary"]["items"]

    # A retry of the failed email is audited.
    retried = data(
        api.post("/admin/notifications/deliveries/retry", "admin.a", {"ids": [failed[0]["id"]]})
    )
    assert retried
    assert (
        sql(
            api,
            "select count(*) from public.audit_logs where action = 'notification.delivery_retried'",
        )[0][0]
        == 1
    )


# ====================================================================== analytics


@pytest.mark.database
def test_analytics_are_computed_from_records(api: ApiHarness) -> None:
    activity(api)
    exam_id = published_exam(api)
    body = data(api.get("/analytics", "admin.a"))
    inst = api.id("inst_a")
    (active,) = sql(
        api,
        "select count(*) from public.students where institution_id = %s "
        "and deleted_at is null and status = 'active'",
        (inst,),
    )[0]
    assert body["enrollment"]["active"] == active
    assert sum(d["students"] for d in body["enrollment"]["by_department"]) == active
    (paid,) = sql(
        api,
        "select coalesce(sum(amount), 0) from public.fee_payments where institution_id = %s "
        "and status = 'completed' and verification_status = 'verified'",
        (inst,),
    )[0]
    assert Decimal(str(body["fees"]["collected"])) == Decimal(paid)
    assert body["attendance"]["trend"], "seeded lectures in the last 90 days"
    assert body["attendance"]["overall"] is not None
    assert body["shortages"]["students"] >= 1
    assert [e["id"] for e in body["examinations"]["examinations"]] == [exam_id]
    assert body["forms"]["assigned"] >= body["forms"]["incomplete"] >= 0
    channels = {c["channel"] for c in body["notifications"]["by_channel"]}
    assert channels == {"email", "whatsapp", "push"}
    department = body["departments"][0]
    assert department["students"] == active

    # A department filter that matches nothing of the seed's course returns zeros.
    other_course = sql(
        api,
        "insert into public.courses (institution_id, department_id, name, code, "
        "duration_semesters) values (%s, %s, 'Civil Engineering', 'CE', 6) returning id",
        (inst, api.id("a.dept")),
    )[0][0]
    empty = data(api.get(f"/analytics?course_id={other_course}", "admin.a"))
    assert empty["enrollment"]["active"] == 0
    assert empty["fees"]["collected"] == 0


# ====================================================================== query history


@pytest.mark.database
def test_query_history_keeps_every_reply_and_hides_internal_notes(api: ApiHarness) -> None:
    query = data(
        api.post(
            "/portal/queries",
            "parent1",
            {
                "category": "attendance",
                "subject": "Leave",
                "message": "Unwell",
                "student_id": api.id("student1.student"),
            },
        )
    )
    qid = query["id"]
    assert [e["kind"] for e in query["history"]] == ["submitted"]

    options = data(api.get("/staff/queries/options", "admin.a"))
    roles = {a["role"] for a in options["assignees"]}
    assert roles == {"TEACHER", "COLLEGE_ADMIN"}
    # An administrator can take the query themself (register §11) ...
    data(api.post(f"/staff/queries/{qid}/assign", "admin.a", {"assigned_to": api.id("admin.a")}))
    # ... and hand it to a teacher; a parent or another college's admin is refused.
    for target in (api.id("parent1"), api.id("admin.b")):
        refused = api.post(f"/staff/queries/{qid}/assign", "admin.a", {"assigned_to": target})
        assert refused.status_code == 422
    data(api.post(f"/staff/queries/{qid}/assign", "admin.a", {"assigned_to": api.id("teacher1")}))
    data(api.post(f"/staff/queries/{qid}/notes", "teacher1", {"note": "Check the register."}))
    data(
        api.post(
            f"/staff/queries/{qid}/respond",
            "teacher1",
            {"response": "Noted, send a certificate.", "resolve": False},
        )
    )
    data(api.post(f"/staff/queries/{qid}/respond", "teacher1", {"response": "Received, thanks."}))
    data(api.post(f"/staff/queries/{qid}/status", "admin.a", {"status": "closed"}))
    data(api.post(f"/staff/queries/{qid}/status", "admin.a", {"status": "open"}))

    staff = data(api.get(f"/staff/queries/{qid}", "admin.a"))["history"]
    assert [e["kind"] for e in staff] == [
        "submitted",
        "assigned",
        "assigned",
        "note",
        "reply",
        "reply",
        "closed",
        "reopened",
    ]
    assert staff[1]["assigned_to_name"]
    assert staff[3]["body"] == "Check the register."

    family = data(api.get(f"/portal/queries/{qid}", "parent1"))
    kinds = [e["kind"] for e in family["history"]]
    assert kinds == ["submitted", "reply", "reply", "closed", "reopened"]
    assert [e["body"] for e in family["history"] if e["kind"] == "reply"] == [
        "Noted, send a certificate.",
        "Received, thanks.",
    ]
    assert "Check the register." not in str(family)
    assert all("assigned_to" not in e for e in family["history"])
    # The latest reply is still the query's response; both replies notified the parent.
    assert family["response"] == "Received, thanks."
    assert (
        sql(
            api,
            "select count(*) from public.notifications where source_id = %s",
            (qid,),
        )[0][0]
        == 2
    )

    # Another parent cannot see it; a teacher who is not assigned cannot add notes.
    assert api.get(f"/portal/queries/{qid}", "parent2").status_code == 404
    assert api.post(f"/staff/queries/{qid}/notes", "teacher2", {"note": "x"}).status_code == 404
    assert api.post(f"/staff/queries/{qid}/notes", "teacher1", {"note": " "}).status_code == 422

    with psycopg.connect(api.db.url) as conn, pytest.raises(psycopg.Error):
        conn.execute("update public.feedback_query_events set body = 'changed' where true")


# ====================================================================== audit logs


@pytest.mark.database
def test_important_actions_are_audited(api: ApiHarness) -> None:
    activity(api)
    inst = api.id("inst_a")
    # Login attempts, failed and successful.
    api.client.post(
        "/api/v1/auth/login",
        json={"email": api.email("admin.a"), "password": "wrong-password-1", "app": "staff"},
    )
    api.login("admin.a", app="staff")
    # Student record change.
    data(
        api.patch(
            f"/admin/students/{api.id('student1.student')}", "admin.a", {"phone": "+919811111111"}
        )
    )
    # Mark changes (saved by the subject teacher).
    ctx = scheduled_exam(api)
    enter_all(api, ctx, submit=False)
    # Document approval.
    uploaded = api.upload(
        f"/documents/students/{api.id('student1.student')}",
        "parent1",
        "id.pdf",
        PDF,
        title="Identity card",
        category="identity",
    )
    assert uploaded.status_code == 201, uploaded.get_json()
    data(api.post(f"/documents/{data(uploaded)['id']}/verify", "admin.a", {"status": "verified"}))
    # Announcement publication.
    created = api.post(
        "/announcements",
        "admin.a",
        {
            "title": "Sports day",
            "body": "Report to the ground at 9 am.",
            "kind": "announcement",
            "priority": "normal",
            "targets": [{"target_type": "division", "target_id": api.id("a.co3a")}],
            "audiences": ["students"],
        },
    )
    assert created.status_code == 201, created.get_json()
    data(api.post(f"/announcements/{data(created)['id']}/publish", "admin.a"))
    # (Attendance marking and corrections are proven in test_attendance.py and the
    # notification retry in the communication test above.)
    # Fee modification: a payment.
    fee_id = sql(
        api,
        "select id from public.student_fees where student_id = %s limit 1",
        (api.id("student2.student"),),
    )[0][0]
    data(
        api.post(
            f"/admin/fees/student-fees/{fee_id}/payments",
            "admin.a",
            {"amount": "100.00", "method": "cash"},
        )
    )
    # Permission change.
    data(
        api.put(
            f"/admin/users/{api.id('teacher1')}/permissions",
            "admin.a",
            {"permissions": ["fees.read"]},
        )
    )
    actions = {
        r[0]
        for r in sql(
            api,
            "select action from public.audit_logs where institution_id = %s or "
            "institution_id is null",
            (inst,),
        )
    }
    for expected in (
        "auth.login",
        "student.updated",
        "marks.saved",
        "fee.payment_recorded",
        "user.permissions_changed",
        "document.verified",
        "announcement.published",
    ):
        assert expected in actions, (expected, sorted(actions))
    outcomes = {
        r[0] for r in sql(api, "select outcome from public.audit_logs where action = 'auth.login'")
    }
    assert {"success", "denied"} <= outcomes


@pytest.mark.database
def test_audit_logs_cannot_be_changed_and_can_be_exported(api: ApiHarness) -> None:
    api.login("admin.a", app="staff")
    with psycopg.connect(api.db.url) as conn:
        for statement in (
            "update public.audit_logs set action = 'forged' where true",
            "delete from public.audit_logs where true",
            "truncate public.audit_logs",
        ):
            with pytest.raises(psycopg.Error), conn.transaction():
                conn.execute(statement)
        granted = conn.execute(
            "select privilege_type from information_schema.role_table_grants "
            "where table_name = 'audit_logs' and grantee in ('authenticated', 'anon')"
        ).fetchall()
    assert {g[0] for g in granted} <= {"SELECT"}
    # No API writes to the audit log, and only administrators read it.
    for method in ("post", "patch", "put", "delete"):
        assert getattr(api.client, method)("/api/v1/admin/audit-logs").status_code in (
            401,
            404,
            405,
        )
    assert api.get("/admin/audit-logs", "teacher1").status_code == 403
    response = api.get("/admin/audit-logs?format=csv&action=auth.login", "admin.a")
    assert response.status_code == 200
    assert response.mimetype == "text/csv"
    text = response.data.decode("utf-8-sig")
    assert "auth.login" in text
    assert (
        sql(api, "select count(*) from public.audit_logs where action = 'audit.exported'")[0][0]
        == 1
    )
