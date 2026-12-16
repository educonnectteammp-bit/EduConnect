"""Results: preview, publication, revision and the family view (Phase 6, ADR-029).

* Preview: administrators see every student's computed result before publishing.
* Publish (marks.publish, college administrators only): needs every mark sheet of
  every paper submitted with complete marks. It stores each student's result in
  academic_reports (a snapshot of the subject-wise marks), writes publication
  version 1 to result_publications, marks the examination published and queues one
  personalised notification per student with an account and per linked guardian
  who receives notifications. Nothing is ever sent for a draft or unpublished result:
  this is the only place result notifications are created.
* Revise: a correction after publication (marks_service, with a reason) recomputes
  the affected students, writes the next version (action "revised", reason, the
  students affected) and notifies those students and guardians of the revised result.
* Families (students: own record; parents: linked children) only ever see published
  snapshots. An unpublished result answers 404 exactly like one that does not exist.

Publication history is append-only (database trigger) and every action is audited.
"""

from __future__ import annotations

import uuid
from collections import Counter
from typing import Any

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from models.auth import CurrentUser
from services import exam_calc as calc
from services import exam_service as exams
from services import scope
from services.admin_common import db, institution_scope, serialise
from utils.errors import ConflictError, NotFoundError, ValidationError
from utils.validation import Errors

# ------------------------------------------------------------------ computing


def compute(conn: psycopg.Connection, exam: dict[str, Any]) -> dict[str, Any]:
    """Every enrolled student's result for the examination, from the current marks."""
    paper_rows = exams.load_papers(conn, exam["id"])
    papers = [calc.Paper.of(p) for p in paper_rows]
    band_rows = exams.load_bands(conn, exam["grading_scheme_id"])
    bands = [calc.Band.of(b) for b in band_rows]
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.id::text as student_id, s.full_name, s.enrollment_no,
                   s.profile_id::text as profile_id, se.roll_no, d.id::text as division_id,
                   d.code as division_code
            from public.student_enrollments se
            join public.students s on s.id = se.student_id and s.deleted_at is null
            join public.divisions d on d.id = se.division_id
            where se.semester_id = %s and se.status <> 'withdrawn'
            order by d.code, se.roll_no, s.full_name
            """,
            (exam["semester_id"],),
        )
        students = cur.fetchall()
        cur.execute(
            """
            select m.student_id::text as student_id, m.examination_subject_id::text as paper_id,
                   m.internal_marks, m.external_marks, m.internal_absent, m.external_absent
            from public.marks m
            join public.examination_subjects es on es.id = m.examination_subject_id
            where es.examination_id = %s
            """,
            (exam["id"],),
        )
        marks: dict[str, dict[str, calc.Mark]] = {}
        for row in cur.fetchall():
            marks.setdefault(row["student_id"], {})[row["paper_id"]] = calc.Mark.of(row)
    for student in students:
        student["result"] = calc.student_result(papers, marks.get(student["student_id"], {}), bands)
    return {"papers": paper_rows, "bands": band_rows, "students": students}


def _stats(students: list[dict[str, Any]]) -> dict[str, Any]:
    total = len(students)
    passed = sum(1 for s in students if s["result"].passed)
    grades = Counter(s["result"].grade for s in students)
    return {
        "students": total,
        "passed": passed,
        "failed": total - passed,
        "pass_percentage": float(calc.percentage(calc.dec(passed), calc.dec(total)))
        if total
        else None,
        "by_grade": dict(grades),
    }


def _row(student: dict[str, Any]) -> dict[str, Any]:
    result: calc.StudentResult = student["result"]
    return {
        **{k: v for k, v in student.items() if k not in ("result", "profile_id")},
        **result.summary(),
        "complete": result.complete,
    }


def preview(user: CurrentUser, exam_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        exam = exams.load_exam(conn, institution, exam_id)
        data = compute(conn, exam)
        progress = exams.paper_progress(conn, exam)
        return serialise(
            {
                "exam": exam,
                "papers": data["papers"],
                "bands": data["bands"],
                "readiness": exams.readiness(progress, data["papers"]),
                "statistics": _stats(data["students"]),
                "students": [_row(s) for s in data["students"]],
            }
        )


# ------------------------------------------------------------------ publishing


def _snapshot(exam: dict[str, Any], student: dict[str, Any]) -> dict[str, Any]:
    return serialise(
        {
            "examination": {
                k: exam[k]
                for k in (
                    "name",
                    "exam_type",
                    "exam_type_name",
                    "course_code",
                    "semester_number",
                    "academic_year",
                    "starts_on",
                    "ends_on",
                    "grading_scheme_name",
                )
            },
            "division_code": student["division_code"],
            "roll_no": student["roll_no"],
            **student["result"].summary(),
        }
    )


def _store_reports(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    exam: dict[str, Any],
    publication_id: str,
    students: list[dict[str, Any]],
) -> None:
    # One pipelined batch (executemany), not a round trip per student: the database
    # can be ~70 ms away from the API, and publishing used to take 12 s (F-1).
    if not students:
        return
    with conn.cursor() as cur:
        cur.executemany(
            """
            insert into public.academic_reports
                (institution_id, student_id, semester_id, examination_id, report_type, summary,
                 percentage, grade, result, total_obtained, total_max, publication_id,
                 generated_by, generated_at, published_at)
            values (%s, %s, %s, %s, 'exam', %s, %s, %s, %s, %s, %s, %s, %s, now(), now())
            on conflict (student_id, semester_id, report_type,
                         coalesce(examination_id, '00000000-0000-0000-0000-000000000000'::uuid))
            do update set summary = excluded.summary, percentage = excluded.percentage,
                          grade = excluded.grade, result = excluded.result,
                          total_obtained = excluded.total_obtained,
                          total_max = excluded.total_max,
                          publication_id = excluded.publication_id,
                          generated_by = excluded.generated_by,
                          generated_at = excluded.generated_at,
                          published_at = excluded.published_at
            """,
            [
                (
                    institution,
                    student["student_id"],
                    exam["semester_id"],
                    exam["id"],
                    Jsonb(_snapshot(exam, student)),
                    student["result"].percentage,
                    student["result"].grade,
                    student["result"].result,
                    student["result"].total_obtained,
                    student["result"].total_max,
                    publication_id,
                    user.profile_id,
                )
                for student in students
            ],
        )


def _recipients(conn: psycopg.Connection, students: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """One entry per message: the student (if they have an account) and every linked
    guardian who receives notifications."""
    ids = [s["student_id"] for s in students]
    if not ids:
        return []
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select sp.student_id::text as student_id, pa.id::text as parent_id,
                   pa.full_name, pa.profile_id::text as profile_id
            from public.student_parents sp
            join public.parents pa on pa.id = sp.parent_id and pa.deleted_at is null
            where sp.student_id = any(%s::uuid[]) and sp.receives_notifications
            order by sp.is_primary desc, pa.full_name
            """,
            (ids,),
        )
        guardians: dict[str, list[dict[str, Any]]] = {}
        for row in cur.fetchall():
            guardians.setdefault(row["student_id"], []).append(row)
    out: list[dict[str, Any]] = []
    for student in students:
        if student.get("profile_id"):
            out.append(
                {
                    "student": student,
                    "kind": "student",
                    "key": "student",
                    "name": student["full_name"],
                    "profile_id": student["profile_id"],
                    "parent_id": None,
                }
            )
        for guardian in guardians.get(student["student_id"], []):
            out.append(
                {
                    "student": student,
                    "kind": "guardian",
                    "key": guardian["parent_id"],
                    "name": guardian["full_name"],
                    "profile_id": guardian["profile_id"],
                    "parent_id": guardian["parent_id"],
                }
            )
    return out


def _message(
    action: str, recipient: dict[str, Any], exam: dict[str, Any], college: str
) -> tuple[str, str]:
    student = recipient["student"]
    result: calc.StudentResult = student["result"]
    outcome = "Passed" if result.passed else "Not passed"
    figures = f"{outcome}, {calc.format_marks(result.percentage)}%"
    if result.grade:
        figures += f" ({result.grade})"
    whose = "your" if recipient["kind"] == "student" else f"{student['full_name']}'s"
    greeting = f"Dear {recipient['name']},"
    if action == "revised":
        return (
            f"Revised result: {exam['name']}",
            f"{greeting} {whose} result for {exam['name']} has been revised by the college "
            f"after a correction of marks. Revised result: {figures}. The subject-wise marks "
            f"are in the EduConnect portal. - {college}",
        )
    return (
        f"Results published: {exam['name']}",
        f"{greeting} {whose} result for {exam['name']} is published: {figures}. The "
        f"subject-wise marks are in the EduConnect portal. - {college}",
    )


def _notify(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    exam: dict[str, Any],
    publication_id: str,
    version: int,
    action: str,
    recipients: list[dict[str, Any]],
) -> int:
    college_row = conn.execute(
        "select name from public.institutions where id = %s", (institution,)
    ).fetchone()
    college = college_row[0] if college_row else "your college"
    if not recipients:
        return 0
    params = []
    for recipient in recipients:
        student = recipient["student"]
        result: calc.StudentResult = student["result"]
        title, body = _message(action, recipient, exam, college)
        key = f"exam_result:{exam['id']}:{version}:{student['student_id']}:{recipient['key']}"
        params.append(
            (
                institution,
                f"exam_result_{action}",
                title,
                body,
                Jsonb(
                    {
                        "publication_id": publication_id,
                        "examination_id": exam["id"],
                        "version": version,
                        "action": action,
                        "student_id": student["student_id"],
                        "student_name": student["full_name"],
                        "recipient": recipient["kind"],
                        "percentage": float(result.percentage),
                        "grade": result.grade,
                        "result": result.result,
                    }
                ),
                publication_id,
                key,
                user.profile_id,
            )
        )
    # Two pipelined batches instead of two round trips per recipient (F-1).
    with conn.cursor() as cur:
        cur.executemany(
            """
            insert into public.notifications
                (institution_id, template_code, category, priority, title, body, data,
                 source_type, source_id, dedupe_key, status, created_by)
            values (%s, %s, 'exam', 'normal', %s, %s, %s, 'result_publication', %s, %s,
                    'pending', %s)
            on conflict (dedupe_key) do nothing
            returning id
            """,
            params,
            returning=True,
        )
        ids: list[Any] = []
        while True:  # one result set per recipient, empty when the key already existed
            row = cur.fetchone()
            ids.append(row[0] if row else None)
            if not cur.nextset():
                break
        links = [
            (
                institution,
                notification_id,
                recipient["profile_id"],
                recipient["parent_id"],
                recipient["student"]["student_id"],
            )
            for recipient, notification_id in zip(recipients, ids, strict=True)
            if notification_id is not None
        ]
        if links:
            cur.executemany(
                """
                insert into public.notification_recipients
                    (institution_id, notification_id, profile_id, parent_id, student_id)
                values (%s, %s, %s, %s, %s)
                """,
                links,
            )
    return len(links)


def _publication(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    exam: dict[str, Any],
    data: dict[str, Any],
    *,
    version: int,
    action: str,
    reason: str | None,
    affected: list[dict[str, Any]],
) -> dict[str, Any]:
    publication_id = str(uuid.uuid4())
    recipients = _recipients(conn, affected)
    stats = _stats(data["students"])
    conn.execute(
        """
        insert into public.result_publications
            (id, institution_id, examination_id, version, action, reason, student_count,
             passed_count, failed_count, affected_students, grading_bands, notification_count,
             published_by)
        values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::uuid[], %s, %s, %s)
        """,
        (
            publication_id,
            institution,
            exam["id"],
            version,
            action,
            reason,
            stats["students"],
            stats["passed"],
            stats["failed"],
            [s["student_id"] for s in affected],
            exams.snapshot_bands(data["bands"]),
            len(recipients),
            user.profile_id,
        ),
    )
    _store_reports(conn, user, institution, exam, publication_id, affected)
    sent = _notify(conn, user, institution, exam, publication_id, version, action, recipients)
    exams._audit(
        conn,
        user,
        institution,
        f"exam.results_{action}",
        "result_publication",
        publication_id,
        {
            "examination_id": exam["id"],
            "version": version,
            "reason": reason,
            "students": stats["students"],
            "passed": stats["passed"],
            "failed": stats["failed"],
            "affected_students": len(affected),
            "notifications": sent,
        },
    )
    return {
        "id": publication_id,
        "version": version,
        "action": action,
        "affected": len(affected),
        "notifications": sent,
        **{k: stats[k] for k in ("students", "passed", "failed")},
    }


def publish(user: CurrentUser, exam_id: str, body: dict[str, Any]) -> dict[str, Any]:
    errors = Errors()
    for key in body:
        errors.add(key, "Unknown field.")
    errors.raise_if_any()
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        with conn.transaction():
            exam = exams.load_exam(conn, institution, exam_id, lock=True)
            if exam["status"] == "published":
                raise ConflictError(
                    "These results are already published.", code="already_published"
                )
            if exam["status"] != "scheduled":
                raise ConflictError(
                    "Only a scheduled examination's results can be published.",
                    code="exam_not_scheduled",
                )
            data = compute(conn, exam)
            ready = exams.readiness(exams.paper_progress(conn, exam), data["papers"])
            if not ready["ready"]:
                raise ValidationError(
                    "The results are not ready to publish.",
                    code="results_not_ready",
                    details={"issues": ready["issues"][:50]},
                )
            publication = _publication(
                conn,
                user,
                institution,
                exam,
                data,
                version=1,
                action="published",
                reason=None,
                affected=data["students"],
            )
            conn.execute(
                "update public.examinations set status = 'published', result_published_at = now(),"
                " result_version = 1 where id = %s",
                (exam_id,),
            )
        detail = exams.exam_detail(conn, institution, exam_id)
        detail["publication"] = publication
        return detail


def revise(
    conn: psycopg.Connection,
    user: CurrentUser,
    institution: str,
    exam_id: str,
    student_ids: list[str],
    reason: str,
) -> dict[str, Any]:
    """Called inside the correction's transaction after the marks are written."""
    exam = exams.load_exam(conn, institution, exam_id, lock=True)
    if exam["status"] != "published":  # pragma: no cover - checked by the caller
        raise ConflictError("These results are not published.", code="not_published")
    data = compute(conn, exam)
    wanted = set(student_ids)
    affected = [s for s in data["students"] if s["student_id"] in wanted]
    version = int(exam["result_version"]) + 1
    publication = _publication(
        conn,
        user,
        institution,
        exam,
        data,
        version=version,
        action="revised",
        reason=reason,
        affected=affected,
    )
    conn.execute(
        "update public.examinations set result_version = %s where id = %s", (version, exam_id)
    )
    return publication


def publications(user: CurrentUser, exam_id: str) -> list[dict[str, Any]]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        exams.load_exam(conn, institution, exam_id)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select rp.id::text as id, rp.version, rp.action, rp.reason, rp.student_count,
                       rp.passed_count, rp.failed_count, rp.notification_count, rp.published_at,
                       rp.grading_bands, p.full_name as published_by_name,
                       coalesce((select jsonb_agg(jsonb_build_object(
                                    'student_id', s.id, 'full_name', s.full_name,
                                    'enrollment_no', s.enrollment_no) order by s.full_name)
                                 from public.students s
                                 where s.id = any(rp.affected_students)), '[]') as affected
                from public.result_publications rp
                left join public.profiles p on p.id = rp.published_by
                where rp.examination_id = %s
                order by rp.version desc
                """,
                (exam_id,),
            )
            return serialise(cur.fetchall())


# ------------------------------------------------------------------ families


_PUBLISHED_REPORTS = """
select ar.examination_id::text as examination_id, ex.name as examination_name,
       t.name as exam_type_name, t.counts_in_progress, sem.number as semester_number,
       ay.label as academic_year, ex.starts_on, ex.ends_on, ar.percentage, ar.grade, ar.result,
       ar.total_obtained, ar.total_max, ar.published_at, ex.result_published_at,
       rp.version, rp.action, ar.summary
from public.academic_reports ar
join public.examinations ex on ex.id = ar.examination_id
join public.examination_types t on t.id = ex.examination_type_id
join public.semesters sem on sem.id = ex.semester_id
join public.academic_years ay on ay.id = sem.academic_year_id
join public.result_publications rp on rp.id = ar.publication_id
where ar.student_id = %(student)s and ar.report_type = 'exam'
  and ex.status = 'published' and ex.result_published_at is not null
  and ex.deleted_at is null
"""


def _student(conn: psycopg.Connection, user: CurrentUser, student_id: str) -> dict[str, Any]:
    scope.ensure_student_access(conn, user, student_id)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.id::text as id, s.full_name, s.enrollment_no, c.code as course_code
            from public.students s join public.courses c on c.id = s.course_id
            where s.id = %s
            """,
            (student_id,),
        )
        row = cur.fetchone()
    if row is None:  # pragma: no cover - access check found it
        raise NotFoundError("Student not found.")
    return row


def _published(conn: psycopg.Connection, student_id: str) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            _PUBLISHED_REPORTS + " order by ex.starts_on nulls last, ex.result_published_at",
            {"student": student_id},
        )
        return cur.fetchall()


def _upcoming(conn: psycopg.Connection, student_id: str) -> list[dict[str, Any]]:
    """Scheduled (not draft, not cancelled) examinations of the student's semesters,
    with the timetable. No marks."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select ex.id::text as id, ex.name, t.name as exam_type_name, ex.starts_on,
                   ex.ends_on, ex.description, sem.number as semester_number,
                   coalesce((select jsonb_agg(jsonb_build_object(
                                'subject_code', sub.code, 'subject_name', sub.name,
                                'exam_date', es.exam_date, 'start_time', es.start_time,
                                'end_time', es.end_time, 'venue', es.venue,
                                'max_marks', es.max_marks,
                                'internal_max_marks', es.internal_max_marks,
                                'external_max_marks', es.external_max_marks)
                                order by es.exam_date nulls last, es.start_time nulls last,
                                         sub.code)
                             from public.examination_subjects es
                             join public.subjects sub on sub.id = es.subject_id
                             where es.examination_id = ex.id), '[]') as papers
            from public.examinations ex
            join public.examination_types t on t.id = ex.examination_type_id
            join public.semesters sem on sem.id = ex.semester_id
            join public.student_enrollments se
              on se.semester_id = ex.semester_id and se.student_id = %s
             and se.status <> 'withdrawn'
            where ex.status = 'scheduled' and ex.deleted_at is null
            order by ex.starts_on nulls last, ex.name
            """,
            (student_id,),
        )
        return cur.fetchall()


def _brief(row: dict[str, Any]) -> dict[str, Any]:
    summary = row.get("summary") or {}
    return {
        **{k: v for k, v in row.items() if k not in ("summary", "action", "counts_in_progress")},
        "revised": row["action"] == "revised",
        "subjects_failed": summary.get("subjects_failed"),
    }


def overview(user: CurrentUser) -> list[dict[str, Any]]:
    predicate, params = scope.student_filter(user)
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            sql.SQL("select s.id::text as id from public.students s where ")
            + predicate
            + sql.SQL(" order by s.full_name"),
            params,
        )
        ids = [r["id"] for r in cur.fetchall()]
        out = []
        for student_id in ids:
            student = _student(conn, user, student_id)
            published = _published(conn, student_id)
            latest = _brief(published[-1]) if published else None
            out.append(
                {
                    "student_id": student_id,
                    "full_name": student["full_name"],
                    "enrollment_no": student["enrollment_no"],
                    "published_count": len(published),
                    "upcoming_count": len(_upcoming(conn, student_id)),
                    "latest": latest,
                }
            )
        return serialise(out)


def student_results(user: CurrentUser, student_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        student = _student(conn, user, student_id)
        published = _published(conn, student_id)
        return serialise(
            {
                "student": student,
                "results": [_brief(r) for r in reversed(published)],
                "upcoming": _upcoming(conn, student_id),
            }
        )


def exam_result(user: CurrentUser, student_id: str, exam_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        student = _student(conn, user, student_id)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                _PUBLISHED_REPORTS + " and ar.examination_id = %(exam)s",
                {"student": student_id, "exam": exam_id},
            )
            row = cur.fetchone()
        if row is None:
            # Unpublished, cancelled, draft or someone else's: indistinguishable.
            raise NotFoundError("Result not found.")
        from services.institution_service import load_settings

        printable = bool(load_settings(conn, user.institution_id)["results_print_enabled"])
        return serialise(
            {"student": student, **_brief(row), "detail": row["summary"], "printable": printable}
        )


def progress_data(conn: psycopg.Connection, student_id: str) -> dict[str, Any]:
    published = [r for r in _published(conn, student_id) if r["counts_in_progress"]]
    subjects: dict[str, dict[str, Any]] = {}
    for row in published:
        for subject in (row["summary"] or {}).get("subjects", []):
            entry = subjects.setdefault(
                subject["subject_code"],
                {
                    "subject_code": subject["subject_code"],
                    "subject_name": subject["subject_name"],
                    "points": [],
                },
            )
            entry["points"].append(
                {
                    "examination_id": row["examination_id"],
                    "examination_name": row["examination_name"],
                    "total": subject["total"],
                    "max_marks": subject["max_marks"],
                    "percentage": subject["percentage"],
                    "passed": subject["passed"],
                    "grade": subject["grade"],
                }
            )
    percentages = [calc.dec(r["percentage"]) for r in published if r["percentage"] is not None]
    average = (
        float(calc.round_half_up(sum(percentages, calc.dec(0)) / len(percentages)))
        if percentages
        else None
    )
    return {
        "examinations": [_brief(r) for r in published],
        "subjects": sorted(subjects.values(), key=lambda s: s["subject_code"]),
        "average_percentage": average,
        "passed_count": sum(1 for r in published if r["result"] == "pass"),
        "failed_count": sum(1 for r in published if r["result"] != "pass"),
    }


def progress(user: CurrentUser, student_id: str) -> dict[str, Any]:
    with db().connection() as conn:
        student = _student(conn, user, student_id)
        return serialise({"student": student, **progress_data(conn, student_id)})


def progress_table(user: CurrentUser, student_id: str) -> dict[str, Any]:
    """The progress report as an export table (published results only)."""
    with db().connection() as conn:
        student = _student(conn, user, student_id)
        data = progress_data(conn, student_id)
        college_row = conn.execute(
            "select i.name from public.students s join public.institutions i"
            " on i.id = s.institution_id where s.id = %s",
            (student_id,),
        ).fetchone()
    rows: list[list[Any]] = []
    for exam in data["examinations"]:
        rows.append(
            [
                exam["examination_name"],
                exam["exam_type_name"],
                f"Sem {exam['semester_number']} ({exam['academic_year']})",
                f"{calc.format_marks(exam['total_obtained'])} / "
                f"{calc.format_marks(exam['total_max'])}",
                f"{calc.format_marks(exam['percentage'])}%",
                exam["grade"] or "",
                "Pass" if exam["result"] == "pass" else "Fail",
                "Revised" if exam["revised"] else "",
            ]
        )
    subtitle = [
        f"{student['full_name']} ({student['enrollment_no']}), {student['course_code']}",
        f"{college_row[0] if college_row else ''}",
        "Published results only.",
    ]
    if data["average_percentage"] is not None:
        subtitle.append(f"Average: {calc.format_marks(data['average_percentage'])}%")
    return {
        "student": serialise(student),
        "table": {
            "title": "Student progress report",
            "subtitle": subtitle,
            "columns": [
                "Examination",
                "Type",
                "Semester",
                "Marks",
                "Percentage",
                "Grade",
                "Result",
                "Note",
            ],
            "rows": rows,
        },
    }
