"""Relational integrity enforced by the database itself (not only by the API)."""

from __future__ import annotations

from collections.abc import Iterator
from decimal import Decimal
from typing import Any

import psycopg
import pytest
from psycopg import errors

from tests.support.db import SeededDatabase

pytestmark = pytest.mark.database

EXPECTED_TABLES = {
    "institutions", "departments", "courses", "academic_years", "semesters", "divisions",
    "profiles", "admin_users", "teachers", "students", "parents", "student_parents",
    "teacher_assignments", "subjects", "student_enrollments", "attendance_sessions",
    "attendance_records", "fee_structures", "student_fees", "fee_payments", "examinations",
    "examination_subjects", "marks", "academic_reports", "forms", "student_form_assignments",
    "announcements", "announcement_targets", "notification_templates",
    "notification_trigger_settings", "notifications", "notification_recipients",
    "notification_attempts", "notification_deliveries", "webhook_events",
    "notification_preferences", "devices", "feedback_queries", "audit_logs",
    "attendance_record_changes", "attendance_alert_states", "attendance_alert_events",
    "fee_adjustments", "fee_receipt_counters", "fee_notification_events",
    "examination_types", "grading_schemes", "grading_bands", "mark_sheets", "mark_changes",
    "result_publications", "form_targets", "form_submissions", "form_submission_events",
    "documents", "announcement_attachments", "announcement_reads", "document_access_logs",
    "reminder_runs", "signup_requests", "student_link_codes", "parent_link_requests",
    "link_code_failures",
    "email_verification_codes",
    "email_code_sends",
}  # fmt: skip
SOFT_DELETED = {
    "institutions", "departments", "courses", "divisions", "subjects", "profiles", "admin_users",
    "teachers", "students", "parents", "fee_structures", "student_fees", "examinations", "forms",
    "announcements", "notification_templates", "feedback_queries",
    "grading_schemes",
}  # fmt: skip


@pytest.fixture
def conn(seeded_db: SeededDatabase) -> Iterator[psycopg.Connection]:
    with seeded_db.connect() as connection:
        yield connection


@pytest.fixture
def ids(seeded_db: SeededDatabase) -> Any:
    return seeded_db.ids


def rejects(
    conn: psycopg.Connection, error: type[Exception], query: str, params: Any = None
) -> None:
    """The statement must fail with `error`; the surrounding transaction stays usable."""
    with pytest.raises(error), conn.transaction():
        conn.execute(query, params)  # type: ignore[arg-type]


def scalar(conn: psycopg.Connection, query: str, params: Any = None) -> Any:
    row = conn.execute(query, params).fetchone()  # type: ignore[arg-type]
    return row[0] if row else None


# ------------------------------------------------------------------ structure


TIMESTAMP_COLUMNS = {"created_at", "occurred_at", "changed_at", "published_at", "started_at"}


def test_all_tables_exist_with_uuid_keys_timestamps_and_rls(conn: psycopg.Connection) -> None:
    rows = conn.execute(
        "select tablename, rowsecurity from pg_tables where schemaname = 'public'"
    ).fetchall()
    tables = dict(rows)
    assert set(tables) >= EXPECTED_TABLES, EXPECTED_TABLES - set(tables)
    assert all(tables.values()), [t for t, rls in tables.items() if not rls]

    columns = conn.execute(
        """
        select c.table_name, c.column_name, c.data_type
        from information_schema.columns c
        where c.table_schema = 'public'
        """
    ).fetchall()
    by_table: dict[str, dict[str, str]] = {}
    for table, column, data_type in columns:
        by_table.setdefault(table, {})[column] = data_type
    for table in EXPECTED_TABLES:
        assert by_table[table]["id"] == "uuid", table
        # Append-only event tables name the moment after the event.
        assert TIMESTAMP_COLUMNS & by_table[table].keys(), table
    for table in SOFT_DELETED:
        assert by_table[table].get("deleted_at") == "timestamp with time zone", table


def test_every_foreign_key_is_indexed_or_leads_a_unique_key(conn: psycopg.Connection) -> None:
    """Unindexed FK columns make joins and parent deletes slow."""
    missing = conn.execute(
        """
        select c.conrelid::regclass::text, a.attname
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        where c.contype = 'f' and c.connamespace = 'public'::regnamespace
          and not exists (
              select 1 from pg_index i
              where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]
          )
        order by 1, 2
        """
    ).fetchall()
    # Audit/author columns (created_by, entered_by, ...) are not join paths.
    allowed = {
        "created_by",
        "entered_by",
        "marked_by",
        "recorded_by",
        "reviewed_by",
        "uploaded_by",
        "generated_by",
        "responded_by",
        "rule_id",
        "institution_id",
        "assigned_by",
        "approved_by",
        "reversed_by",
        "verified_by",
    }
    assert [m for m in missing if m[1] not in allowed] == []


def test_updated_at_trigger(conn: psycopg.Connection, ids: Any) -> None:
    before = scalar(
        conn, "select updated_at from public.students where id = %s", (ids["student1.student"],)
    )
    conn.execute("select pg_sleep(0.01)")
    conn.commit()
    conn.execute(
        "update public.students set address = 'Changed' where id = %s", (ids["student1.student"],)
    )
    after = scalar(
        conn, "select updated_at from public.students where id = %s", (ids["student1.student"],)
    )
    assert after > before


# ----------------------------------------------------------------- duplicates


def test_enrollment_numbers_unique_per_institution(conn: psycopg.Connection, ids: Any) -> None:
    rejects(
        conn,
        errors.UniqueViolation,
        """insert into public.students (institution_id, course_id, enrollment_no, full_name)
           values (%s, %s, '2501001', 'Duplicate')""",
        (ids["inst_a"], ids["a.course"]),
    )
    # The same number is fine in another institution (seeded: both have 2501001).
    assert scalar(conn, "select count(*) from public.students where enrollment_no = '2501001'") == 2


def test_soft_deleted_student_keeps_enrollment_number_reserved(
    conn: psycopg.Connection, ids: Any
) -> None:
    conn.execute(
        "update public.students set deleted_at = now() where id = %s", (ids["student2.student"],)
    )
    rejects(
        conn,
        errors.UniqueViolation,
        """insert into public.students (institution_id, course_id, enrollment_no, full_name)
           values (%s, %s, '2501002', 'Reuse')""",
        (ids["inst_a"], ids["a.course"]),
    )


def test_soft_deleted_department_code_can_be_reused(conn: psycopg.Connection, ids: Any) -> None:
    insert = (
        "insert into public.departments (institution_id, name, code) values (%s, 'Civil', 'CE')"
    )
    conn.execute(insert, (ids["inst_a"],))
    rejects(conn, errors.UniqueViolation, insert, (ids["inst_a"],))
    conn.execute("update public.departments set deleted_at = now() where code = 'CE'")
    conn.execute(insert, (ids["inst_a"],))


def test_profile_email_unique_case_insensitive(conn: psycopg.Connection, ids: Any) -> None:
    rejects(
        conn,
        errors.UniqueViolation,
        """insert into public.profiles (id, institution_id, role, email, full_name)
           values (gen_random_uuid(), %s, 'TEACHER', 'TEACHER1@EduConnect.test', 'Copy')""",
        (ids["inst_a"],),
    )


def _attendance_session(conn: psycopg.Connection, ids: Any, period: int = 1) -> str:
    return str(
        scalar(
            conn,
            """insert into public.attendance_sessions
                   (institution_id, division_id, subject_id, teacher_id, session_date, period_no)
               values (%s, %s, %s, %s, '2026-07-01', %s) returning id""",
            (ids["inst_a"], ids["a.co3a"], ids["a.dsu"], ids["teacher1.teacher"], period),
        )
    )


def test_duplicate_attendance_is_impossible(conn: psycopg.Connection, ids: Any) -> None:
    session = _attendance_session(conn, ids)
    rejects(  # same class, subject, date and period
        conn,
        errors.UniqueViolation,
        """insert into public.attendance_sessions
               (institution_id, division_id, subject_id, session_date, period_no)
           values (%s, %s, %s, '2026-07-01', 1)""",
        (ids["inst_a"], ids["a.co3a"], ids["a.dsu"]),
    )
    record = """insert into public.attendance_records
                    (institution_id, session_id, student_id, status)
                values (%s, %s, %s, 'present')"""
    conn.execute(record, (ids["inst_a"], session, ids["student1.student"]))
    rejects(conn, errors.UniqueViolation, record, (ids["inst_a"], session, ids["student1.student"]))


def test_attendance_only_for_students_of_the_division(conn: psycopg.Connection, ids: Any) -> None:
    session = _attendance_session(conn, ids)
    rejects(  # student3 sits in CO3-B
        conn,
        errors.CheckViolation,
        """insert into public.attendance_records (institution_id, session_id, student_id, status)
           values (%s, %s, %s, 'present')""",
        (ids["inst_a"], session, ids["student3.student"]),
    )
    rejects(
        conn,
        errors.CheckViolation,
        """insert into public.attendance_records (institution_id, session_id, student_id, status)
           values (%s, %s, %s, 'sleeping')""",
        (ids["inst_a"], session, ids["student1.student"]),
    )


def test_attendance_subject_must_belong_to_the_class(conn: psycopg.Connection, ids: Any) -> None:
    rejects(  # AJP is a semester-5 subject; CO3-A is semester 3
        conn,
        errors.CheckViolation,
        """insert into public.attendance_sessions
               (institution_id, division_id, subject_id, session_date, period_no)
           values (%s, %s, %s, '2026-07-01', 2)""",
        (ids["inst_a"], ids["a.co3a"], ids["a.ajp"]),
    )


# ------------------------------------------------------- cross-institution links


def test_records_cannot_point_at_another_institution(conn: psycopg.Connection, ids: Any) -> None:
    rejects(
        conn,
        errors.ForeignKeyViolation,
        """insert into public.students (institution_id, course_id, enrollment_no, full_name)
           values (%s, %s, '9990001', 'Mixed')""",
        (ids["inst_a"], ids["b.course"]),
    )
    rejects(
        conn,
        errors.ForeignKeyViolation,
        """insert into public.student_parents (institution_id, student_id, parent_id, relationship)
           values (%s, %s, %s, 'guardian')""",
        (ids["inst_a"], ids["student1.student"], ids["parent.b.parent"]),
    )
    rejects(
        conn,
        errors.ForeignKeyViolation,
        """insert into public.teacher_assignments
               (institution_id, teacher_id, division_id, subject_id, assignment_type)
           values (%s, %s, %s, %s, 'subject')""",
        (ids["inst_a"], ids["teacher1.teacher"], ids["b.co3a"], ids["b.dsu"]),
    )


# ------------------------------------------------------------- guardianship


def test_guardianship_rules(conn: psycopg.Connection, ids: Any) -> None:
    sid = ids["student1.student"]
    # Multiple guardians per student and multiple students per guardian (seeded).
    assert (
        scalar(conn, "select count(*) from public.student_parents where student_id = %s", (sid,))
        == 2
    )
    assert (
        scalar(
            conn,
            "select count(*) from public.student_parents where parent_id = %s",
            (ids["parent1.parent"],),
        )
        == 2
    )
    rejects(  # same pair twice
        conn,
        errors.UniqueViolation,
        """insert into public.student_parents (institution_id, student_id, parent_id, relationship)
           values (%s, %s, %s, 'mother')""",
        (ids["inst_a"], sid, ids["parent2.parent"]),
    )
    rejects(  # a second primary guardian
        conn,
        errors.UniqueViolation,
        "update public.student_parents set is_primary = true "
        "where student_id = %s and parent_id = %s",
        (sid, ids["parent2.parent"]),
    )


# ------------------------------------------------------------- people & roles


def test_role_records_must_match_profile_role(conn: psycopg.Connection, ids: Any) -> None:
    rejects(  # a STUDENT login used as a teacher record
        conn,
        errors.CheckViolation,
        """insert into public.teachers (institution_id, profile_id, employee_no)
           values (%s, %s, 'EMP-999')""",
        (ids["inst_a"], ids["student1"]),
    )
    rejects(  # turning a linked teacher login into an admin
        conn,
        errors.CheckViolation,
        "update public.profiles set role = 'COLLEGE_ADMIN' where id = %s",
        (ids["teacher1"],),
    )
    rejects(  # moving a linked profile to another institution
        conn,
        errors.CheckViolation,
        "update public.profiles set institution_id = %s where id = %s",
        (ids["inst_b"], ids["student1"]),
    )


@pytest.mark.parametrize(
    ("role", "with_institution"),
    [("SUPER_ADMIN", True), ("COLLEGE_ADMIN", False), ("PARENT", False)],
)
def test_institution_required_except_for_super_admin(
    conn: psycopg.Connection, ids: Any, role: str, with_institution: bool
) -> None:
    rejects(
        conn,
        errors.CheckViolation,
        """insert into public.profiles (id, institution_id, role, email, full_name)
           values (gen_random_uuid(), %s, %s, 'x@educonnect.test', 'X')""",
        (ids["inst_a"] if with_institution else None, role),
    )


def test_enrollment_rules(conn: psycopg.Connection, ids: Any) -> None:
    rejects(  # a second active enrollment
        conn,
        errors.UniqueViolation,
        """insert into public.student_enrollments
               (institution_id, student_id, semester_id, division_id, roll_no)
           values (%s, %s, %s, %s, 30)""",
        (ids["inst_a"], ids["student1.student"], ids["a.sem5"], ids["a.co5a"]),
    )
    rejects(  # roll number already used in the class
        conn,
        errors.UniqueViolation,
        "update public.student_enrollments set roll_no = 1 where student_id = %s",
        (ids["student2.student"],),
    )
    rejects(  # division that belongs to a different semester
        conn,
        errors.ForeignKeyViolation,
        "update public.student_enrollments set division_id = %s where student_id = %s",
        (ids["a.co5a"], ids["student2.student"]),
    )


def test_teacher_assignment_rules(conn: psycopg.Connection, ids: Any) -> None:
    rejects(  # subject outside the division's course/semester
        conn,
        errors.CheckViolation,
        """insert into public.teacher_assignments
               (institution_id, teacher_id, division_id, subject_id, assignment_type)
           values (%s, %s, %s, %s, 'subject')""",
        (ids["inst_a"], ids["teacher3.teacher"], ids["a.co3a"], ids["a.ajp"]),
    )
    rejects(  # a second active class teacher
        conn,
        errors.UniqueViolation,
        """insert into public.teacher_assignments
               (institution_id, teacher_id, division_id, assignment_type)
           values (%s, %s, %s, 'class_teacher')""",
        (ids["inst_a"], ids["teacher3.teacher"], ids["a.co3a"]),
    )
    rejects(  # subject assignment without a subject
        conn,
        errors.CheckViolation,
        """insert into public.teacher_assignments
               (institution_id, teacher_id, division_id, assignment_type)
           values (%s, %s, %s, 'subject')""",
        (ids["inst_a"], ids["teacher3.teacher"], ids["a.co3a"]),
    )


# ------------------------------------------------------------------- marks


_NEW_EXAM = """insert into public.examinations
    (institution_id, semester_id, name, examination_type_id, grading_scheme_id)
select %s, %s, %s, t.id, g.id from public.examination_types t
join public.grading_schemes g on g.institution_id = t.institution_id and g.is_default
where t.institution_id = %s and t.code = %s returning id"""


def _paper(conn: psycopg.Connection, ids: Any) -> str:
    exam = scalar(
        conn, _NEW_EXAM, (ids["inst_a"], ids["a.sem3"], "Term End", ids["inst_a"], "term_end")
    )
    return str(
        scalar(
            conn,
            """insert into public.examination_subjects
                   (institution_id, examination_id, subject_id, max_marks, passing_marks,
                    internal_max_marks, internal_passing_marks, external_max_marks,
                    external_passing_marks)
               values (%s, %s, %s, 100, 40, 30, 12, 70, 28) returning id""",
            (ids["inst_a"], exam, ids["a.dsu"]),
        )
    )


def test_marks_rules(conn: psycopg.Connection, ids: Any) -> None:
    paper = _paper(conn, ids)
    insert = """insert into public.marks
                    (institution_id, examination_subject_id, student_id, internal_marks,
                     external_marks, internal_absent, external_absent)
                values (%s, %s, %s, %s, %s, %s, %s)"""
    inst, s1, s2 = ids["inst_a"], ids["student1.student"], ids["student2.student"]
    for values in (
        (31, 10, False, False),  # internal above its maximum
        (10, 71, False, False),  # external above its maximum
        (10, 10, True, False),  # absent with marks
        (-1, 10, False, False),
    ):
        rejects(conn, errors.CheckViolation, insert, (inst, paper, s1, *values))
    rejects(  # a student not enrolled in the exam's semester (here: another institution's)
        conn,
        errors.CheckViolation,
        insert,
        (inst, paper, ids["student.b.student"], 10, 10, False, False),
    )
    conn.execute(insert, (inst, paper, s1, 24.5, 50, False, False))
    conn.execute(insert, (inst, paper, s2, None, None, True, True))
    # The total and "absent from everything" are derived by the trigger.
    rows = conn.execute(
        "select marks_obtained, is_absent from public.marks where examination_subject_id = %s"
        " order by marks_obtained nulls last",
        (paper,),
    ).fetchall()
    assert rows == [(Decimal("74.50"), False), (None, True)]
    rejects(
        conn,
        errors.UniqueViolation,
        insert,
        (inst, paper, s1, 20, 20, False, False),
    )
    rejects(  # a part's maximum cannot drop below marks already entered
        conn,
        errors.CheckViolation,
        "update public.examination_subjects set internal_max_marks = 20, max_marks = 90"
        " where id = %s",
        (paper,),
    )
    rejects(  # the paper's maximum is the sum of its parts
        conn,
        errors.CheckViolation,
        "update public.examination_subjects set max_marks = 90 where id = %s",
        (paper,),
    )
    rejects(  # a part with marks cannot be removed
        conn,
        errors.CheckViolation,
        "update public.examination_subjects set internal_max_marks = null,"
        " internal_passing_marks = null, max_marks = 70, passing_marks = 28 where id = %s",
        (paper,),
    )


def test_exam_paper_subject_must_match_semester(conn: psycopg.Connection, ids: Any) -> None:
    exam = scalar(
        conn, _NEW_EXAM, (ids["inst_a"], ids["a.sem3"], "Midterm", ids["inst_a"], "midterm")
    )
    rejects(
        conn,
        errors.CheckViolation,
        """insert into public.examination_subjects
               (institution_id, examination_id, subject_id, max_marks, passing_marks,
                internal_max_marks, internal_passing_marks)
           values (%s, %s, %s, 30, 12, 30, 12)""",
        (ids["inst_a"], exam, ids["a.ajp"]),
    )


def test_publication_state_is_consistent(conn: psycopg.Connection, ids: Any) -> None:
    exam = scalar(conn, _NEW_EXAM, (ids["inst_a"], ids["a.sem3"], "UT", ids["inst_a"], "unit_test"))
    rejects(  # published needs a publication time and version
        conn,
        errors.CheckViolation,
        "update public.examinations set status = 'published' where id = %s",
        (exam,),
    )
    rejects(  # cancelled needs a cancellation time
        conn,
        errors.CheckViolation,
        "update public.examinations set status = 'cancelled' where id = %s",
        (exam,),
    )
    rejects(  # a revision needs a reason
        conn,
        errors.CheckViolation,
        """insert into public.result_publications
               (institution_id, examination_id, version, action, student_count, passed_count,
                failed_count, grading_bands)
           values (%s, %s, 2, 'revised', 0, 0, 0, '[]')""",
        (ids["inst_a"], exam),
    )


# --------------------------------------------------------------------- fees


def test_fee_payments_keep_balances_consistent(conn: psycopg.Connection, ids: Any) -> None:
    structure = scalar(
        conn,
        """insert into public.fee_structures
               (institution_id, academic_year_id, course_id, semester_number, name, amount)
           values (%s, %s, %s, 3, 'Tuition', 10000) returning id""",
        (ids["inst_a"], ids["a.year"], ids["a.course"]),
    )
    fee = scalar(
        conn,
        """insert into public.student_fees
               (institution_id, student_id, fee_structure_id, academic_year_id, name, category,
                amount_due)
           values (%s, %s, %s, %s, 'Tuition', 'tuition', 10000) returning id""",
        (ids["inst_a"], ids["student1.student"], structure, ids["a.year"]),
    )
    # A concession is an approved adjustment, never a typed-in number.
    conn.execute(
        """insert into public.fee_adjustments
               (institution_id, student_fee_id, kind, amount, reason, approved_by)
           values (%s, %s, 'concession', 1000, 'Merit concession', %s)""",
        (ids["inst_a"], fee, ids["admin.a"]),
    )
    state = "select amount_paid, balance, status from public.student_fees where id = %s"
    pay = """insert into public.fee_payments
                 (institution_id, student_fee_id, amount, method, receipt_no)
             values (%s, %s, %s, 'upi', %s) returning id"""
    first = scalar(conn, pay, (ids["inst_a"], fee, 4000, "R-0001"))
    assert conn.execute(state, (fee,)).fetchone() == (4000, 5000, "partial")

    rejects(conn, errors.CheckViolation, pay, (ids["inst_a"], fee, 5001, "R-0002"))  # overpayment
    rejects(conn, errors.UniqueViolation, pay, (ids["inst_a"], fee, 100, "R-0001"))  # receipt reuse
    scalar(conn, pay, (ids["inst_a"], fee, 5000, "R-0003"))
    assert conn.execute(state, (fee,)).fetchone() == (9000, 0, "paid")

    rejects(
        conn,
        errors.InsufficientPrivilege,
        "delete from public.fee_payments where id = %s",
        (first,),
    )
    rejects(
        conn,
        errors.InsufficientPrivilege,
        "update public.fee_payments set amount = 1 where id = %s",
        (first,),
    )
    # Adjustments are append-only too.
    rejects(conn, errors.InsufficientPrivilege, "delete from public.fee_adjustments")
    conn.execute(
        """update public.fee_payments
           set status = 'reversed', reversed_at = now(), reversal_reason = 'Recorded twice'
           where id = %s""",
        (first,),
    )
    assert conn.execute(state, (fee,)).fetchone() == (5000, 4000, "partial")
    # A manual payment can never carry gateway identifiers.
    rejects(
        conn,
        errors.CheckViolation,
        """insert into public.fee_payments
               (institution_id, student_fee_id, amount, method, receipt_no, gateway,
                gateway_payment_id)
           values (%s, %s, 1, 'upi', 'R-0009', 'razorpay', 'pay_123')""",
        (ids["inst_a"], fee),
    )
    # Only cheques and DDs wait for clearance.
    rejects(
        conn,
        errors.CheckViolation,
        """insert into public.fee_payments
               (institution_id, student_fee_id, amount, method, receipt_no, verification_status)
           values (%s, %s, 1, 'cash', 'R-0010', 'pending_clearance')""",
        (ids["inst_a"], fee),
    )


# ----------------------------------------------------- audit and notifications


def test_audit_log_is_append_only(conn: psycopg.Connection) -> None:
    conn.execute("insert into public.audit_logs (action) values ('test.event')")
    rejects(conn, errors.InsufficientPrivilege, "update public.audit_logs set action = 'x.y'")
    rejects(conn, errors.InsufficientPrivilege, "delete from public.audit_logs")
    rejects(conn, errors.InsufficientPrivilege, "truncate public.audit_logs")


def test_notification_delivery_history(conn: psycopg.Connection, ids: Any) -> None:
    notification = scalar(
        conn,
        """insert into public.notifications (institution_id, category, title, body, dedupe_key)
           values (%s, 'attendance', 'Absent today', 'Your ward was absent.',
                   'absent:s1:2026-07-01')
           returning id""",
        (ids["inst_a"],),
    )
    rejects(
        conn,
        errors.UniqueViolation,
        """insert into public.notifications (institution_id, category, title, body, dedupe_key)
           values (%s, 'attendance', 'Again', 'Again', 'absent:s1:2026-07-01')""",
        (ids["inst_a"],),
    )
    recipient = scalar(
        conn,
        """insert into public.notification_recipients
               (institution_id, notification_id, parent_id, student_id)
           values (%s, %s, %s, %s) returning id""",
        (ids["inst_a"], notification, ids["parent1.parent"], ids["student1.student"]),
    )
    attempt = """insert into public.notification_attempts
                     (institution_id, recipient_id, channel, destination, attempt_no, status)
                 values (%s, %s, 'whatsapp', '+919800000001', %s, %s)"""
    conn.execute(attempt, (ids["inst_a"], recipient, 1, "failed"))
    conn.execute(attempt, (ids["inst_a"], recipient, 2, "delivered"))
    rejects(conn, errors.UniqueViolation, attempt, (ids["inst_a"], recipient, 2, "sent"))
    history = conn.execute(
        "select attempt_no, status from public.notification_attempts "
        "where recipient_id = %s order by 1",
        (recipient,),
    ).fetchall()
    assert history == [(1, "failed"), (2, "delivered")]


def test_notification_preference_needs_exactly_one_owner(
    conn: psycopg.Connection, ids: Any
) -> None:
    rejects(
        conn,
        errors.CheckViolation,
        """insert into public.notification_preferences
               (institution_id, profile_id, parent_id, channel)
           values (%s, %s, %s, 'email')""",
        (ids["inst_a"], ids["parent1"], ids["parent1.parent"]),
    )


def test_document_upload_constraints(conn: psycopg.Connection, ids: Any) -> None:
    form = scalar(
        conn,
        """insert into public.forms (institution_id, title, status, published_at)
           values (%s, 'Scholarship documents', 'published', now()) returning id""",
        (ids["inst_a"],),
    )
    assignment = scalar(
        conn,
        """insert into public.student_form_assignments (institution_id, form_id, student_id)
           values (%s, %s, %s) returning id""",
        (ids["inst_a"], form, ids["student1.student"]),
    )
    upload = """insert into public.documents
                    (institution_id, student_id, assignment_id, document_key, category, title,
                     storage_bucket, storage_path, original_name, mime_type, size_bytes,
                     checksum_sha256, version, verification_status, verification_remarks,
                     uploaded_by, uploaded_by_role)
                values (%s, %s, %s, 'income_certificate', 'form_upload', 'Income certificate',
                        'educonnect-private', %s, 'income.pdf', %s, %s, %s, %s, %s, %s, %s,
                        'student')"""
    sha = "a" * 64

    def row(path: str, mime: str, size: int, version: int, status: str, remarks: Any = None):
        return (
            ids["inst_a"], ids["student1.student"], assignment, f"inst/forms/{path}", mime, size,
            sha, version, status, remarks, ids["student1"],
        )  # fmt: skip

    rejects(
        conn,
        errors.CheckViolation,
        upload,
        row("p1", "application/x-msdownload", 100, 1, "pending"),
    )
    rejects(
        conn, errors.CheckViolation, upload, row("p1", "application/pdf", 20_000_000, 1, "pending")
    )
    # A rejection needs remarks (and a reviewer).
    rejects(
        conn,
        errors.CheckViolation,
        upload,
        row("p1", "application/pdf", 1000, 1, "rejected"),
    )
    conn.execute(upload, row("p1", "application/pdf", 1000, 1, "superseded"))
    conn.execute(upload, row("p2", "application/pdf", 1000, 2, "pending"))
    rejects(
        conn,
        errors.UniqueViolation,
        upload,  # two current files for one required document
        row("p3", "application/pdf", 1000, 3, "pending"),
    )
    rejects(
        conn,
        errors.UniqueViolation,
        upload,  # the same storage object twice
        row("p2", "application/pdf", 1000, 4, "superseded"),
    )
    # A record document (no assignment) cannot claim to be a form upload.
    rejects(
        conn,
        errors.CheckViolation,
        """insert into public.documents
               (institution_id, student_id, category, title, storage_bucket, storage_path,
                original_name, mime_type, size_bytes, checksum_sha256, uploaded_by,
                uploaded_by_role)
           values (%s, %s, 'form_upload', 'Loose file', 'educonnect-private',
                   'inst/students/x1', 'x.pdf', 'application/pdf', 10, %s, %s, 'student')""",
        (ids["inst_a"], ids["student1.student"], sha, ids["student1"]),
    )


# --------------------------------------------------------------- transactions


def _record_attendance_with_one_bad_row(seeded_db: SeededDatabase) -> None:
    ids = seeded_db.ids
    with seeded_db.connect() as conn:
        session = _attendance_session(conn, ids, period=5)
        conn.execute(
            """insert into public.attendance_records
                   (institution_id, session_id, student_id, status)
               values (%s, %s, %s, 'present')""",
            (ids["inst_a"], session, ids["student1.student"]),
        )
        conn.execute(  # invalid: student3 is not in this class -> whole unit rolls back
            """insert into public.attendance_records
                   (institution_id, session_id, student_id, status)
               values (%s, %s, %s, 'absent')""",
            (ids["inst_a"], session, ids["student3.student"]),
        )
    with seeded_db.connect() as conn:
        assert (
            scalar(conn, "select count(*) from public.attendance_sessions where period_no = 5") == 0
        )
        assert scalar(conn, "select count(*) from public.attendance_records") == 0
