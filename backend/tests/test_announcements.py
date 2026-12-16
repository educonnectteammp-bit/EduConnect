"""Phase 7: announcements, notices, examination schedules, events, readership, attachments
and the automatic publication / reminder run.

Seed (college A): CO3-A has student1 (login) and student2 (no login); CO3-B has student3.
Guardians: student1 -> parent1 + parent2, student2 -> parent3 (no login), student3 ->
parent1. teacher1 teaches in CO3-A, teacher2 in CO3-B. College B: admin.b, student.b,
parent.b.
"""

from __future__ import annotations

import io
from datetime import UTC, datetime, timedelta
from typing import Any

import psycopg

from tests.support.api import ApiHarness

PDF = b"%PDF-1.4\n%notice\n%%EOF\n"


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


def iso(delta: timedelta) -> str:
    return (datetime.now(UTC) + delta).isoformat()


def create(api: ApiHarness, user: str = "admin.a", **overrides: Any) -> dict[str, Any]:
    body = {
        "title": "Annual sports day",
        "body": "All students of CO3-A must report to the ground at 9 am.",
        "kind": "announcement",
        "priority": "normal",
        "targets": [{"target_type": "division", "target_id": api.id("a.co3a")}],
        "audiences": ["students", "parents"],
        **overrides,
    }
    response = api.post("/announcements", user, body)
    assert response.status_code == 201, response.get_json()
    return data(response)


def publish(api: ApiHarness, announcement_id: str, user: str = "admin.a") -> dict[str, Any]:
    response = api.post(f"/announcements/{announcement_id}/publish", user)
    assert response.status_code == 200, response.get_json()
    return data(response)


def feed_titles(api: ApiHarness, user: str) -> list[str]:
    return [a["title"] for a in data(api.get("/announcements/feed", user))]


def run(api: ApiHarness) -> dict[str, Any]:
    response = api.post("/admin/reminders/run", "admin.a")
    assert response.status_code == 200, response.get_json()
    return data(response)["counts"]


def test_publish_targets_the_audience_and_tracks_readership(api: ApiHarness) -> None:
    draft = create(api)
    assert draft["status"] == "draft"
    assert draft["audiences"] == ["parents", "students"]
    # Drafts are invisible and send nothing.
    assert feed_titles(api, "student1") == []
    assert (
        sql(api, "select count(*) from public.notifications where source_id = %s", (draft["id"],))[
            0
        ][0]
        == 0
    )
    published = publish(api, draft["id"])
    # student1 (student2 has no login) + parent1, parent2, parent3.
    assert published["notifications_sent"] == 4
    assert published["display_status"] == "published"
    assert feed_titles(api, "student1") == ["Annual sports day"]
    assert feed_titles(api, "parent1") == ["Annual sports day"]
    assert feed_titles(api, "parent2") == ["Annual sports day"]
    for outsider in ("student3", "teacher1", "teacher2", "parent.b", "student.b"):
        assert feed_titles(api, outsider) == [], outsider
    assert api.get(f"/announcements/feed/{draft['id']}", "student3").status_code == 404
    assert feed_titles(api, "admin.a") == ["Annual sports day"]  # administrators see all

    feed = api.get("/announcements/feed", "student1").get_json()
    assert feed["meta"]["unread"] == 1
    assert feed["data"][0]["is_read"] is False
    opened = data(api.get(f"/announcements/feed/{draft['id']}", "student1"))
    assert opened["body"].startswith("All students")
    assert opened["can_manage"] is False
    assert "notification_count" not in opened
    assert api.get("/announcements/feed", "student1").get_json()["meta"]["unread"] == 0
    # The bell agrees: the announcement's notification is read too.
    unread = sql(
        api,
        "select r.read_at is not null from public.notification_recipients r "
        "join public.notifications n on n.id = r.notification_id "
        "where n.source_id = %s and r.profile_id = %s",
        (draft["id"], api.id("student1")),
    )
    assert unread == [(True,)]
    api.get(f"/announcements/feed/{draft['id']}", "student1")  # a second open is one read
    api.get(f"/announcements/feed/{draft['id']}", "parent1")
    readership = data(api.get(f"/announcements/{draft['id']}", "admin.a"))["readership"]
    assert readership["notified"] == 4
    assert readership["with_account"] == 3
    assert readership["without_account"] == 1
    assert readership["reads"] == 2
    assert readership["reads_notified"] == 2
    assert readership["students"] == 1
    assert {r["full_name"] for r in readership["recent_readers"]} == {
        "Demo Student One",
        "Demo Parent One",
    }
    # Publishing twice is refused; nothing is sent twice.
    assert api.post(f"/announcements/{draft['id']}/publish", "admin.a").status_code == 409


def test_parent_of_two_targeted_children_is_told_once(api: ApiHarness) -> None:
    item = create(
        api,
        targets=[{"target_type": "semester", "target_id": api.id("a.sem3")}],
        audiences=["parents"],
    )
    assert publish(api, item["id"])["notifications_sent"] == 3  # parent1 once, parent2, parent3
    assert feed_titles(api, "student1") == []  # parents only
    assert feed_titles(api, "parent1") == ["Annual sports day"]


def test_expired_archived_and_deleted_announcements_are_not_shown_or_sent(api: ApiHarness) -> None:
    item = create(api, expires_at=iso(timedelta(days=2)))
    publish(api, item["id"])
    sql(
        api,
        "update public.announcements set published_at = now() - interval '1 hour', "
        "expires_at = now() - interval '1 minute' where id = %s",
        (item["id"],),
    )
    assert feed_titles(api, "student1") == []
    assert api.get(f"/announcements/feed/{item['id']}", "student1").status_code == 404
    listed = data(api.get("/announcements?status=expired", "admin.a"))
    assert [a["display_status"] for a in listed] == ["expired"]
    # An expired draft cannot be published.
    stale = create(api, title="Old news")
    sql(
        api,
        "update public.announcements set expires_at = now() - interval '1 day' where id = %s",
        (stale["id"],),
    )
    refused = api.post(f"/announcements/{stale['id']}/publish", "admin.a")
    assert refused.status_code == 422
    assert error(refused)["details"]["expires_at"]
    # Archive hides a published announcement; published ones cannot be deleted.
    other = create(api, title="Library timings")
    publish(api, other["id"])
    assert api.delete(f"/announcements/{other['id']}", "admin.a").status_code == 409
    assert (
        data(api.post(f"/announcements/{other['id']}/archive", "admin.a"))["status"] == "archived"
    )
    assert feed_titles(api, "student1") == []
    assert (
        api.patch(f"/announcements/{other['id']}", "admin.a", {"title": "x y"}).status_code == 409
    )
    draft = create(api, title="Never sent")
    assert api.delete(f"/announcements/{draft['id']}", "admin.a").status_code == 200
    assert api.get(f"/announcements/{draft['id']}", "admin.a").status_code == 404
    assert (
        sql(
            api,
            "select count(*) from public.notifications where source_type = 'announcement' "
            "and source_id in (%s, %s)",
            (stale["id"], draft["id"]),
        )[0][0]
        == 0
    )


def test_scheduled_publication_runs_once_and_never_after_expiry(api: ApiHarness) -> None:
    item = create(api)
    too_soon = api.post(
        f"/announcements/{item['id']}/schedule",
        "admin.a",
        {"publish_at": iso(timedelta(seconds=5))},
    )
    assert too_soon.status_code == 422
    scheduled = api.post(
        f"/announcements/{item['id']}/schedule", "admin.a", {"publish_at": iso(timedelta(hours=2))}
    )
    assert data(scheduled)["status"] == "scheduled"
    assert run(api)["announcements_published"] == 0
    assert feed_titles(api, "student1") == []
    sql(
        api,
        "update public.announcements set publish_at = now() - interval '1 minute' where id = %s",
        (item["id"],),
    )
    counts = run(api)
    assert counts["announcements_published"] == 1
    assert counts["announcement_notifications"] == 4
    assert feed_titles(api, "student1") == ["Annual sports day"]
    assert run(api)["announcements_published"] == 0
    assert (
        sql(api, "select count(*) from public.notifications where source_id = %s", (item["id"],))[
            0
        ][0]
        == 4
    )
    # Expired before its time: back to draft, nothing sent.
    late = create(api, title="Expired before publication", expires_at=iso(timedelta(days=1)))
    api.post(
        f"/announcements/{late['id']}/schedule", "admin.a", {"publish_at": iso(timedelta(hours=3))}
    )
    sql(
        api,
        "update public.announcements set publish_at = now() - interval '2 hours', "
        "expires_at = now() - interval '1 hour' where id = %s",
        (late["id"],),
    )
    counts = run(api)
    assert counts["announcements_expired_unsent"] == 1
    assert counts["announcements_published"] == 0
    assert (
        sql(api, "select status from public.announcements where id = %s", (late["id"],))[0][0]
        == "draft"
    )
    assert (
        sql(api, "select count(*) from public.notifications where source_id = %s", (late["id"],))[
            0
        ][0]
        == 0
    )
    # Unscheduling returns a draft.
    third = create(api, title="Maybe later")
    api.post(
        f"/announcements/{third['id']}/schedule", "admin.a", {"publish_at": iso(timedelta(days=1))}
    )
    assert (
        data(api.post(f"/announcements/{third['id']}/unschedule", "admin.a"))["status"] == "draft"
    )


def test_events_and_important_event_reminders(api: ApiHarness) -> None:
    missing = api.post(
        "/announcements",
        "admin.a",
        {
            "title": "Tech fest",
            "body": "Join us.",
            "kind": "event",
            "targets": [{"target_type": "institution"}],
            "audiences": ["students"],
        },
    )
    assert missing.status_code == 422
    assert error(missing)["details"]["event_starts_at"]
    backwards = api.post(
        "/announcements",
        "admin.a",
        {
            "title": "Tech fest",
            "body": "Join us.",
            "kind": "event",
            "event_starts_at": iso(timedelta(days=2)),
            "event_ends_at": iso(timedelta(days=1)),
            "targets": [{"target_type": "institution"}],
            "audiences": ["students"],
        },
    )
    assert error(backwards)["details"]["event_ends_at"] == ["The end must be after the start."]
    important = create(
        api,
        title="Tech fest",
        kind="event",
        priority="important",
        event_starts_at=iso(timedelta(days=3)),
        event_ends_at=iso(timedelta(days=3, hours=6)),
        event_venue="Main auditorium",
        targets=[{"target_type": "institution"}],
        audiences=["students", "parents", "teachers"],
    )
    assert important["category"] == "event"
    sent = publish(api, important["id"])["notifications_sent"]
    # student1, student3; parent1 (once), parent2, parent3; teacher1, teacher2, teacher3.
    assert sent == 8
    normal = create(
        api, title="Poster competition", kind="event", event_starts_at=iso(timedelta(hours=10))
    )
    publish(api, normal["id"])
    events = data(api.get("/announcements/events", "student1"))
    assert [e["title"] for e in events] == ["Poster competition", "Tech fest"]
    assert events[1]["event_venue"] == "Main auditorium"
    assert data(api.get("/announcements/events", "student3"))[0]["title"] == "Tech fest"
    assert [e["title"] for e in data(api.get("/announcements/events", "teacher1"))] == ["Tech fest"]
    assert run(api)["event_reminders"] == 0  # three days away
    sql(
        api,
        "update public.announcements set event_starts_at = now() + interval '10 hours', "
        "event_ends_at = now() + interval '16 hours' where id = %s",
        (important["id"],),
    )
    assert run(api)["event_reminders"] == 8  # only the important event
    assert run(api)["event_reminders"] == 0
    title = sql(
        api, "select title from public.notifications where template_code = 'event_reminder' limit 1"
    )
    assert title[0][0].startswith("Reminder: Tech fest on ")
    # Past events drop off the upcoming list.
    sql(
        api,
        "update public.announcements set event_starts_at = now() - interval '2 days', "
        "event_ends_at = now() - interval '1 day' where id = %s",
        (important["id"],),
    )
    assert [e["title"] for e in data(api.get("/announcements/events", "student1"))] == [
        "Poster competition"
    ]
    assert "Tech fest" in [
        e["title"] for e in data(api.get("/announcements/events?past=true", "student1"))
    ]


def test_examination_schedule_shows_the_live_timetable(api: ApiHarness) -> None:
    unit_test = sql(
        api,
        "select id::text from public.examination_types "
        "where institution_id = %s and code = 'unit_test'",
        (api.id("inst_a"),),
    )
    exam = data(
        api.post(
            "/admin/exams",
            "admin.a",
            {
                "name": "Unit Test 1",
                "semester_id": api.id("a.sem3"),
                "examination_type_id": unit_test[0][0],
                "starts_on": (datetime.now(UTC) + timedelta(days=7)).date().isoformat(),
                "ends_on": (datetime.now(UTC) + timedelta(days=12)).date().isoformat(),
            },
        )
    )
    options = data(api.get("/announcements/options", "admin.a"))
    assert all(e["id"] != exam["id"] for e in options["examinations"])  # drafts are not offered
    refused = api.post(
        "/announcements",
        "admin.a",
        {
            "title": "Unit test timetable",
            "body": "See the timetable.",
            "kind": "exam_schedule",
            "examination_id": exam["id"],
            "targets": [{"target_type": "institution"}],
            "audiences": ["students"],
        },
    )
    assert error(refused)["details"]["examination_id"] == ["Choose a scheduled examination."]
    paper = api.post(
        f"/admin/exams/{exam['id']}/papers",
        "admin.a",
        {
            "subject_id": api.id("a.dsu"),
            "exam_date": (datetime.now(UTC) + timedelta(days=8)).date().isoformat(),
            "start_time": "10:00",
            "end_time": "11:00",
            "venue": "Room 101",
        },
    )
    assert paper.status_code == 201, paper.get_json()
    for subject in sql(
        api,
        "select id::text from public.subjects where institution_id = %s "
        "and id <> %s and course_id = %s",
        (api.id("inst_a"), api.id("a.dsu"), api.id("a.course")),
    ):
        api.post(
            f"/admin/exams/{exam['id']}/papers",
            "admin.a",
            {
                "subject_id": subject[0],
                "exam_date": (datetime.now(UTC) + timedelta(days=9)).date().isoformat(),
            },
        )
    scheduled = api.post(f"/admin/exams/{exam['id']}/schedule", "admin.a")
    assert scheduled.status_code == 200, scheduled.get_json()
    item = create(
        api,
        title="Unit test timetable",
        body="See the timetable.",
        kind="exam_schedule",
        examination_id=exam["id"],
    )
    assert item["category"] == "exam"
    assert item["timetable"]["name"] == "Unit Test 1"
    publish(api, item["id"])
    shown = data(api.get(f"/announcements/feed/{item['id']}", "student1"))
    papers = shown["timetable"]["papers"]
    dsu = [p for p in papers if p["venue"] == "Room 101"]
    assert dsu
    assert dsu[0]["start_time"] == "10:00:00"
    note = sql(
        api, "select title from public.notifications where source_id = %s limit 1", (item["id"],)
    )
    assert note[0][0] == "Examination timetable: Unit test timetable"
    # Teachers cannot publish examination schedules.
    api.put(
        f"/admin/users/{api.id('teacher1')}/permissions",
        "admin.a",
        {"permissions": ["announcements.manage"]},
    )
    teacher = api.post(
        "/announcements",
        "teacher1",
        {
            "title": "Timetable",
            "body": "x",
            "kind": "exam_schedule",
            "examination_id": exam["id"],
            "targets": [{"target_type": "division", "target_id": api.id("a.co3a")}],
            "audiences": ["students"],
        },
    )
    assert teacher.status_code == 422
    assert error(teacher)["details"]["kind"]


def test_attachments_are_validated_private_and_logged(api: ApiHarness) -> None:
    item = create(api, kind="notice", title="Fee notice")

    def attach(content: bytes, name: str) -> Any:
        return api.client.post(
            f"/api/v1/announcements/{item['id']}/attachments",
            headers=api.headers("admin.a"),
            data={"file": (io.BytesIO(content), name)},
            content_type="multipart/form-data",
        )

    assert attach(b"plain text", "notice.txt").status_code == 422
    added = attach(PDF, "fee-notice.pdf")
    assert added.status_code == 201, added.get_json()
    attachment = data(added)["attachments"][0]
    assert attachment["original_name"] == "fee-notice.pdf"
    # Not visible before publication, even to its audience.
    path = f"/announcements/attachments/{attachment['id']}/file"
    assert api.get(path, "student1").status_code == 404
    publish(api, item["id"])
    file = api.get(path, "student1")
    assert file.status_code == 200
    assert file.data == PDF
    assert file.headers["Content-Disposition"].startswith("attachment;")
    assert api.get(path, "student3").status_code == 404
    assert api.get(path, "parent.b").status_code == 404
    assert api.get(path, "admin.a").status_code == 200
    logs = sql(
        api,
        "select outcome, count(*) from public.document_access_logs "
        "where announcement_attachment_id = %s group by outcome order by outcome",
        (attachment["id"],),
    )
    assert logs == [("allowed", 2), ("denied", 3)]
    feed = data(api.get("/announcements/feed", "student1"))
    assert feed[0]["attachment_count"] == 1
    for n in range(4):
        assert attach(PDF, f"extra-{n}.pdf").status_code == 201
    too_many = attach(PDF, "sixth.pdf")
    assert too_many.status_code == 422
    assert "at most 5" in error(too_many)["details"]["file"][0]
    removed = api.delete(f"/announcements/{item['id']}/attachments/{attachment['id']}", "admin.a")
    assert len(data(removed)["attachments"]) == 4
    assert api.get(path, "student1").status_code == 404
    edited = data(api.get(f"/announcements/{item['id']}", "admin.a"))
    assert edited["edit_count"] == 5  # four files added and one removed after publication


def test_edits_after_publication_keep_the_audience(api: ApiHarness) -> None:
    item = create(api)
    publish(api, item["id"])
    changed = api.patch(
        f"/announcements/{item['id']}",
        "admin.a",
        {"title": "Annual sports day (revised)", "priority": "urgent"},
    )
    assert changed.status_code == 200
    assert data(changed)["edit_count"] == 1
    assert data(changed)["edited_at"]
    locked = api.patch(
        f"/announcements/{item['id']}",
        "admin.a",
        {"targets": [{"target_type": "institution"}], "audiences": ["students"]},
    )
    assert locked.status_code == 422
    assert error(locked)["details"]["targets"] == ["The audience cannot change after publication."]
    assert feed_titles(api, "student1") == ["Annual sports day (revised)"]
    # No new notifications for an edit.
    assert (
        sql(api, "select count(*) from public.notifications where source_id = %s", (item["id"],))[
            0
        ][0]
        == 4
    )


def test_teacher_authors_only_for_their_own_divisions(api: ApiHarness) -> None:
    assert api.post("/announcements", "teacher1", {"title": "x"}).status_code == 403
    assert api.get("/announcements", "teacher1").status_code == 403
    api.put(
        f"/admin/users/{api.id('teacher1')}/permissions",
        "admin.a",
        {"permissions": ["announcements.manage"]},
    )
    other = api.post(
        "/announcements",
        "teacher1",
        {
            "title": "Extra lecture",
            "body": "Saturday 10 am.",
            "targets": [{"target_type": "division", "target_id": api.id("a.co3b")}],
            "audiences": ["students"],
        },
    )
    assert other.status_code == 422
    staff = api.post(
        "/announcements",
        "teacher1",
        {
            "title": "Extra lecture",
            "body": "Saturday 10 am.",
            "targets": [{"target_type": "division", "target_id": api.id("a.co3a")}],
            "audiences": ["teachers"],
        },
    )
    assert staff.status_code == 422
    assert error(staff)["details"]["audiences"]
    own = create(
        api, "teacher1", title="Extra lecture", body="Saturday 10 am.", audiences=["students"]
    )
    assert publish(api, own["id"], "teacher1")["notifications_sent"] == 1  # student1
    assert "Extra lecture" in feed_titles(api, "teacher1")  # their own
    assert [a["title"] for a in data(api.get("/announcements", "teacher1"))] == ["Extra lecture"]
    admin_item = create(api, title="Admin notice")
    assert api.get(f"/announcements/{admin_item['id']}", "teacher1").status_code == 404
    assert api.get(f"/announcements/{own['id']}", "teacher2").status_code == 403
    assert api.get(f"/announcements/{own['id']}", "admin.a").status_code == 200
    assert api.get(f"/announcements/{own['id']}", "admin.b").status_code == 404
    options = data(api.get("/announcements/options", "teacher1"))
    assert options["audiences"] == ["students", "parents"]
    assert "exam_schedule" not in [k["value"] for k in options["kinds"]]


def test_teachers_see_announcements_addressed_to_teachers(api: ApiHarness) -> None:
    item = create(
        api,
        title="Staff meeting",
        targets=[{"target_type": "division", "target_id": api.id("a.co3a")}],
        audiences=["teachers"],
    )
    assert publish(api, item["id"])["notifications_sent"] == 1  # teacher1 teaches CO3-A
    assert feed_titles(api, "teacher1") == ["Staff meeting"]
    assert feed_titles(api, "teacher2") == []
    assert feed_titles(api, "student1") == []
    dept = create(
        api,
        title="Department meeting",
        targets=[{"target_type": "department", "target_id": api.id("a.dept")}],
        audiences=["teachers"],
    )
    assert publish(api, dept["id"])["notifications_sent"] == 3
    assert "Department meeting" in feed_titles(api, "teacher3")


def test_announcements_are_isolated_between_colleges(api: ApiHarness) -> None:
    item = create(api, targets=[{"target_type": "institution"}], audiences=["students", "parents"])
    publish(api, item["id"])
    for outsider in ("student.b", "parent.b", "admin.b"):
        assert feed_titles(api, outsider) == [], outsider
        assert api.get(f"/announcements/feed/{item['id']}", outsider).status_code == 404
    assert api.get(f"/announcements/{item['id']}", "admin.b").status_code == 404
    foreign = api.post(
        "/announcements",
        "admin.b",
        {
            "title": "Cross-college",
            "body": "x",
            "targets": [{"target_type": "division", "target_id": api.id("a.co3a")}],
            "audiences": ["students"],
        },
    )
    assert foreign.status_code == 422
    assert "does not exist in this college" in error(foreign)["details"]["targets"][0]


def test_events_have_organiser_registration_search_and_category(api: ApiHarness) -> None:
    """S-44, S-45 (A-202)."""
    fest = create(
        api,
        title="Tech fest",
        kind="event",
        category="event",
        event_starts_at=iso(timedelta(days=3)),
        event_venue="Main auditorium",
        event_organizer="Computer department",
        event_registration="Register with your class teacher by Friday.",
    )
    publish(api, fest["id"])
    talk = create(
        api,
        title="Career talk",
        kind="event",
        category="academic",
        event_starts_at=iso(timedelta(days=5)),
    )
    publish(api, talk["id"])
    events = data(api.get("/announcements/events", "student1"))
    tech = next(e for e in events if e["id"] == fest["id"])
    assert tech["event_organizer"] == "Computer department"
    assert tech["event_registration"].startswith("Register")
    assert tech["attachment_count"] == 0
    found = data(api.get("/announcements/events?q=auditorium", "student1"))
    assert [e["title"] for e in found] == ["Tech fest"]
    academic = data(api.get("/announcements/events?category=academic", "student1"))
    assert [e["title"] for e in academic] == ["Career talk"]
    detail = data(api.get(f"/announcements/feed/{fest['id']}", "student1"))
    assert detail["event_organizer"] == "Computer department"
    # Organiser and registration belong to events only.
    notice = create(api, title="Holiday", event_organizer="Office", event_registration="x" * 3)
    assert notice["event_organizer"] is None
    assert notice["event_registration"] is None
    too_long = api.post(
        "/announcements",
        "admin.a",
        {
            "title": "Hackathon",
            "body": "Code.",
            "kind": "event",
            "event_starts_at": iso(timedelta(days=4)),
            "event_registration": "x" * 501,
            "targets": [{"target_type": "institution"}],
            "audiences": ["students"],
        },
    )
    assert error(too_long)["details"]["event_registration"]
