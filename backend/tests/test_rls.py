"""Row Level Security: direct database access with a user's JWT (Supabase Data API /
Realtime) sees exactly what the API would allow, and can never write."""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import psycopg
import pytest
from psycopg import errors

from tests.support.db import SeededDatabase

pytestmark = pytest.mark.database


@pytest.fixture
def conn(seeded_db: SeededDatabase) -> Iterator[psycopg.Connection]:
    with seeded_db.connect() as connection:
        yield connection


@pytest.fixture
def ids(seeded_db: SeededDatabase) -> Any:
    return seeded_db.ids


@contextmanager
def as_user(
    conn: psycopg.Connection,
    profile_id: str | None,
    *,
    session: str = "new",
    role: str = "authenticated",
) -> Iterator[psycopg.Connection]:
    """Run as a client role with Supabase-style JWT claims; always rolled back.

    session="new" opens a live API session first, "none" uses a session id the API
    never issued, "revoked" uses a session that was logged out.
    """
    with conn.transaction(force_rollback=True):
        session_id = str(uuid.uuid4())
        if profile_id and session in ("new", "revoked"):
            conn.execute(
                "insert into public.user_sessions (id, profile_id, app) values (%s, %s, 'portal')",
                (session_id, profile_id),
            )
            if session == "revoked":
                conn.execute(
                    "update public.user_sessions set revoked_at = now(), revoked_reason = 'logout' "
                    "where id = %s",
                    (session_id,),
                )
        conn.execute(f"set local role {role}")  # type: ignore[arg-type]
        if profile_id:
            claims = {"sub": profile_id, "session_id": session_id, "role": "authenticated"}
            conn.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps(claims),))
        yield conn


def visible(conn: psycopg.Connection, table: str, column: str = "id") -> set[str]:
    return {str(r[0]) for r in conn.execute(f"select {column} from public.{table}").fetchall()}  # type: ignore[arg-type]


def test_anon_role_has_no_access(conn: psycopg.Connection) -> None:
    for table in ("students", "profiles", "audit_logs"):
        with pytest.raises(errors.InsufficientPrivilege), as_user(conn, None, role="anon"):
            conn.execute(f"select 1 from public.{table}")  # type: ignore[arg-type]


def test_authenticated_without_identity_sees_nothing(conn: psycopg.Connection) -> None:
    with as_user(conn, None):
        assert visible(conn, "students") == set()
        assert visible(conn, "institutions") == set()


def test_student_sees_only_own_record(conn: psycopg.Connection, ids: Any) -> None:
    with as_user(conn, ids["student1"]):
        assert visible(conn, "students") == {ids["student1.student"]}
        assert visible(conn, "profiles") == {ids["student1"]}
        assert visible(conn, "student_enrollments", "student_id") == {ids["student1.student"]}
        # Guardian links of their own record only.
        assert visible(conn, "student_parents", "student_id") == {ids["student1.student"]}


def test_parent_sees_only_linked_children(conn: psycopg.Connection, ids: Any) -> None:
    with as_user(conn, ids["parent1"]):
        assert visible(conn, "students") == {ids["student1.student"], ids["student3.student"]}
        assert visible(conn, "parents") == {ids["parent1.parent"]}
    with as_user(conn, ids["parent2"]):
        assert visible(conn, "students") == {ids["student1.student"]}
    with as_user(conn, ids["parent.b"]):
        assert visible(conn, "students") == {ids["student.b.student"]}


def test_teacher_sees_only_assigned_classes(conn: psycopg.Connection, ids: Any) -> None:
    with as_user(conn, ids["teacher1"]):
        assert visible(conn, "students") == {ids["student1.student"], ids["student2.student"]}
    with as_user(conn, ids["teacher3"]):
        assert visible(conn, "students") == set()
    with as_user(conn, ids["teacher1"]):
        # Teachers never see fees or guardian contact records.
        assert visible(conn, "parents") == set()
        assert visible(conn, "student_parents") == set()


def test_fee_records_follow_guardianship(conn: psycopg.Connection, ids: Any) -> None:
    """Fees, payments, adjustments and fee reminders: the student, their guardians and
    the college's admins; never teachers; receipt counters admins only."""
    with conn.transaction(force_rollback=True):
        fees = {}
        for handle in ("student1", "student2"):
            fees[handle] = str(
                conn.execute(
                    """insert into public.student_fees
                           (institution_id, student_id, academic_year_id, name, category,
                            amount_due)
                       values (%s, %s, %s, 'Tuition', 'tuition', 1000) returning id""",
                    (ids["inst_a"], ids[f"{handle}.student"], ids["a.year"]),
                ).fetchone()[0]  # type: ignore[index]
            )
            conn.execute(
                """insert into public.fee_payments
                       (institution_id, student_fee_id, amount, method, receipt_no)
                   values (%s, %s, 100, 'cash', %s)""",
                (ids["inst_a"], fees[handle], f"RLS-{handle}"),
            )
            conn.execute(
                """insert into public.fee_adjustments
                       (institution_id, student_fee_id, kind, amount, reason, approved_by)
                   values (%s, %s, 'concession', 50, 'Test', %s)""",
                (ids["inst_a"], fees[handle], ids["admin.a"]),
            )
            conn.execute(
                """insert into public.fee_notification_events
                       (institution_id, student_id, student_fee_id, kind, condition, dedupe_key)
                   values (%s, %s, %s, 'upcoming', '{}', %s)""",
                (ids["inst_a"], ids[f"{handle}.student"], fees[handle], f"rls:{handle}"),
            )
        conn.execute(
            "insert into public.fee_receipt_counters (institution_id, fiscal_year) values (%s, %s)",
            (ids["inst_a"], "2026-27"),
        )
        tables = ("student_fees", "fee_payments", "fee_adjustments", "fee_notification_events")
        with as_user(conn, ids["parent2"]):
            for table in tables:
                assert visible(
                    conn, table, "student_fee_id" if table != "student_fees" else "id"
                ) == {fees["student1"]}, table
            assert visible(conn, "fee_receipt_counters") == set()
        with as_user(conn, ids["teacher1"]):
            for table in (*tables, "fee_receipt_counters"):
                assert visible(conn, table) == set(), table
        with as_user(conn, ids["admin.a"]):
            assert visible(conn, "fee_adjustments", "student_fee_id") == set(fees.values())
            assert len(visible(conn, "fee_receipt_counters")) == 1
        with as_user(conn, ids["admin.b"]):
            for table in (*tables, "fee_receipt_counters"):
                assert visible(conn, table) == set(), table


def test_teacher_attendance_limited_to_taught_subjects(conn: psycopg.Connection, ids: Any) -> None:
    session_sql = """insert into public.attendance_sessions
                         (institution_id, division_id, subject_id, session_date, period_no)
                     values (%s, %s, %s, '2026-07-02', %s) returning id"""
    dsu = conn.execute(session_sql, (ids["inst_a"], ids["a.co3a"], ids["a.dsu"], 1)).fetchone()[0]
    dbm = conn.execute(session_sql, (ids["inst_a"], ids["a.co3b"], ids["a.dbm"], 1)).fetchone()[0]
    for session, student in ((dsu, "student1.student"), (dbm, "student3.student")):
        conn.execute(
            "insert into public.attendance_records "
            "(institution_id, session_id, student_id, status) "
            "values (%s, %s, %s, 'absent')",
            (ids["inst_a"], session, ids[student]),
        )
    conn.commit()
    with as_user(conn, ids["teacher1"]):
        assert visible(conn, "attendance_sessions") == {str(dsu)}
        assert visible(conn, "attendance_records", "session_id") == {str(dsu)}
    with as_user(conn, ids["teacher2"]):
        assert visible(conn, "attendance_sessions") == {str(dbm)}
    with as_user(conn, ids["parent1"]):  # both children
        assert visible(conn, "attendance_records", "session_id") == {str(dsu), str(dbm)}
    with as_user(conn, ids["student1"]):
        assert visible(conn, "attendance_records", "session_id") == {str(dsu)}


def test_attendance_history_and_alerts_follow_scope(conn: psycopg.Connection, ids: Any) -> None:
    """Phase 4 tables: change history for staff of the class; alert state and events for
    the student, their guardians, their teachers and admins."""
    from datetime import date

    from services import attendance_alerts

    session = conn.execute(
        "insert into public.attendance_sessions (institution_id, division_id, subject_id, "
        "session_date, period_no, status, submitted_at) "
        "values (%s, %s, %s, '2026-07-03', 1, 'submitted', now()) returning id",
        (ids["inst_a"], ids["a.co3a"], ids["a.dsu"]),
    ).fetchone()[0]
    for student in ("student1.student", "student2.student"):
        conn.execute(
            "insert into public.attendance_records (institution_id, session_id, student_id, "
            "status) values (%s, %s, %s, 'absent')",
            (ids["inst_a"], session, ids[student]),
        )
        conn.execute(
            "insert into public.attendance_record_changes (institution_id, session_id, "
            "student_id, change_type, new_status) values (%s, %s, %s, 'marked', 'absent')",
            (ids["inst_a"], session, ids[student]),
        )
    conn.execute(
        "update public.institutions set settings = settings || '{\"attendance_min_sessions\": 1}' "
        "where id = %s",
        (ids["inst_a"],),
    )
    attendance_alerts.evaluate(
        conn,
        institution_id=ids["inst_a"],
        semester_id=ids["a.sem3"],
        student_ids=[ids["student1.student"], ids["student2.student"]],
        subject_ids=None,
        source_session_id=str(session),
        actor_profile_id=None,
        today=date(2026, 7, 3),
    )
    conn.commit()
    s1, s2 = ids["student1.student"], ids["student2.student"]
    with as_user(conn, ids["teacher1"]):
        assert len(visible(conn, "attendance_record_changes")) == 2
        assert visible(conn, "attendance_alert_states", "student_id") == {s1, s2}
    for outsider in ("teacher2", "teacher.b", "admin.b", "parent.b"):
        with as_user(conn, ids[outsider]):
            assert visible(conn, "attendance_record_changes") == set(), outsider
            assert visible(conn, "attendance_alert_states") == set(), outsider
            assert visible(conn, "attendance_alert_events") == set(), outsider
    with as_user(conn, ids["parent1"]):
        assert visible(conn, "attendance_alert_events", "student_id") == {s1}
        assert visible(conn, "attendance_record_changes") == set()
    with as_user(conn, ids["student1"]):
        assert visible(conn, "attendance_alert_states", "student_id") == {s1}
    with as_user(conn, ids["admin.a"]):
        assert visible(conn, "attendance_alert_events", "student_id") == {s1, s2}


def test_marks_hidden_from_learners_until_published(conn: psycopg.Connection, ids: Any) -> None:
    exam = conn.execute(
        "insert into public.examinations (institution_id, semester_id, name,"
        " examination_type_id, grading_scheme_id)"
        " select %s, %s, 'UT1', t.id, g.id from public.examination_types t"
        " join public.grading_schemes g on g.institution_id = t.institution_id and g.is_default"
        " where t.institution_id = %s and t.code = 'unit_test' returning id",
        (ids["inst_a"], ids["a.sem3"], ids["inst_a"]),
    ).fetchone()[0]
    paper = conn.execute(
        "insert into public.examination_subjects "
        "(institution_id, examination_id, subject_id, max_marks, passing_marks,"
        " internal_max_marks, internal_passing_marks) "
        "values (%s, %s, %s, 30, 12, 30, 12) returning id",
        (ids["inst_a"], exam, ids["a.dsu"]),
    ).fetchone()[0]
    conn.execute(
        "insert into public.marks "
        "(institution_id, examination_subject_id, student_id, internal_marks) "
        "values (%s, %s, %s, 25)",
        (ids["inst_a"], paper, ids["student1.student"]),
    )
    conn.commit()
    # A draft examination is visible to administrators only.
    with as_user(conn, ids["student1"]):
        assert visible(conn, "marks") == set()
        assert visible(conn, "examinations") == set()
        assert visible(conn, "examination_subjects") == set()
    with as_user(conn, ids["admin.a"]):
        assert visible(conn, "examinations") == {str(exam)}
    conn.execute("update public.examinations set status = 'scheduled' where id = %s", (exam,))
    conn.commit()
    with as_user(conn, ids["student1"]):  # the timetable, not the marks
        assert visible(conn, "examinations") == {str(exam)}
        assert visible(conn, "examination_subjects") == {str(paper)}
        assert visible(conn, "marks") == set()
    with as_user(conn, ids["teacher1"]):  # teaches DSU in CO3-A
        assert len(visible(conn, "marks")) == 1
    with as_user(conn, ids["teacher2"]):  # does not
        assert visible(conn, "marks") == set()
    conn.execute(
        "update public.examinations set status = 'published', result_published_at = now(),"
        " result_version = 1 where id = %s",
        (exam,),
    )
    conn.commit()
    for learner in ("student1", "parent1", "parent2"):
        with as_user(conn, ids[learner]):
            assert len(visible(conn, "marks")) == 1, learner
            assert visible(conn, "mark_changes") == set()
            assert visible(conn, "result_publications") == set()
    with as_user(conn, ids["student3"]):
        assert visible(conn, "marks") == set()
    with as_user(conn, ids["parent.b"]):
        assert visible(conn, "marks") == set()
        # Their own college's types only (every college has the default set).
        assert visible(conn, "examination_types", "institution_id") == {ids["inst_b"]}


def test_forms_and_documents_follow_scope(conn: psycopg.Connection, ids: Any) -> None:
    """A teacher's form: the creator, administrators and the assigned student's family see
    it once published; files and their access log stay as narrow (ADR-030, ADR-031)."""
    form = conn.execute(
        "insert into public.forms (institution_id, title, status, created_by, fields) "
        "values (%s, 'RLS consent form', 'draft', %s, '[]') returning id",
        (ids["inst_a"], ids["teacher1"]),
    ).fetchone()[0]
    assignment = conn.execute(
        "insert into public.student_form_assignments (institution_id, form_id, student_id) "
        "values (%s, %s, %s) returning id",
        (ids["inst_a"], form, ids["student1.student"]),
    ).fetchone()[0]
    conn.execute(
        "insert into public.form_targets (institution_id, form_id, target_type, target_id) "
        "values (%s, %s, 'student', %s)",
        (ids["inst_a"], form, ids["student1.student"]),
    )
    submission = conn.execute(
        "insert into public.form_submissions (institution_id, assignment_id, version,"
        " submitted_by, submitted_by_role) values (%s, %s, 1, %s, 'STUDENT') returning id",
        (ids["inst_a"], assignment, ids["student1"]),
    ).fetchone()[0]
    conn.execute(
        "insert into public.form_submission_events (institution_id, assignment_id,"
        " submission_id, action, actor_id) values (%s, %s, %s, 'submitted', %s)",
        (ids["inst_a"], assignment, submission, ids["student1"]),
    )
    insert_doc = (
        "insert into public.documents (institution_id, student_id, assignment_id,"
        " submission_id, document_key, category, title, storage_bucket, storage_path,"
        " original_name, mime_type, size_bytes, checksum_sha256, uploaded_by, uploaded_by_role,"
        " deleted_at) values (%s, %s, %s, %s, %s, %s, 'Consent letter', 'educonnect-private',"
        " %s, 'c.pdf', 'application/pdf', 10, %s, %s, 'STUDENT', %s) returning id"
    )
    sha = "b" * 64
    upload = conn.execute(
        insert_doc,
        (ids["inst_a"], ids["student1.student"], assignment, submission, "consent",
         "form_upload", "rls/forms/consent-1", sha, ids["student1"], None),
    ).fetchone()[0]  # fmt: skip
    removed = conn.execute(
        insert_doc,
        (ids["inst_a"], ids["student1.student"], None, None, None, "identity",
         "rls/students/id-1", sha, ids["student1"], "now"),
    ).fetchone()[0]  # fmt: skip
    conn.execute(
        "insert into public.document_access_logs (institution_id, document_id, profile_id,"
        " action, outcome) values (%s, %s, %s, 'download', 'allowed')",
        (ids["inst_a"], upload, ids["student1"]),
    )
    conn.execute(
        "insert into public.reminder_runs (institution_id, trigger_kind) values (%s, 'manual')",
        (ids["inst_a"],),
    )
    conn.commit()
    form, upload, removed = str(form), str(upload), str(removed)

    # A draft is the creator's and the administrators'.
    with as_user(conn, ids["student1"]):
        assert form not in visible(conn, "forms")
    for viewer in ("teacher1", "admin.a"):
        with as_user(conn, ids[viewer]):
            assert form in visible(conn, "forms"), viewer
            assert len(visible(conn, "form_targets", "form_id") & {form}) == 1, viewer
    conn.execute(
        "update public.forms set status = 'published', published_at = now() where id = %s", (form,)
    )
    conn.commit()

    for family in ("student1", "parent1", "parent2"):
        with as_user(conn, ids[family]):
            assert form in visible(conn, "forms"), family
            assert str(assignment) in visible(conn, "student_form_assignments"), family
            assert str(submission) in visible(conn, "form_submissions"), family
            assert visible(conn, "form_submission_events", "submission_id") >= {str(submission)}
            docs = visible(conn, "documents")
            assert upload in docs, family
            assert removed not in docs, family  # deleted files: administrators only
            assert visible(conn, "form_targets") == set(), family
            assert visible(conn, "document_access_logs") == set(), family
            assert visible(conn, "reminder_runs") == set(), family
    with as_user(conn, ids["teacher1"]):  # the form's creator
        assert upload in visible(conn, "documents")
        assert removed not in visible(conn, "documents")
        assert visible(conn, "document_access_logs") == set()
    for outsider in ("student3", "teacher2", "parent.b"):
        with as_user(conn, ids[outsider]):
            assert form not in visible(conn, "forms"), outsider
            assert str(submission) not in visible(conn, "form_submissions"), outsider
            assert not {upload, removed} & visible(conn, "documents"), outsider
    with as_user(conn, ids["admin.a"]):
        assert {upload, removed} <= visible(conn, "documents")
        assert upload in visible(conn, "document_access_logs", "document_id")
        assert len(visible(conn, "reminder_runs")) >= 1


def test_announcements_follow_publication_and_expiry(conn: psycopg.Connection, ids: Any) -> None:
    def insert(title: str, status: str, published: str | None, expires: str | None) -> str:
        return str(
            conn.execute(
                "insert into public.announcements (institution_id, title, body, status,"
                " published_at, expires_at, created_by) values (%s, %s, 'Body text', %s,"
                " %s::timestamptz, %s::timestamptz, %s) returning id",
                (ids["inst_a"], title, status, published, expires, ids["teacher1"]),
            ).fetchone()[0]
        )

    draft = insert("RLS draft", "draft", None, None)
    live = insert("RLS live", "published", "now", None)
    expired = insert("RLS expired", "published", "2020-01-01", "2020-02-01")
    attachment = conn.execute(
        "insert into public.announcement_attachments (institution_id, announcement_id,"
        " storage_bucket, storage_path, original_name, mime_type, size_bytes, checksum_sha256,"
        " uploaded_by) values (%s, %s, 'educonnect-private', 'rls/announcements/a1', 'a.pdf',"
        " 'application/pdf', 10, %s, %s) returning id",
        (ids["inst_a"], live, "c" * 64, ids["teacher1"]),
    ).fetchone()[0]
    conn.execute(
        "insert into public.announcement_reads (institution_id, announcement_id, profile_id)"
        " values (%s, %s, %s), (%s, %s, %s)",
        (ids["inst_a"], live, ids["student1"], ids["inst_a"], live, ids["student3"]),
    )
    conn.commit()

    with as_user(conn, ids["student1"]):
        seen = visible(conn, "announcements")
        assert live in seen
        assert not {draft, expired} & seen  # unpublished and expired never reach readers
        assert str(attachment) in visible(conn, "announcement_attachments")
        assert visible(conn, "announcement_reads", "profile_id") == {ids["student1"]}
    with as_user(conn, ids["teacher1"]):  # the author keeps every state
        assert {draft, live, expired} <= visible(conn, "announcements")
    with as_user(conn, ids["teacher2"]):
        assert draft not in visible(conn, "announcements")
    with as_user(conn, ids["admin.a"]):
        assert (
            len(
                visible(conn, "announcement_reads", "profile_id")
                & {ids["student1"], ids["student3"]}
            )
            == 2
        )
    with as_user(conn, ids["parent.b"]):  # another college
        assert not {draft, live, expired} & visible(conn, "announcements")
        assert visible(conn, "announcement_attachments") == set()


def test_college_admin_limited_to_institution(conn: psycopg.Connection, ids: Any) -> None:
    conn.execute(
        "insert into public.audit_logs (institution_id, action) "
        "values (%s, 'a.event'), (%s, 'b.event')",
        (ids["inst_a"], ids["inst_b"]),
    )
    conn.commit()
    with as_user(conn, ids["admin.a"]):
        assert visible(conn, "institutions") == {ids["inst_a"]}
        assert len(visible(conn, "students")) == 3
        assert ids["student.b.student"] not in visible(conn, "students")
        assert visible(conn, "audit_logs", "action") == {"a.event"}
        assert ids["superadmin"] not in visible(conn, "profiles")


def test_super_admin_sees_all(conn: psycopg.Connection, ids: Any) -> None:
    with as_user(conn, ids["superadmin"]):
        assert len(visible(conn, "institutions")) == 2
        assert len(visible(conn, "students")) == 4
        assert len(visible(conn, "profiles")) == 13


@pytest.mark.parametrize("session", ["none", "revoked"])
def test_tokens_without_a_live_api_session_see_nothing(
    conn: psycopg.Connection, ids: Any, session: str
) -> None:
    with as_user(conn, ids["superadmin"], session=session):
        assert visible(conn, "institutions") == set()
        assert visible(conn, "students") == set()


def test_disabled_profile_sees_nothing(conn: psycopg.Connection, ids: Any) -> None:
    conn.execute(
        "update public.profiles set status = 'disabled', disabled_at = now() where id = %s",
        (ids["admin.a"],),
    )
    conn.commit()
    with as_user(conn, ids["admin.a"]):
        assert visible(conn, "students") == set()


def test_session_of_another_user_is_not_accepted(conn: psycopg.Connection, ids: Any) -> None:
    other_session = str(uuid.uuid4())
    conn.execute(
        "insert into public.user_sessions (id, profile_id, app) values (%s, %s, 'staff')",
        (other_session, ids["superadmin"]),
    )
    conn.commit()
    with conn.transaction(force_rollback=True):
        conn.execute("set local role authenticated")
        claims = {"sub": ids["student1"], "session_id": other_session, "role": "authenticated"}
        conn.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps(claims),))
        assert visible(conn, "students") == set()


@pytest.mark.parametrize(
    "statement",
    [
        "insert into public.audit_logs (action) values ('forged.entry')",
        "update public.profiles set role = 'SUPER_ADMIN'",
        "update public.students set full_name = 'Hacked'",
        "delete from public.student_parents",
        "insert into public.user_sessions (id, profile_id, app) "
        "values (gen_random_uuid(), auth.uid(), 'staff')",
        "update public.student_fees set amount_paid = amount_due",
        "update public.fee_receipt_counters set last_number = 0",
        "delete from public.fee_adjustments",
        "update public.documents set verification_status = 'verified'",
        "delete from public.document_access_logs",
        "insert into public.announcement_reads (institution_id, announcement_id, profile_id) "
        "select institution_id, id, auth.uid() from public.announcements",
        "update public.student_form_assignments set status = 'approved'",
    ],
)
def test_clients_can_never_write(conn: psycopg.Connection, ids: Any, statement: str) -> None:
    with pytest.raises(errors.InsufficientPrivilege), as_user(conn, ids["superadmin"]):
        conn.execute(statement)  # type: ignore[arg-type]


def test_schema_migrations_hidden_from_clients(conn: psycopg.Connection, ids: Any) -> None:
    with as_user(conn, ids["superadmin"]):
        assert conn.execute("select count(*) from public.schema_migrations").fetchone() == (0,)


def test_user_sees_only_own_sessions(conn: psycopg.Connection, ids: Any) -> None:
    conn.execute(
        "insert into public.user_sessions (id, profile_id, app) "
        "values (gen_random_uuid(), %s, 'staff')",
        (ids["teacher2"],),
    )
    conn.commit()
    with as_user(conn, ids["teacher1"]):
        owners = visible(conn, "user_sessions", "profile_id")
        assert owners == {ids["teacher1"]}


def test_query_history_hides_staff_notes_from_the_sender(
    conn: psycopg.Connection, ids: Any
) -> None:
    """Phase 11: the history table added in 0020 follows the same rule as the API."""
    query = conn.execute(
        "insert into public.feedback_queries (institution_id, submitted_by, category, "
        "subject, message) values (%s, %s, 'fee', 'Receipt', 'Where is it?') returning id",
        (ids["inst_a"], ids["parent1"]),
    ).fetchone()[0]
    for kind, body, assigned in (
        ("submitted", "Where is it?", None),
        ("assigned", None, ids["teacher1"]),
        ("note", "Check the ledger.", None),
        ("reply", "Sent today.", None),
    ):
        conn.execute(
            "insert into public.feedback_query_events (institution_id, query_id, kind, body, "
            "assigned_to) values (%s, %s, %s, %s, %s)",
            (ids["inst_a"], query, kind, body, assigned),
        )
    conn.commit()
    with as_user(conn, ids["parent1"]):
        assert visible(conn, "feedback_query_events", "kind") == {"submitted", "reply"}
    with as_user(conn, ids["parent2"]):
        assert visible(conn, "feedback_query_events") == set()
    with as_user(conn, ids["admin.a"]):
        assert len(visible(conn, "feedback_query_events")) == 4
    with as_user(conn, ids["admin.b"]):
        assert visible(conn, "feedback_query_events") == set()
    with as_user(conn, ids["parent1"]), pytest.raises(errors.InsufficientPrivilege):
        conn.execute("update public.feedback_query_events set body = 'x'")
