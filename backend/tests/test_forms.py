"""Phase 7: forms, submissions, review, documents, file security and reminders.

Seed (college A, semester 3): CO3-A has student1 (login) and student2 (no login);
CO3-B has student3 (login). Guardians: student1 -> parent1 + parent2, student2 ->
parent3 (no login), student3 -> parent1. teacher1 teaches DSU in CO3-A and is its class
teacher; teacher2 teaches DBM in CO3-B. admin.b, student.b and parent.b are college B.
"""

from __future__ import annotations

import io
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import psycopg
import pytest
from werkzeug.datastructures import FileStorage

from services import form_rules, storage
from tests.support.api import ApiHarness
from utils.errors import ValidationError
from utils.validation import Errors

PDF = b"%PDF-1.4\n%test document\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPG = b"\xff\xd8\xff\xe0" + b"\x00" * 64
NOW = datetime.now(UTC)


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


FIELDS = [
    {"label": "Annual family income", "type": "number", "required": True, "min": 0},
    {"label": "Category", "type": "select", "required": True, "options": ["Open", "OBC", "SC"]},
    {"label": "I declare the information is true", "type": "checkbox", "required": True},
]
DOCUMENTS = [{"label": "Income certificate", "required": True}]
ANSWERS = {
    "annual_family_income": 180000,
    "category": "OBC",
    "i_declare_the_information_is_true": True,
}


def make_form(api: ApiHarness, user: str = "admin.a", **overrides: Any) -> dict[str, Any]:
    body = {
        "title": "Scholarship application",
        "description": "Apply for the state scholarship.",
        "form_type": "document_upload",
        "fields": FIELDS,
        "required_documents": DOCUMENTS,
        "due_at": iso(timedelta(days=10)),
        "allow_resubmission": True,
        "targets": [{"target_type": "division", "target_id": api.id("a.co3a")}],
        **overrides,
    }
    response = api.post("/forms", user, body)
    assert response.status_code == 201, response.get_json()
    return data(response)


def published_form(api: ApiHarness, **overrides: Any) -> dict[str, Any]:
    form = make_form(api, **overrides)
    response = api.post(f"/forms/{form['id']}/publish", "admin.a")
    assert response.status_code == 200, response.get_json()
    return data(response)


def assignment_of(api: ApiHarness, form_id: str, student: str) -> str:
    rows = sql(
        api,
        "select id::text from public.student_form_assignments "
        "where form_id = %s and student_id = %s",
        (form_id, api.id(f"{student}.student") if "." not in student else api.id(student)),
    )
    return rows[0][0]


def submit(
    api: ApiHarness,
    user: str,
    assignment_id: str,
    answers: Any = ANSWERS,
    files: dict[str, tuple[bytes, str]] | None = None,
) -> Any:
    form: dict[str, Any] = {"response": json.dumps(answers)}
    for key, (content, name) in (files or {}).items():
        form[f"doc_{key}"] = (io.BytesIO(content), name)
    return api.client.post(
        f"/api/v1/portal/forms/{assignment_id}/submit",
        headers=api.headers(user),
        data=form,
        content_type="multipart/form-data",
    )


def grant(api: ApiHarness, teacher: str, *permissions: str) -> None:
    response = api.put(
        f"/admin/users/{api.id(teacher)}/permissions", "admin.a", {"permissions": list(permissions)}
    )
    assert response.status_code == 200, response.get_json()


# ====================================================================== rules (no database)


def test_field_definitions_are_validated() -> None:
    errors = Errors()
    fields = form_rules.validate_fields(FIELDS, errors)
    assert not errors.fields
    assert [f["key"] for f in fields] == [
        "annual_family_income",
        "category",
        "i_declare_the_information_is_true",
    ]
    for bad, message in [
        ([{"label": "", "type": "text"}], "needs a label"),
        ([{"label": "A", "type": "colour"}], "valid answer type"),
        ([{"label": "Pick", "type": "select", "options": ["Only"]}], "2 to 30 different options"),
        ([{"label": "Same", "type": "text"}, {"label": "Same", "type": "text"}], "unique key"),
        ([{"label": "N", "type": "number", "min": 5, "max": 1}], "min cannot be more than max"),
        ([{"label": "T", "type": "text", "max_length": 9999}], "length limit"),
        ([{"label": f"Q{i}", "type": "text"} for i in range(31)], "at most 30"),
    ]:
        errors = Errors()
        form_rules.validate_fields(bad, errors)
        assert any(message in m for m in errors.fields["fields"]), (bad, errors.fields)
    errors = Errors()
    form_rules.validate_documents([{"label": f"D{i}"} for i in range(11)], errors)
    assert "at most 10" in errors.fields["required_documents"][0]


def test_answers_are_validated_against_the_definition() -> None:
    errors = Errors()
    fields = form_rules.validate_fields(
        [*FIELDS, {"label": "Email", "type": "email"}, {"label": "Born", "type": "date"}], errors
    )
    clean, errs = form_rules.validate_response(fields, {**ANSWERS, "email": " A@B.IN "})
    assert not errs.fields
    assert clean["email"] == "a@b.in"
    assert clean["annual_family_income"] == 180000.0
    _, errs = form_rules.validate_response(
        fields,
        {
            "annual_family_income": -5,
            "category": "General",
            "i_declare_the_information_is_true": False,
            "email": "not-an-email",
            "born": "31-12-2007",
        },
    )
    assert errs.fields == {
        "response.annual_family_income": ["Must be 0 or more."],
        "response.category": ["Choose one of the options."],
        "response.i_declare_the_information_is_true": ["Tick this box to continue."],
        "response.email": ["Enter a valid email address."],
        "response.born": ["Enter a date as YYYY-MM-DD."],
    }
    _, errs = form_rules.validate_response(fields, {})
    assert errs.fields["response.category"] == ["This answer is required."]


def test_submission_window() -> None:
    now = NOW
    form = {
        "status": "published",
        "opens_at": None,
        "due_at": now + timedelta(days=1),
        "deleted_at": None,
    }
    pending = {"status": "pending", "reopened_until": None}
    assert form_rules.submission_window(form, pending, now) == form_rules.Window(True, False, None)
    late = form_rules.submission_window({**form, "due_at": now - timedelta(hours=1)}, pending, now)
    assert late.allowed
    assert late.late
    closed = form_rules.submission_window({**form, "status": "closed"}, pending, now)
    assert not closed.allowed
    assert "closed" in (closed.reason or "")
    reopened = {"status": "pending", "reopened_until": now + timedelta(days=1)}
    assert form_rules.submission_window({**form, "status": "closed"}, reopened, now).allowed
    not_open = form_rules.submission_window(
        {**form, "opens_at": now + timedelta(days=1)}, pending, now
    )
    assert not not_open.allowed
    assert not_open.reason == "This form is not open yet."
    approved = form_rules.submission_window(form, {**pending, "status": "approved"}, now)
    assert not approved.allowed
    final = form_rules.submission_window(form, {**pending, "status": "rejected"}, now)
    assert not final.allowed
    for status in ("submitted", "resubmission_requested"):
        assert form_rules.submission_window(form, {**pending, "status": status}, now).allowed
    assert not form_rules.submission_window({**form, "status": "archived"}, pending, now).allowed


def _file(content: bytes, name: str, mime: str = "") -> FileStorage:
    return FileStorage(stream=io.BytesIO(content), filename=name, content_type=mime)


def test_upload_validation_checks_type_content_and_size() -> None:
    ok = storage.validate_upload(_file(PDF, "../../etc/Income cert.PDF", "application/pdf"), 1024)
    assert (ok.mime_type, ok.extension, ok.original_name) == (
        "application/pdf",
        "pdf",
        "Income cert.PDF",
    )
    assert len(ok.sha256) == 64
    assert (
        storage.validate_upload(_file(PNG, "photo.png", "image/png"), 1024).mime_type == "image/png"
    )
    assert storage.validate_upload(_file(JPG, "scan.jpeg", "image/jpg"), 1024).extension == "jpg"
    for content, name, mime, message in [
        (PDF, "virus.exe", "application/pdf", "Upload a PDF, JPG or PNG file."),
        (b"MZ\x90\x00binary", "doc.pdf", "application/pdf", "Upload a PDF, JPG or PNG file."),
        (PNG, "photo.pdf", "application/pdf", "does not match its type"),
        (PDF, "doc.pdf", "image/png", "does not match its type"),
        (b"", "empty.pdf", "application/pdf", "The file is empty."),
        (PDF + b"x" * 2048, "big.pdf", "application/pdf", "larger than"),
    ]:
        with pytest.raises(ValidationError) as caught:
            storage.validate_upload(_file(content, name, mime), 1024)
        assert message in caught.value.details["file"][0], (name, caught.value.details)
    with pytest.raises(ValidationError):
        storage.validate_upload(None, 1024)
    assert storage.clean_name("C:\\Users\\x\\a\u0000b.pdf") == "ab.pdf"


# ====================================================================== the whole process


def test_form_creation_submission_review_and_approval(api: ApiHarness) -> None:
    form = make_form(api)
    assert form["status"] == "draft"
    assert [t["target_type"] for t in form["targets"]] == ["division"]
    # Drafts are invisible to families and send nothing.
    assert data(api.get("/portal/forms", "student1"))["forms"] == []
    assert (
        sql(api, "select count(*) from public.notifications where source_id = %s", (form["id"],))[
            0
        ][0]
        == 0
    )

    published = data(api.post(f"/forms/{form['id']}/publish", "admin.a"))
    assert published["status"] == "published"
    # student1 + parent1 + parent2 for student1; parent3 (no login) for student2.
    assert published["published"] == {"assigned": 2, "unassigned": 0, "notifications": 4}
    recipients = sql(
        api,
        """
        select coalesce(p.email, pa.full_name) from public.notifications n
        join public.notification_recipients r on r.notification_id = n.id
        left join public.profiles p on p.id = r.profile_id
        left join public.parents pa on pa.id = r.parent_id
        where n.source_id = %s and n.template_code = 'form_assigned' order by 1
        """,
        (form["id"],),
    )
    assert [r[0] for r in recipients] == [
        "Demo Parent Three",
        "parent1@educonnect.test",
        "parent2@educonnect.test",
        "student1@educonnect.test",
    ]
    assert (
        "Demo Student One's form"
        in sql(
            api,
            "select n.body from public.notifications n join public.notification_recipients r "
            "on r.notification_id = n.id where n.source_id = %s and r.profile_id = %s",
            (form["id"], api.id("parent1")),
        )[0][0]
    )

    # Families see the form; others do not.
    mine = data(api.get("/portal/forms", "student1"))
    assert [f["title"] for f in mine["forms"]] == ["Scholarship application"]
    assert mine["forms"][0]["can_submit"] is True
    assert data(api.get("/portal/forms", "parent1"))["summary"]["to_do"] == 1
    assert data(api.get("/portal/forms", "student3"))["forms"] == []
    assert data(api.get("/portal/forms", "parent.b"))["forms"] == []
    assignment = mine["forms"][0]["id"]
    assert api.get(f"/portal/forms/{assignment}", "student3").status_code == 404
    detail = data(api.get(f"/portal/forms/{assignment}", "student1"))
    assert detail["required_documents"][0]["key"] == "income_certificate"
    assert detail["upload_max_mb"] == 5

    # Validation: answers, missing and invalid files.
    missing = submit(api, "student1", assignment, {"category": "Other"})
    assert missing.status_code == 422
    details = error(missing)["details"]
    assert details["documents.income_certificate"] == ["Upload this document."]
    assert details["response.category"] == ["Choose one of the options."]
    wrong = submit(api, "student1", assignment, files={"income_certificate": (PNG, "cert.pdf")})
    assert wrong.status_code == 422
    assert "does not match" in error(wrong)["details"]["documents.income_certificate"][0]
    assert sql(api, "select count(*) from public.documents")[0][0] == 0

    # A parent submits for the child.
    sent = submit(api, "parent1", assignment, files={"income_certificate": (PDF, "income.pdf")})
    assert sent.status_code == 201, sent.get_json()
    assert data(sent)["version"] == 1
    assert data(sent)["is_late"] is False
    row = sql(
        api,
        "select a.status, p.email, a.submission_count from public.student_form_assignments a "
        "join public.profiles p on p.id = a.submitted_by where a.id = %s",
        (assignment,),
    )[0]
    assert row == ("submitted", "parent1@educonnect.test", 1)

    # Staff tracking.
    counts = data(api.get(f"/forms/{form['id']}", "admin.a"))["counts"]
    assert counts["submitted"] == 1
    assert counts["pending"] == 1
    assert counts["total"] == 2
    listed = data(api.get(f"/forms/{form['id']}/assignments?status=submitted", "admin.a"))
    assert [r["student_name"] for r in listed] == ["Demo Student One"]
    incomplete = data(api.get(f"/forms/{form['id']}/assignments?status=incomplete", "admin.a"))
    assert [r["student_name"] for r in incomplete] == ["Demo Student Two"]
    review = data(api.get(f"/forms/assignments/{assignment}", "admin.a"))
    assert review["can_review"] is True
    assert review["versions"][0]["response"]["category"] == "OBC"
    doc_id = review["documents"][0]["id"]
    assert review["documents"][0]["verification_status"] == "pending"

    # Reject with a document remark: returned for correction, families told.
    rejected = api.post(
        f"/forms/assignments/{assignment}/review",
        "admin.a",
        {
            "decision": "reject",
            "remarks": "The certificate is from 2023. Upload the current one.",
            "documents": [{"id": doc_id, "status": "rejected", "remarks": "Out of date"}],
        },
    )
    assert rejected.status_code == 200, rejected.get_json()
    assert data(rejected)["status"] == "resubmission_requested"
    assert data(rejected)["notifications"] == 3
    portal = data(api.get(f"/portal/forms/{assignment}", "student1"))
    assert portal["status"] == "resubmission_requested"
    assert portal["can_submit"] is True
    assert portal["review_notes"].startswith("The certificate is from 2023")

    # Resubmitting without replacing the rejected file is refused.
    again = submit(api, "student1", assignment)
    assert again.status_code == 422
    assert error(again)["details"]["documents.income_certificate"] == [
        "This document was rejected. Upload a new file."
    ]
    second = submit(api, "student1", assignment, files={"income_certificate": (JPG, "new.jpg")})
    assert second.status_code == 201, second.get_json()
    assert data(second)["version"] == 2
    docs = sql(
        api,
        "select version, verification_status, mime_type from public.documents "
        "where assignment_id = %s order by version",
        (assignment,),
    )
    assert docs == [(1, "superseded", "application/pdf"), (2, "pending", "image/jpeg")]

    # Approve: the pending document is verified too.
    approved = api.post(
        f"/forms/assignments/{assignment}/review", "admin.a", {"decision": "approve"}
    )
    assert approved.status_code == 200, approved.get_json()
    final = data(approved)
    assert final["status"] == "approved"
    current = [d for d in final["documents"] if d["verification_status"] != "superseded"]
    assert [d["verification_status"] for d in current] == ["verified"]
    assert [v["status"] for v in final["versions"]] == ["approved", "resubmission_requested"]
    assert [e["action"] for e in final["events"]] == [
        "assigned",
        "submitted",
        "document_rejected",
        "resubmission_requested",
        "resubmitted",
        "document_verified",
        "approved",
    ]
    approved_note = sql(
        api,
        "select count(*) from public.notifications "
        "where source_id = %s and template_code = 'form_approved'",
        (form["id"],),
    )
    assert approved_note[0][0] == 3
    # Approved is final for the family.
    blocked = submit(api, "student1", assignment, files={"income_certificate": (PDF, "x.pdf")})
    assert blocked.status_code == 409
    assert error(blocked)["code"] == "submission_closed"
    # Audit history.
    actions = {
        r[0] for r in sql(api, "select action from public.audit_logs where action like 'form.%%'")
    }
    assert {
        "form.created",
        "form.published",
        "form.submitted",
        "form.submission_resubmission_requested",
        "form.submission_approved",
    } <= actions


def test_documents_are_private_and_every_download_is_logged(api: ApiHarness) -> None:
    form = published_form(api)
    assignment = assignment_of(api, form["id"], "student1")
    assert (
        submit(
            api, "student1", assignment, files={"income_certificate": (PDF, "inc.pdf")}
        ).status_code
        == 201
    )
    doc_id = sql(
        api, "select id::text from public.documents where assignment_id = %s", (assignment,)
    )[0][0]
    for user in ("student1", "parent1", "parent2", "admin.a"):
        response = api.get(f"/documents/{doc_id}/file", user)
        assert response.status_code == 200, user
        assert response.data == PDF
        assert response.headers["Content-Type"] == "application/pdf"
        assert response.headers["Content-Disposition"].startswith("attachment;")
        assert response.headers["Cache-Control"] == "private, no-store"
        assert response.headers["X-Content-Type-Options"] == "nosniff"
    for user in ("student3", "parent.b", "teacher1", "teacher2", "admin.b"):
        assert api.get(f"/documents/{doc_id}/file", user).status_code == 404, user
    outcomes = sql(
        api,
        "select outcome, count(*) from public.document_access_logs "
        "where document_id = %s and action = 'download' group by outcome order by outcome",
        (doc_id,),
    )
    assert outcomes == [("allowed", 4), ("denied", 5)]
    # The stored object name is generated, never the user's file name.
    path = sql(api, "select storage_path from public.documents where id = %s", (doc_id,))[0][0]
    assert path.startswith(f"{api.id('inst_a')}/form_uploads/")
    assert "inc" not in path
    log = data(api.get(f"/documents/{doc_id}/access-log", "admin.a"))
    assert {entry["outcome"] for entry in log} == {"allowed", "denied"}
    assert api.get(f"/documents/{doc_id}/access-log", "student1").status_code == 403


def test_late_submissions_close_and_reopen_for_one_student(api: ApiHarness) -> None:
    form = published_form(api)
    assignment = assignment_of(api, form["id"], "student1")
    sql(
        api,
        "update public.forms set due_at = now() - interval '2 days' where id = %s",
        (form["id"],),
    )
    listed = data(api.get("/portal/forms", "student1"))["forms"][0]
    assert listed["is_overdue"] is True
    assert listed["would_be_late"] is True
    late = submit(api, "student1", assignment, files={"income_certificate": (PDF, "a.pdf")})
    assert late.status_code == 201
    assert data(late)["is_late"] is True
    assert (
        data(api.get(f"/forms/{form['id']}/assignments?late=true", "admin.a"))[0]["is_late"] is True
    )

    other = assignment_of(api, form["id"], "student2")
    assert data(api.post(f"/forms/{form['id']}/close", "admin.a"))["status"] == "closed"
    sql(api, "update public.forms set allow_resubmission = true where id = %s", (form["id"],))
    # Closed: nothing more can be submitted.
    student1_view = data(api.get(f"/portal/forms/{assignment}", "student1"))
    assert student1_view["can_submit"] is False
    assert "closed" in student1_view["closed_reason"]
    # Reopen for one student (administrators only, with a reason and a future time).
    assert (
        api.post(
            f"/forms/assignments/{other}/reopen", "admin.a", {"reason": "Medical leave"}
        ).status_code
        == 422
    )
    past = api.post(
        f"/forms/assignments/{other}/reopen",
        "admin.a",
        {"reason": "Medical leave", "until": iso(timedelta(hours=-1))},
    )
    assert error(past)["details"]["until"] == ["Choose a time in the future."]
    reopened = api.post(
        f"/forms/assignments/{other}/reopen",
        "admin.a",
        {"reason": "Medical leave", "until": iso(timedelta(days=3))},
    )
    assert reopened.status_code == 200, reopened.get_json()
    assert (
        sql(
            api,
            "select count(*) from public.notifications "
            "where template_code = 'form_reopened' and source_id = %s",
            (form["id"],),
        )[0][0]
        == 1
    )  # parent3 (student2 has no login)
    assert (
        sql(
            api,
            "select reopened_until is not null from public.student_form_assignments where id = %s",
            (other,),
        )[0][0]
        is True
    )
    # Reopening the form for everyone and archiving.
    assert data(api.post(f"/forms/{form['id']}/reopen", "admin.a"))["status"] == "published"
    assert api.post(f"/forms/{form['id']}/archive", "admin.a").status_code == 409
    api.post(f"/forms/{form['id']}/close", "admin.a")
    assert data(api.post(f"/forms/{form['id']}/archive", "admin.a"))["status"] == "archived"
    assert data(api.get("/portal/forms", "student1"))["forms"] == []


def test_definitions_lock_after_submission_and_drafts_delete(api: ApiHarness) -> None:
    form = published_form(api)
    assignment = assignment_of(api, form["id"], "student1")
    edited = api.patch(f"/forms/{form['id']}", "admin.a", {"title": "Scholarship 2026"})
    assert data(edited)["title"] == "Scholarship 2026"
    submit(api, "student1", assignment, files={"income_certificate": (PDF, "a.pdf")})
    locked = api.patch(f"/forms/{form['id']}", "admin.a", {"fields": FIELDS[:1]})
    assert locked.status_code == 422
    assert "cannot change" in error(locked)["details"]["fields"][0]
    assert data(api.get(f"/forms/{form['id']}", "admin.a"))["definition_locked"] is True
    assert api.delete(f"/forms/{form['id']}", "admin.a").status_code == 409
    draft = make_form(api, title="Draft only")
    assert api.delete(f"/forms/{draft['id']}", "admin.a").status_code == 200
    assert api.get(f"/forms/{draft['id']}", "admin.a").status_code == 404
    # Publishing needs a future closing date and somebody to assign.
    nobody = make_form(api, targets=[])
    response = api.post(f"/forms/{nobody['id']}/publish", "admin.a")
    assert error(response)["details"]["targets"]


def test_teachers_manage_only_their_own_forms_and_divisions(api: ApiHarness) -> None:
    assert api.post("/forms", "teacher1", {"title": "x"}).status_code == 403
    assert api.get("/forms", "teacher1").status_code == 403
    grant(api, "teacher1", "forms.manage", "forms.read")
    outside = api.post(
        "/forms",
        "teacher1",
        {
            "title": "Trip consent",
            "fields": FIELDS,
            "targets": [{"target_type": "division", "target_id": api.id("a.co3b")}],
        },
    )
    assert outside.status_code == 422
    assert "Teachers can choose only" in error(outside)["details"]["targets"][0]
    college = api.post(
        "/forms",
        "teacher1",
        {"title": "Trip", "fields": FIELDS, "targets": [{"target_type": "institution"}]},
    )
    assert college.status_code == 422
    student3 = api.post(
        "/forms",
        "teacher1",
        {
            "title": "Trip",
            "fields": FIELDS,
            "targets": [{"target_type": "student", "target_id": api.id("student3.student")}],
        },
    )
    assert student3.status_code == 422
    own = make_form(api, "teacher1", title="Industrial visit consent", required_documents=[])
    assert data(api.post(f"/forms/{own['id']}/publish", "teacher1"))["counts"]["total"] == 2
    options = data(api.get("/forms/options", "teacher1"))
    assert [d["id"] for d in options["divisions"]] == [api.id("a.co3a")]
    assert options["target_types"] == ["division", "student"]
    # The teacher reviews submissions to their own form, but cannot reopen one.
    assignment = assignment_of(api, own["id"], "student1")
    assert submit(api, "student1", assignment).status_code == 201
    reviewed = api.post(
        f"/forms/assignments/{assignment}/review", "teacher1", {"decision": "approve"}
    )
    assert reviewed.status_code == 200
    reopen = api.post(
        f"/forms/assignments/{assignment}/reopen",
        "teacher1",
        {"reason": "x", "until": iso(timedelta(days=1))},
    )
    assert reopen.status_code == 403
    # Another teacher, and the other college, cannot see it at all.
    assert api.get(f"/forms/{own['id']}", "teacher2").status_code == 403
    grant(api, "teacher2", "forms.read")
    assert api.get(f"/forms/{own['id']}", "teacher2").status_code == 404
    assert api.get(f"/forms/{own['id']}", "admin.b").status_code == 404
    # The admin's college-wide form: teacher2 (forms.read) sees only CO3-B students.
    wide = published_form(
        api,
        title="ID card details",
        required_documents=[],
        targets=[{"target_type": "institution"}],
    )
    seen = data(api.get(f"/forms/{wide['id']}/assignments", "teacher2"))
    assert [r["student_name"] for r in seen] == ["Demo Student Three"]
    view = data(api.get(f"/forms/{wide['id']}", "teacher2"))
    assert view["can_manage"] is False
    assert view["counts"]["total"] == 1
    assert view["targets"] == []
    assert api.post(f"/forms/{wide['id']}/close", "teacher2").status_code == 403
    listed = {f["title"] for f in data(api.get("/forms", "teacher2"))}
    assert listed == {"ID card details"}
    # teacher1 still lists their own form and the college-wide one.
    assert {f["title"] for f in data(api.get("/forms", "teacher1"))} == {
        "Industrial visit consent",
        "ID card details",
    }


def test_retargeting_assigns_new_students_and_removes_untouched_ones(api: ApiHarness) -> None:
    form = published_form(api, required_documents=[])
    a1 = assignment_of(api, form["id"], "student1")
    assert submit(api, "student1", a1).status_code == 201
    changed = api.patch(
        f"/forms/{form['id']}",
        "admin.a",
        {"targets": [{"target_type": "division", "target_id": api.id("a.co3b")}]},
    )
    assert changed.status_code == 200, changed.get_json()
    students = sql(
        api,
        "select s.full_name from public.student_form_assignments a join public.students s "
        "on s.id = a.student_id where a.form_id = %s order by 1",
        (form["id"],),
    )
    # student1 keeps the submitted assignment; student2 (untouched) is removed.
    assert [r[0] for r in students] == ["Demo Student One", "Demo Student Three"]
    assert data(api.post(f"/forms/{form['id']}/sync", "admin.a"))["assigned"] == 0


def test_student_record_documents_upload_verify_and_delete(api: ApiHarness) -> None:
    student = api.id("student1.student")
    uploaded = api.upload(
        f"/documents/students/{student}",
        "parent1",
        "aadhaar.png",
        PNG,
        title="Aadhaar card",
        category="identity",
    )
    assert uploaded.status_code == 201, uploaded.get_json()
    doc = data(uploaded)
    assert doc["verification_status"] == "pending"
    assert doc["category_label"] == "Identity proof"
    assert "storage_path" not in doc
    listing = data(api.get(f"/documents/students/{student}", "student1"))
    assert [d["title"] for d in listing["documents"]] == ["Aadhaar card"]
    assert listing["documents"][0]["can_delete"] is False  # uploaded by the parent
    assert api.get(f"/documents/students/{student}", "student3").status_code == 404
    assert api.get(f"/documents/students/{student}", "teacher1").status_code == 404
    assert api.get(f"/documents/students/{student}", "admin.b").status_code == 404
    bad = api.upload(
        f"/documents/students/{student}",
        "student1",
        "notes.txt",
        b"hello",
        title="Notes",
        category="other",
    )
    assert bad.status_code == 422
    assert data(api.get("/documents?status=pending", "admin.a"))[0]["title"] == "Aadhaar card"
    assert api.get("/documents", "teacher1").status_code == 403
    assert (
        api.post(f"/documents/{doc['id']}/verify", "student1", {"status": "verified"}).status_code
        == 403
    )
    no_reason = api.post(f"/documents/{doc['id']}/verify", "admin.a", {"status": "rejected"})
    assert no_reason.status_code == 422
    verified = data(api.post(f"/documents/{doc['id']}/verify", "admin.a", {"status": "verified"}))
    assert verified["verification_status"] == "verified"
    assert verified["verified_by_name"]
    assert api.delete(f"/documents/{doc['id']}", "parent1").status_code == 403
    mine = data(
        api.upload(
            f"/documents/students/{student}",
            "student1",
            "mark.pdf",
            PDF,
            title="SSC marksheet",
            category="marksheet",
        )
    )
    assert api.delete(f"/documents/{mine['id']}", "student1").status_code == 200
    assert api.get(f"/documents/{mine['id']}/file", "student1").status_code == 404
    office = data(
        api.upload(
            f"/documents/students/{student}",
            "admin.a",
            "lc.pdf",
            PDF,
            title="Leaving certificate",
            category="certificate",
        )
    )
    assert office["verification_status"] == "verified"


def test_upload_size_limit_follows_the_college_setting(api: ApiHarness) -> None:
    changed = api.patch("/admin/institution/settings", "admin.a", {"upload_max_mb": 1})
    assert changed.status_code == 200, changed.get_json()
    big = PDF + b"0" * (1024 * 1024)
    response = api.upload(
        f"/documents/students/{api.id('student1.student')}",
        "student1",
        "big.pdf",
        big,
        title="Big",
        category="other",
    )
    assert response.status_code in (413, 422)
    assert sql(api, "select count(*) from public.documents")[0][0] == 0


def test_storage_failures_leave_no_records_or_files(
    api: ApiHarness, monkeypatch: pytest.MonkeyPatch
) -> None:
    form = published_form(api)
    assignment = assignment_of(api, form["id"], "student1")
    backend = api.app.extensions["storage"]

    def broken(*_args: Any, **_kwargs: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(backend, "put", broken)
    failed = submit(api, "student1", assignment, files={"income_certificate": (PDF, "a.pdf")})
    assert failed.status_code == 503
    assert error(failed)["code"] == "storage_unavailable"
    monkeypatch.undo()
    # A database failure after the file was written removes the file again.
    from services import audit_service

    written: list[str] = []
    real_put = backend.put

    def tracking_put(path: str, content: bytes, content_type: str) -> None:
        written.append(path)
        real_put(path, content, content_type)

    def failing_record(*_args: Any, **_kwargs: Any) -> None:
        raise RuntimeError("database went away")

    monkeypatch.setattr(backend, "put", tracking_put)
    monkeypatch.setattr(audit_service, "record", failing_record)
    api.app.config["PROPAGATE_EXCEPTIONS"] = False
    response = submit(api, "student1", assignment, files={"income_certificate": (PDF, "a.pdf")})
    assert response.status_code == 500
    assert written
    assert not (Path(backend.root) / backend.bucket / written[0]).exists()
    assert sql(api, "select count(*) from public.documents")[0][0] == 0
    assert (
        sql(api, "select status from public.student_form_assignments where id = %s", (assignment,))[
            0
        ][0]
        == "pending"
    )


# ====================================================================== reminders


def run_reminders(api: ApiHarness) -> dict[str, Any]:
    response = api.post("/admin/reminders/run", "admin.a")
    assert response.status_code == 200, response.get_json()
    return data(response)["counts"]


def test_form_reminders_for_due_overdue_and_incomplete(api: ApiHarness) -> None:
    form = published_form(api)
    first = run_reminders(api)
    # Assignment notices were already sent at publication: nothing repeats.
    assert first["form_assigned"] == 0
    assert first["form_due"] == 0
    assert first["form_incomplete"] == 0
    sql(
        api,
        "update public.forms set due_at = now() + interval '20 hours' where id = %s",
        (form["id"],),
    )
    due = run_reminders(api)
    assert due["form_due"] == 4
    assert run_reminders(api)["form_due"] == 0  # deduplicated
    titles = {
        r[0]
        for r in sql(api, "select title from public.notifications where template_code = 'form_due'")
    }
    assert titles == {"Due tomorrow: Scholarship application"}
    # A submitted student gets no more reminders.
    a1 = assignment_of(api, form["id"], "student1")
    submit(api, "student1", a1, files={"income_certificate": (PDF, "a.pdf")})
    sql(
        api,
        "update public.forms set due_at = now() - interval '1 hour' where id = %s",
        (form["id"],),
    )
    overdue = run_reminders(api)
    assert overdue["form_overdue"] == 1  # parent3, for student2 only
    sql(
        api,
        "update public.forms set due_at = now() - interval '8 days' where id = %s",
        (form["id"],),
    )
    assert run_reminders(api)["form_overdue"] == 1  # the second overdue reminder
    sql(
        api,
        "update public.forms set due_at = now() - interval '30 days' where id = %s",
        (form["id"],),
    )
    assert run_reminders(api)["form_overdue"] == 0  # at most 3, and 3 weeks ahead is past it
    # A closed form sends nothing.
    api.post(f"/forms/{form['id']}/close", "admin.a")
    sql(
        api,
        "update public.forms set due_at = now() + interval '20 hours' where id = %s",
        (form["id"],),
    )
    assert sum(v for k, v in run_reminders(api).items() if k.startswith("form_")) == 0
    # Incomplete reminders: a form without a closing date, assigned 8 days ago.
    other = published_form(api, title="Hostel details", due_at=None, required_documents=[])
    sql(
        api,
        "update public.student_form_assignments set assigned_at = now() - interval '8 days' "
        "where form_id = %s",
        (other["id"],),
    )
    sql(
        api,
        "update public.forms set published_at = now() - interval '8 days' where id = %s",
        (other["id"],),
    )
    assert run_reminders(api)["form_incomplete"] == 4
    assert run_reminders(api)["form_incomplete"] == 0
    # Reminders can be switched off.
    api.patch("/admin/institution/settings", "admin.a", {"form_reminders_enabled": False})
    sql(
        api,
        "update public.student_form_assignments set assigned_at = now() - interval '15 days' "
        "where form_id = %s",
        (other["id"],),
    )
    assert run_reminders(api)["form_incomplete"] == 0
    runs = data(api.get("/admin/reminders/runs", "admin.a"))
    assert len(runs) >= 8
    assert runs[0]["trigger_kind"] == "manual"
    assert api.post("/admin/reminders/run", "teacher1").status_code == 403


def test_manual_reminder_once_a_day(api: ApiHarness) -> None:
    form = published_form(api)
    assert data(api.post(f"/forms/{form['id']}/remind", "admin.a"))["notifications"] == 4
    assert data(api.post(f"/forms/{form['id']}/remind", "admin.a"))["notifications"] == 0
    report = api.get(f"/forms/{form['id']}/report?format=csv", "admin.a")
    assert report.status_code == 200
    text = report.data.decode("utf-8-sig")
    assert "Demo Student One" in text
    assert "Not submitted" in text
    assert api.get(f"/forms/{form['id']}/report?format=pdf", "admin.a").data.startswith(b"%PDF")


def test_semester_targets_and_forms_that_open_later(api: ApiHarness) -> None:
    form = published_form(
        api,
        required_documents=[],
        targets=[{"target_type": "semester", "target_id": api.id("a.sem3")}],
    )
    assert data(api.get(f"/forms/{form['id']}", "admin.a"))["counts"]["total"] == 3
    # A form that opens later sends its notices when it opens.
    later = published_form(
        api,
        title="Library card",
        required_documents=[],
        opens_at=iso(timedelta(days=1)),
        due_at=iso(timedelta(days=5)),
    )
    assert (
        sql(api, "select count(*) from public.notifications where source_id = %s", (later["id"],))[
            0
        ][0]
        == 0
    )
    waiting = [
        f
        for f in data(api.get("/portal/forms", "student1"))["forms"]
        if f["title"] == "Library card"
    ]
    assert waiting[0]["can_submit"] is False
    assert waiting[0]["closed_reason"] == "This form is not open yet."
    sql(
        api,
        "update public.forms set opens_at = now() - interval '1 minute' where id = %s",
        (later["id"],),
    )
    assert run_reminders(api)["form_assigned"] == 4


# ====================================================================== Phase 7 (A-203)


def test_radio_questions_drafts_and_status_words() -> None:
    errors = Errors()
    fields = form_rules.validate_fields(
        [{"label": "Hostel needed", "type": "radio", "options": ["Yes", "No"]}], errors
    )
    assert not errors.fields
    assert fields[0]["options"] == ["Yes", "No"]
    bad = Errors()
    form_rules.validate_fields([{"label": "Pick", "type": "radio", "options": ["Yes"]}], bad)
    assert bad.fields
    clean, errs = form_rules.validate_response(fields, {"hostel_needed": "Maybe"})
    assert errs.fields
    assert not clean
    # A draft needs nothing yet, but what is given must be valid.
    required = [{**fields[0], "required": True}]
    draft, errs = form_rules.validate_draft(required, {})
    assert draft == {}
    assert not errs.fields
    words = form_rules.display_status
    assert words({"status": "pending"}) == "not_started"
    assert words({"status": "pending", "draft_saved_at": NOW}) == "draft"
    assert words({"status": "submitted"}) == "submitted"
    assert words({"status": "submitted", "review_started_at": NOW}) == "under_review"
    assert words({"status": "resubmission_requested"}) == "changes_requested"
    assert words({"status": "approved"}) == "approved"


@pytest.mark.database
def test_drafts_save_submit_and_review_locks_editing(api: ApiHarness) -> None:
    form = published_form(api)
    assignment = assignment_of(api, form["id"], "student1")
    base = f"/portal/forms/{assignment}"
    assert data(api.get(base, "student1"))["display_status"] == "not_started"

    saved = api.put(f"{base}/draft", "student1", {"response": {"category": "OBC"}})
    assert saved.status_code == 200, saved.get_json()
    bad = api.put(f"{base}/draft", "student1", {"response": {"category": "Unknown"}})
    assert bad.status_code == 422
    assert api.put(f"{base}/draft", "student3", {"response": {}}).status_code == 404
    opened = data(api.get(base, "parent1"))  # a linked parent sees the same draft
    assert opened["display_status"] == "draft"
    assert opened["draft"] == {"category": "OBC"}
    listed = data(api.get("/portal/forms", "student1"))["forms"]
    assert next(f for f in listed if f["id"] == assignment)["display_status"] == "draft"

    assert data(api.delete(f"{base}/draft", "student1"))["discarded"]
    assert data(api.get(base, "student1"))["draft"] is None
    api.put(f"{base}/draft", "student1", {"response": {"category": "SC"}})

    sent = submit(api, "student1", assignment, files={"income_certificate": (PDF, "inc.pdf")})
    assert sent.status_code == 201, sent.get_json()
    after = data(api.get(base, "student1"))
    assert after["display_status"] == "submitted"
    assert after["draft"] is None
    # Before review it can still be changed.
    assert after["can_submit"] is True

    # A reviewer opens it: the family sees "Under review" and can no longer change it.
    data(api.get(f"/forms/assignments/{assignment}", "admin.a"))
    locked = data(api.get(base, "student1"))
    assert locked["display_status"] == "under_review"
    assert locked["can_submit"] is False
    assert "reviewing" in locked["closed_reason"]
    assert api.put(f"{base}/draft", "student1", {"response": {}}).status_code == 409
    again = submit(api, "student1", assignment, files={"income_certificate": (PDF, "inc.pdf")})
    assert again.status_code == 409

    # Asked for changes: editable again, and shown as "Changes requested".
    reviewed = api.post(
        f"/forms/assignments/{assignment}/review",
        "admin.a",
        {"decision": "reject", "remarks": "The certificate is unreadable."},
    )
    assert reviewed.status_code == 200, reviewed.get_json()
    state = data(api.get(base, "student1"))
    assert state["display_status"] == "changes_requested"
    assert state["can_submit"] is True


@pytest.mark.database
def test_new_document_categories(api: ApiHarness) -> None:
    options = data(api.get(f"/documents/students/{api.id('student1.student')}", "admin.a"))
    values = {c["value"] for c in options["categories"]}
    assert {"academic", "examination", "administrative", "circular", "study_material"} <= values
