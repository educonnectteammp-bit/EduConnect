"""Phase 4: attendance calculation, marking, corrections, alerts, reports, dashboard.

Seed: CO3-A has student1 (guardians parent1 + parent2, both with logins) and student2
(guardian parent3, no login). teacher1 teaches DSU in CO3-A and is its class teacher;
teacher2 teaches DBM in CO3-B; teacher3 has no assignment; teacher.b is in college B.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import psycopg
import pytest

from services.attendance_policy import Counts, policy_from_settings, summarise
from tests.support.api import ApiHarness

pytestmark = pytest.mark.database

TODAY = datetime.now(ZoneInfo("Asia/Kolkata")).date()


def data(response: Any) -> Any:
    body = response.get_json()
    assert body["success"], body
    return body["data"]


def error(response: Any) -> dict[str, Any]:
    return response.get_json()["error"]


def mark(
    api: ApiHarness,
    statuses: dict[str, str],
    *,
    who: str = "teacher1",
    day: date = TODAY,
    period: int = 1,
    subject: str = "a.dsu",
    division: str = "a.co3a",
    reason: str | None = None,
    expect: int = 201,
) -> Any:
    body: dict[str, Any] = {
        "division_id": api.id(division),
        "subject_id": api.id(subject),
        "session_date": day.isoformat(),
        "period_no": period,
        "records": [
            {"student_id": api.id(f"{handle}.student"), "status": status}
            for handle, status in statuses.items()
        ],
    }
    if reason:
        body["reason"] = reason
    response = api.post("/attendance/sessions", who, body)
    assert response.status_code == expect, response.get_json()
    return response.get_json()["data"] if expect < 300 else response.get_json()["error"]


def history(api: ApiHarness, lectures: list[tuple[str, str]], *, start_days_ago: int = 40) -> None:
    """Backfill past DSU lectures for student1/student2 as the admin (late entry)."""
    for index, (s1, s2) in enumerate(lectures):
        mark(
            api,
            {"student1": s1, "student2": s2},
            who="admin.a",
            day=TODAY - timedelta(days=start_days_ago - index),
            reason="Backfill from the paper register",
        )


def sql(api: ApiHarness, query: str, params: Any = None) -> list[tuple[Any, ...]]:
    with psycopg.connect(api.db.url) as conn:
        cursor = conn.execute(query, params)
        return cursor.fetchall() if cursor.description else []


# ------------------------------------------------------------- calculation (unit)


POLICY = policy_from_settings({"attendance_threshold": 75, "attendance_min_sessions": 10})


@pytest.mark.parametrize(
    ("leave_policy", "expected_pct", "counted"),
    [
        ("exclude", Decimal("85.71"), 35),
        ("present", Decimal("87.50"), 40),
        ("absent", Decimal("75.00"), 40),
    ],
)
def test_leave_policy_changes_the_percentage(
    leave_policy: str, expected_pct: Decimal, counted: int
) -> None:
    policy = policy_from_settings({"attendance_leave_policy": leave_policy})
    summary = summarise(Counts(present=30, absent=5, approved_leave=5), policy)
    assert summary.percentage == expected_pct
    assert summary.counted == counted


def test_threshold_boundaries() -> None:
    # Exactly at the threshold is not short; one hundredth below is.
    at = summarise(Counts(present=15, absent=5), POLICY)  # 75.00
    assert at.percentage == Decimal("75.00")
    assert not at.is_short
    below = summarise(Counts(present=74, absent=26), POLICY)  # 74.00
    assert below.is_short
    rounding = summarise(Counts(present=2, absent=1), POLICY)  # 66.666..
    assert rounding.percentage == Decimal("66.67")
    # Fewer lectures than the minimum: shown, not flagged.
    early = summarise(Counts(present=1, absent=8), POLICY)
    assert early.counted == 9
    assert early.percentage == Decimal("11.11")
    assert not early.is_short
    assert summarise(Counts(present=1, absent=9), POLICY).is_short
    # Nothing counted yet.
    empty = summarise(Counts(approved_leave=3), POLICY)
    assert empty.percentage is None
    assert not empty.is_short


# ------------------------------------------------------------- marking


def test_teacher_takes_attendance_with_audit_and_history(api: ApiHarness) -> None:
    options = data(api.get("/attendance/options", "teacher1"))
    classes = {(c["division_code"], c["subject_code"]) for c in options["classes"]}
    # Class teacher of CO3-A: every subject of the semester there; nothing elsewhere.
    assert ("A-CO3A", "DSU") in classes
    assert all(div == "A-CO3A" for div, _ in classes)
    assert options["policy"]["leave_policy"] == "exclude"
    assert options["can_correct"] is False

    sheet = data(
        api.get(
            f"/attendance/sheet?division_id={api.id('a.co3a')}&subject_id={api.id('a.dsu')}"
            f"&date={TODAY}&period=2",
            "teacher1",
        )
    )
    assert sheet["exists"] is False
    assert sheet["rights"]["can_edit"] is True
    assert [s["full_name"] for s in sheet["students"]] == ["Demo Student One", "Demo Student Two"]

    session = mark(api, {"student1": "present", "student2": "approved_leave"}, period=2)
    assert session["status"] == "submitted"
    assert session["counts"] == {"present": 1, "absent": 0, "approved_leave": 1}
    assert session["created_by_name"] == "Demo Teacher One"
    assert {r["marked_by_name"] for r in session["records"]} == {"Demo Teacher One"}
    assert [c["change_type"] for c in session["changes"]] == ["marked", "marked"]

    audit = data(api.get("/admin/audit-logs?action=attendance.marked", "admin.a"))
    assert audit[0]["entity_id"] == session["id"]
    assert audit[0]["metadata"]["approved_leave"] == 1

    # Opening the same lecture again returns the saved sheet.
    again = data(
        api.get(
            f"/attendance/sheet?division_id={api.id('a.co3a')}&subject_id={api.id('a.dsu')}"
            f"&date={TODAY}&period=2",
            "teacher1",
        )
    )
    assert again["exists"] is True
    assert again["session"]["id"] == session["id"]


def test_duplicate_attendance_is_prevented(api: ApiHarness) -> None:
    first = mark(api, {"student1": "present", "student2": "present"})
    err = mark(api, {"student1": "absent", "student2": "absent"}, expect=409)
    assert err["code"] == "attendance_exists"
    assert err["details"]["session_id"] == first["id"]
    # Even the admin cannot create a second session for the same lecture.
    assert mark(api, {"student1": "absent", "student2": "absent"}, who="admin.a", expect=409)
    # A student listed twice in one save is refused.
    body = {
        "division_id": api.id("a.co3a"),
        "subject_id": api.id("a.dsu"),
        "session_date": TODAY.isoformat(),
        "period_no": 3,
        "records": [
            {"student_id": api.id("student1.student"), "status": "present"},
            {"student_id": api.id("student1.student"), "status": "absent"},
        ],
    }
    response = api.post("/attendance/sessions", "teacher1", body)
    assert response.status_code == 422
    assert "records.1.student_id" in error(response)["details"]
    # And the database itself refuses a second record for a student in a session.
    with psycopg.connect(api.db.url) as conn, pytest.raises(psycopg.errors.UniqueViolation):
        conn.execute(
            "insert into public.attendance_records (institution_id, session_id, student_id, status)"
            " values (%s, %s, %s, 'present')",
            (api.id("inst_a"), first["id"], api.id("student1.student")),
        )
    assert len(sql(api, "select id from public.attendance_sessions")) == 1


def test_roll_must_be_complete_and_valid(api: ApiHarness) -> None:
    err = mark(api, {"student1": "present"}, expect=422)
    assert "1 not marked" in err["details"]["records"][0]
    err = mark(api, {"student1": "present", "student3": "present"}, expect=422)
    assert any("not on this class" in m for m in err["details"]["records.1.student_id"])
    err = mark(api, {"student1": "present", "student2": "late"}, expect=422)
    assert "records.1.status" in err["details"]
    err = mark(
        api,
        {"student1": "present", "student2": "present"},
        day=TODAY + timedelta(days=1),
        expect=403,
    )
    assert err["code"] == "edit_window_closed"


def test_percentages_cannot_be_entered(api: ApiHarness) -> None:
    body = {
        "division_id": api.id("a.co3a"),
        "subject_id": api.id("a.dsu"),
        "session_date": TODAY.isoformat(),
        "period_no": 1,
        "percentage": 90,
        "records": [
            {"student_id": api.id("student1.student"), "status": "present", "percentage": 100},
            {"student_id": api.id("student2.student"), "status": "present"},
        ],
    }
    response = api.post("/attendance/sessions", "teacher1", body)
    assert response.status_code == 422
    details = error(response)["details"]
    assert "percentage" in details
    assert "records.0.percentage" in details
    assert sql(api, "select count(*) from public.attendance_sessions")[0][0] == 0


# ------------------------------------------------------------- access


def test_teachers_only_reach_their_classes(api: ApiHarness) -> None:
    division, dsu, dbm = api.id("a.co3a"), api.id("a.dsu"), api.id("a.dbm")
    base = f"/attendance/sheet?date={TODAY}&period=1"
    # teacher2 teaches DBM in CO3-B, not CO3-A; teacher3 has nothing; teacher.b is college B.
    for handle in ("teacher2", "teacher3", "teacher.b"):
        response = api.get(f"{base}&division_id={division}&subject_id={dsu}", handle)
        assert response.status_code == 404, handle
        assert mark(api, {"student1": "present", "student2": "present"}, who=handle, expect=404)
    # teacher2 may mark DBM in CO3-B, but not a CO3-A student there.
    mark(api, {"student3": "present"}, who="teacher2", division="a.co3b", subject="a.dbm")
    # Students and parents cannot take attendance at all.
    for handle in ("student1", "parent1"):
        response = api.get(f"{base}&division_id={division}&subject_id={dbm}", handle)
        assert response.status_code == 403, handle
    session = mark(api, {"student1": "present", "student2": "absent"})
    for handle in ("teacher2", "teacher3", "teacher.b"):
        assert api.get(f"/attendance/sessions/{session['id']}", handle).status_code == 404
        response = api.put(
            f"/attendance/sessions/{session['id']}",
            handle,
            {"records": [{"student_id": api.id("student2.student"), "status": "present"}]},
        )
        assert response.status_code == 404, handle
        response = api.post(
            f"/attendance/sessions/{session['id']}/cancel", handle, {"reason": "Not mine"}
        )
        assert response.status_code == 404, handle
    assert sql(api, "select status from public.attendance_sessions")[0][0] == "submitted"
    # Session lists and reports stay inside the teacher's scope.
    assert data(api.get("/attendance/sessions", "teacher2"))[0]["division_code"] == "A-CO3B"
    assert (
        api.get(
            f"/attendance/reports/subject?division_id={division}&subject_id={dsu}", "teacher2"
        ).status_code
        == 404
    )
    assert (
        api.get(
            f"/attendance/reports/students/{api.id('student1.student')}", "teacher2"
        ).status_code
        == 404
    )
    # A subject teacher (not class teacher) of CO3-B sees only their subject in monthly.
    monthly = data(
        api.get(
            f"/attendance/reports/monthly?division_id={api.id('a.co3b')}&month={TODAY:%Y-%m}",
            "teacher2",
        )
    )
    assert [s["code"] for s in monthly["subjects"]] == ["DBM"]
    assert monthly["show_overall"] is False


# ------------------------------------------------------------- corrections


def test_corrections_inside_and_after_the_window(api: ApiHarness) -> None:
    session = mark(api, {"student1": "present", "student2": "present"})
    path = f"/attendance/sessions/{session['id']}"
    s2 = api.id("student2.student")

    # Within 48 h the teacher corrects without a reason.
    fixed = data(api.put(path, "teacher1", {"records": [{"student_id": s2, "status": "absent"}]}))
    assert fixed["counts"] == {"present": 1, "absent": 1, "approved_leave": 0}
    assert fixed["edit_count"] == 1
    assert fixed["last_edited_by_name"] == "Demo Teacher One"
    change = fixed["changes"][0]
    assert (change["change_type"], change["old_status"], change["new_status"]) == (
        "corrected",
        "present",
        "absent",
    )
    assert change["changed_by_name"] == "Demo Teacher One"
    # Saving the same values again is not a change.
    same = api.put(path, "teacher1", {"records": [{"student_id": s2, "status": "absent"}]})
    assert same.status_code == 422
    assert error(same)["code"] == "no_changes"

    # The window passes.
    sql(
        api,
        "update public.attendance_sessions set submitted_at = now() - interval '49 hours' "
        "where id = %s",
        (session["id"],),
    )
    late = api.put(path, "teacher1", {"records": [{"student_id": s2, "status": "present"}]})
    assert late.status_code == 403
    assert error(late)["code"] == "edit_window_closed"
    detail = data(api.get(path, "teacher1"))
    assert detail["rights"]["can_edit"] is False

    # An admin may still correct, but must give a reason.
    no_reason = api.put(
        path, "admin.a", {"records": [{"student_id": s2, "status": "approved_leave"}]}
    )
    assert no_reason.status_code == 422
    assert "reason" in error(no_reason)["details"]
    corrected = data(
        api.put(
            path,
            "admin.a",
            {
                "records": [{"student_id": s2, "status": "approved_leave"}],
                "reason": "Medical certificate submitted",
            },
        )
    )
    assert corrected["changes"][0]["reason"] == "Medical certificate submitted"
    assert corrected["changes"][0]["changed_by_name"] == "Demo College Admin"
    assert [c["change_type"] for c in corrected["changes"]] == [
        "corrected",
        "corrected",
        "marked",
        "marked",
    ]
    audit = data(api.get("/admin/audit-logs?action=attendance.corrected", "admin.a"))
    assert audit[0]["metadata"]["after_window"] is True
    assert audit[0]["metadata"]["changes"] == [
        {"student_id": s2, "from": "absent", "to": "approved_leave"}
    ]
    # The history cannot be rewritten.
    with psycopg.connect(api.db.url) as conn, pytest.raises(psycopg.errors.InsufficientPrivilege):
        conn.execute("delete from public.attendance_record_changes")

    # A teacher granted attendance.correct may correct their own classes late.
    api.put(
        f"/admin/users/{api.id('teacher1')}/permissions",
        "admin.a",
        {"permissions": ["attendance.correct"]},
    )
    api.tokens.pop("teacher1", None)
    granted = api.put(
        path,
        "teacher1",
        {"records": [{"student_id": s2, "status": "present"}], "reason": "Register re-checked"},
    )
    assert granted.status_code == 200, granted.get_json()


def test_cancelled_lectures_do_not_count(api: ApiHarness) -> None:
    history(api, [("present", "absent")] * 3)
    held = mark(api, {"student1": "absent", "student2": "absent"})
    path = f"/attendance/sessions/{held['id']}"
    assert api.post(f"{path}/cancel", "teacher1", {}).status_code == 422  # reason required
    cancelled = data(api.post(f"{path}/cancel", "teacher1", {"reason": "Teacher on exam duty"}))
    assert cancelled["status"] == "cancelled"
    assert cancelled["cancel_reason"] == "Teacher on exam duty"
    report = data(api.get(f"/attendance/reports/students/{api.id('student1.student')}", "admin.a"))
    assert report["overall"]["counted"] == 3
    assert report["overall"]["percentage"] == 100.0
    # A cancelled lecture can also be recorded directly, without marks.
    body = {
        "division_id": api.id("a.co3a"),
        "subject_id": api.id("a.dsu"),
        "session_date": TODAY.isoformat(),
        "period_no": 4,
        "cancelled": True,
        "cancel_reason": "Holiday declared",
    }
    assert data(api.post("/attendance/sessions", "teacher1", body))["status"] == "cancelled"
    blocked = api.put(
        path,
        "teacher1",
        {"records": [{"student_id": api.id("student1.student"), "status": "present"}]},
    )
    assert blocked.status_code == 409


# ------------------------------------------------------------- alerts


def _alerts(api: ApiHarness) -> list[tuple[Any, ...]]:
    return sql(
        api,
        "select event_type, subject_id is null, notification_count, condition "
        "from public.attendance_alert_events order by created_at, subject_id nulls first",
    )


def test_parent_notification_trigger_and_no_duplicates(api: ApiHarness) -> None:
    # 9 lectures: student1 attends 6 (66.67%) -> below 75% but under the 10-lecture minimum.
    history(api, [("present", "present")] * 6 + [("absent", "present")] * 3)
    assert _alerts(api) == []
    # The 10th lecture: student1 absent again -> 6/10 = 60%, short overall and in DSU.
    session = mark(api, {"student1": "absent", "student2": "present"})
    events = session["alert_events"]
    assert {(e["event_type"], e["subject_id"] is None) for e in events} == {
        ("crossed_below", True),
        ("crossed_below", False),
    }
    rows = _alerts(api)
    assert all(r[2] == 2 for r in rows)  # parent1 and parent2
    condition = rows[0][3]
    assert condition["percentage"] == 60.0
    assert condition["threshold"] == 75.0
    assert condition["counted"] == 10
    assert condition["min_sessions"] == 10
    assert condition["leave_policy"] == "exclude"

    # Both guardians with logins see a personalised message in their inbox.
    inbox = data(api.get("/me/notifications", "parent1"))
    assert len(inbox) == 2
    assert inbox[0]["title"] == "Attendance below 75%"
    assert any(
        "Dear Demo Parent One, Demo's attendance in all subjects" in n["body"] for n in inbox
    )
    assert any("DSU Data Structures" in n["body"] and "60%" in n["body"] for n in inbox)
    assert len(data(api.get("/me/notifications", "parent2"))) == 2
    # Other families see nothing.
    assert data(api.get("/me/notifications", "parent.b")) == []
    recipients = sql(
        api,
        "select count(*), count(distinct r.parent_id) from public.notification_recipients r "
        "join public.notifications n on n.id = r.notification_id "
        "where n.source_type = 'attendance_alert_event'",
    )
    assert recipients == [(4, 2)]

    # Another absence while still short: no second alert inside the cooldown.
    mark(api, {"student1": "absent", "student2": "present"}, period=2)
    assert len(_alerts(api)) == 2
    # After the cooldown, the next evaluation sends one reminder per scope, once.
    sql(api, "update public.attendance_alert_states set last_alert_at = now() - interval '8 days'")
    reminder = mark(api, {"student1": "absent", "student2": "present"}, period=3)
    assert sorted(e["event_type"] for e in reminder["alert_events"]) == ["reminder", "reminder"]
    mark(api, {"student1": "absent", "student2": "present"}, period=4)
    assert [r[0] for r in _alerts(api)].count("reminder") == 2
    keys = sql(
        api, "select count(*), count(distinct dedupe_key) from public.attendance_alert_events"
    )
    assert keys[0][0] == keys[0][1]


def test_correction_recalculates_and_recovers_without_message(api: ApiHarness) -> None:
    history(api, [("present", "present")] * 7 + [("absent", "present")] * 2)
    wrong = mark(api, {"student1": "absent", "student2": "present"})  # 7/10 = 70%: short
    assert len(wrong["alert_events"]) == 2
    notifications_before = sql(api, "select count(*) from public.notifications")[0][0]

    # The absence was a mistake: correcting it brings student1 to 8/10 = 80%.
    fixed = data(
        api.put(
            f"/attendance/sessions/{wrong['id']}",
            "teacher1",
            {"records": [{"student_id": api.id("student1.student"), "status": "present"}]},
        )
    )
    assert sorted(e["event_type"] for e in fixed["alert_events"]) == ["recovered", "recovered"]
    assert sql(api, "select count(*) from public.notifications")[0][0] == notifications_before
    states = sql(
        api,
        "select is_short, percentage from public.attendance_alert_states where student_id = %s",
        (api.id("student1.student"),),
    )
    assert all(not short and pct == Decimal("80.00") for short, pct in states)

    # Dropping below again later (8/11 = 72.73%) is a new episode with a fresh alert.
    again = mark(api, {"student1": "absent", "student2": "present"}, period=2)
    assert [e["event_type"] for e in again["alert_events"]] == ["crossed_below"] * 2


def test_recovery_message_and_overall_only_settings(api: ApiHarness) -> None:
    api.patch(
        "/admin/institution/settings",
        "admin.a",
        {"attendance_notify_on_recovery": True, "attendance_alert_scope": "overall"},
    )
    history(api, [("present", "present")] * 7 + [("absent", "present")] * 2)
    wrong = mark(api, {"student1": "absent", "student2": "present"})
    assert [(e["event_type"], e["subject_id"]) for e in wrong["alert_events"]] == [
        ("crossed_below", None)
    ]
    fixed = data(
        api.put(
            f"/attendance/sessions/{wrong['id']}",
            "teacher1",
            {"records": [{"student_id": api.id("student1.student"), "status": "present"}]},
        )
    )
    assert fixed["alert_events"][0]["notifications"] == 2
    titles = [n["title"] for n in data(api.get("/me/notifications", "parent1"))]
    assert titles == ["Attendance back above 75%", "Attendance below 75%"]


def test_alerts_respect_the_switch_and_guardian_preference(api: ApiHarness) -> None:
    sql(
        api,
        "update public.student_parents set receives_notifications = false "
        "where student_id = %s and parent_id = %s",
        (api.id("student1.student"), api.id("parent2.parent")),
    )
    history(api, [("absent", "present")] * 10)
    rows = _alerts(api)
    assert rows
    assert all(r[2] == 1 for r in rows)
    assert data(api.get("/me/notifications", "parent2")) == []

    api.patch("/admin/institution/settings", "admin.a", {"low_attendance_alerts": False})
    history(api, [("present", "absent")] * 10, start_days_ago=25)  # student2 now short
    student2 = sql(
        api,
        "select notification_count, condition->>'alerts_enabled' "
        "from public.attendance_alert_events where student_id = %s",
        (api.id("student2.student"),),
    )
    assert student2
    assert all(r == (0, "false") for r in student2)


# ------------------------------------------------------------- reports


def test_historical_reports(api: ApiHarness) -> None:
    history(api, [("present", "absent"), ("present", "approved_leave"), ("absent", "present")])
    division, dsu = api.id("a.co3a"), api.id("a.dsu")
    first_day = TODAY - timedelta(days=40)

    daily = data(
        api.get(f"/attendance/reports/daily?date={first_day}&division_id={division}", "teacher1")
    )
    assert [row[2] for row in daily["table"]["rows"]] == ["P", "A"]
    summary = data(api.get(f"/attendance/reports/daily?date={first_day}", "admin.a"))
    assert summary["sessions"][0]["present"] == 1
    assert summary["sessions"][0]["absent"] == 1

    subject = data(
        api.get(f"/attendance/reports/subject?division_id={division}&subject_id={dsu}", "teacher1")
    )
    by_name = {s["full_name"]: s for s in subject["students"]}
    assert by_name["Demo Student One"]["percentage"] == 66.67
    # student2: present 1, absent 1, leave 1 -> leave excluded -> 1/2 = 50%.
    assert by_name["Demo Student Two"]["counted"] == 2
    assert by_name["Demo Student Two"]["percentage"] == 50.0
    assert subject["lectures_held"] == 3
    # Date range filter: only the first lecture.
    ranged = data(
        api.get(
            f"/attendance/reports/subject?division_id={division}&subject_id={dsu}"
            f"&from={first_day}&to={first_day}",
            "teacher1",
        )
    )
    assert ranged["lectures_held"] == 1
    bad = api.get(
        f"/attendance/reports/subject?division_id={division}&subject_id={dsu}"
        f"&from={TODAY}&to={first_day}",
        "teacher1",
    )
    assert bad.status_code == 422

    month = first_day.strftime("%Y-%m")
    monthly = data(
        api.get(f"/attendance/reports/monthly?division_id={division}&month={month}", "teacher1")
    )
    assert monthly["show_overall"] is True

    student = data(
        api.get(f"/attendance/reports/students/{api.id('student2.student')}", "teacher1")
    )
    assert student["overall"]["approved_leave"] == 1
    assert [h["status"] for h in student["history"]] == ["present", "approved_leave", "absent"]
    # Parents and students read their own history; not someone else's.
    assert (
        api.get(f"/attendance/reports/students/{api.id('student1.student')}", "parent1").status_code
        == 200
    )
    assert (
        api.get(f"/attendance/reports/students/{api.id('student2.student')}", "parent1").status_code
        == 404
    )
    assert (
        api.get(
            f"/attendance/reports/students/{api.id('student1.student')}", "student1"
        ).status_code
        == 200
    )

    # Exports.
    csv_response = api.get(
        f"/attendance/reports/subject?division_id={division}&subject_id={dsu}&format=csv",
        "teacher1",
    )
    assert csv_response.status_code == 200
    assert csv_response.mimetype == "text/csv"
    text = csv_response.data.decode("utf-8-sig")
    assert "Subject attendance - DSU" in text
    assert "Demo Student Two" in text
    assert "attachment;" in csv_response.headers["Content-Disposition"]
    pdf = api.get(
        f"/attendance/reports/students/{api.id('student1.student')}?format=pdf", "teacher1"
    )
    assert pdf.status_code == 200
    assert pdf.mimetype == "application/pdf"
    assert pdf.data.startswith(b"%PDF-1.4")
    assert pdf.data.rstrip().endswith(b"%%EOF")
    assert b"Attendance history - Demo Student One" in pdf.data
    assert (
        api.get(f"/attendance/reports/daily?date={TODAY}&format=xls", "admin.a").status_code == 422
    )


def test_csv_export_neutralises_formulas() -> None:
    from utils.exports import table_csv

    body = table_csv(
        {"title": "T", "columns": ["Name"], "rows": [["=HYPERLINK(1)"], ["-12.5"], ["+x"]]}
    ).decode("utf-8-sig")
    assert "'=HYPERLINK(1)" in body
    assert "\n-12.5" in body.replace("\r", "")
    assert "'+x" in body


# ------------------------------------------------------------- dashboards


def test_teacher_dashboard_and_shortages(api: ApiHarness) -> None:
    history(api, [("present", "absent")] * 10)
    mark(api, {"student1": "present", "student2": "absent"})
    dash = data(api.get("/teacher/dashboard", "teacher1"))
    assert dash["counts"]["subjects"] == 1
    assert dash["counts"]["divisions"] == 1
    assert dash["counts"]["students"] == 2
    assert dash["counts"]["classes_today"] == 1
    assert dash["counts"]["classes_marked"] == 1
    assert dash["todays_classes"][0]["status"] == "marked"
    # student2 is short overall (class teacher) and in DSU (subject teacher).
    assert {(s["full_name"], s["subject_code"]) for s in dash["shortages"]} == {
        ("Demo Student Two", None),
        ("Demo Student Two", "DSU"),
    }
    # Two shortages, one student: the card counts people.
    assert dash["counts"]["short_students"] == 1
    assert dash["counts"]["shortages"] == 2
    assert dash["recent_updates"][0]["kind"] == "marked"

    other = data(api.get("/teacher/dashboard", "teacher2"))
    assert other["counts"]["students"] == 1
    assert other["shortages"] == []
    assert other["todays_classes"][0]["status"] == "not_marked"
    empty = data(api.get("/teacher/dashboard", "teacher3"))
    assert empty["counts"] == {
        "subjects": 0,
        "divisions": 0,
        "students": 0,
        "classes_today": 0,
        "classes_marked": 0,
        "short_students": 0,
        "shortages": 0,
    }
    assert api.get("/teacher/dashboard", "admin.a").status_code == 403

    admin = data(api.get("/attendance/shortages", "admin.a"))
    assert [s["full_name"] for s in admin["students"]] == ["Demo Student Two"]
    assert data(api.get("/attendance/shortages", "admin.b"))["students"] == []
    stats = data(api.get("/admin/dashboard", "admin.a"))
    assert stats["low_attendance"]["students"] == 1
