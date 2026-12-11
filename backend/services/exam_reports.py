"""Examination reports for staff (Phase 6): JSON, CSV or PDF via utils.exports.

* Subject-wise report: one paper, every student (optionally one division) with the
  internal, external and total marks, pass/fail and grade, plus the figures
  (appeared, absent, passed, failed, highest, lowest, average, pass percentage).
  Administrators: any paper. Teachers: divisions where they teach the subject or are
  the class teacher.
* Result sheet: one examination, every student's subject totals, percentage, grade
  and result. Administrators, or the class teacher for their division. Before
  publication it is marked provisional.
* Progress report: one student's published results across examinations (staff within
  their scope; families use result_service.progress_table).

Reports are computed from the same exam_calc rules as the publication.
"""

from __future__ import annotations

from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import exam_calc as calc
from services import exam_service as exams
from services import result_service
from services.admin_common import db, institution_scope, serialise
from services.marks_service import _is_class_teacher, _is_subject_teacher
from services.permissions import Role
from utils.errors import NotFoundError, ValidationError


def _is_admin(user: CurrentUser) -> bool:
    return user.role in (Role.SUPER_ADMIN, Role.COLLEGE_ADMIN)


def _college(conn: psycopg.Connection, institution: str) -> str:
    row = conn.execute(
        "select name from public.institutions where id = %s", (institution,)
    ).fetchone()
    return row[0] if row else ""


def _marks_text(subject: calc.SubjectResult, part: str) -> str:
    if subject.paper.part_max(part) is None:
        return "-"
    if subject.mark.absent(part):
        return "AB"
    value = subject.mark.value(part)
    return calc.format_marks(value) if value is not None else ""


def subject_report(user: CurrentUser, paper_id: str, division_id: str | None) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        paper_row = exams.load_paper(conn, institution, paper_id)
        exam = exams.load_exam(conn, institution, paper_row["examination_id"])
        if exam["status"] == "draft" and not _is_admin(user):
            raise NotFoundError("Paper not found.")
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                "select id::text as id, code from public.divisions"
                " where semester_id = %s and deleted_at is null order by code",
                (exam["semester_id"],),
            )
            divisions = cur.fetchall()
        if division_id is not None:
            divisions = [d for d in divisions if d["id"] == division_id]
            if not divisions:
                raise NotFoundError("Class not found.")
        if not _is_admin(user):
            divisions = [
                d
                for d in divisions
                if _is_subject_teacher(conn, user, d["id"], paper_row["subject_id"])
                or _is_class_teacher(conn, user, d["id"])
            ]
            if not divisions:
                raise NotFoundError("Paper not found.")
        allowed = {d["id"] for d in divisions}
        data = result_service.compute(conn, exam)
        paper = calc.Paper.of(paper_row)
        results: list[calc.SubjectResult] = []
        students: list[dict[str, Any]] = []
        for student in data["students"]:
            if student["division_id"] not in allowed:
                continue
            subject = next(s for s in student["result"].subjects if s.paper.id == paper.id)
            results.append(subject)
            students.append({"student": student, "subject": subject})
        stats = calc.statistics(results)
        college = _college(conn, institution)
    published = exam["status"] == "published"
    rows = []
    json_rows = []
    for item in students:
        student, subject = item["student"], item["subject"]
        rows.append(
            [
                student["division_code"],
                student["roll_no"],
                student["enrollment_no"],
                student["full_name"],
                _marks_text(subject, "internal"),
                _marks_text(subject, "external"),
                calc.format_marks(subject.total) if subject.complete else "",
                ("Pass" if subject.passed else "Fail") if subject.complete else "Not entered",
                subject.grade if subject.complete else "",
            ]
        )
        json_rows.append(
            {
                **{
                    k: student[k]
                    for k in (
                        "student_id",
                        "full_name",
                        "enrollment_no",
                        "roll_no",
                        "division_code",
                    )
                },
                **subject.as_dict(),
                "complete": subject.complete,
            }
        )
    parts = []
    if paper.internal_max is not None:
        parts.append(
            f"internal {calc.format_marks(paper.internal_max)} (pass "
            f"{calc.format_marks(paper.internal_passing)})"
        )
    if paper.external_max is not None:
        parts.append(
            f"external {calc.format_marks(paper.external_max)} (pass "
            f"{calc.format_marks(paper.external_passing)})"
        )
    subtitle = [
        college,
        f"{exam['name']} ({exam['exam_type_name']}), {exam['course_code']} semester "
        f"{exam['semester_number']}, {exam['academic_year']}",
        f"{paper.subject_code} {paper.subject_name}: maximum {calc.format_marks(paper.max_marks)}, "
        f"passing {calc.format_marks(paper.passing_marks)}; " + ", ".join(parts),
        f"Students {stats['students']}, appeared {stats['appeared']}, absent {stats['absent']}, "
        f"passed {stats['passed']}, failed {stats['failed']}"
        + (
            f", pass rate {calc.format_marks(stats['pass_percentage'])}%"
            if stats["pass_percentage"] is not None
            else ""
        ),
    ]
    if stats["average"] is not None:
        subtitle.append(
            f"Highest {calc.format_marks(stats['highest'])}, lowest "
            f"{calc.format_marks(stats['lowest'])}, average {calc.format_marks(stats['average'])}"
        )
    if not published:
        subtitle.append("Provisional: these results are not published.")
    return serialise(
        {
            "exam": {
                k: exam[k] for k in ("id", "name", "status", "course_code", "semester_number")
            },
            "paper": paper_row,
            "statistics": stats,
            "students": json_rows,
            "table": {
                "title": f"Subject-wise report: {paper.subject_code}",
                "subtitle": subtitle,
                "columns": [
                    "Division",
                    "Roll",
                    "Enrollment",
                    "Student",
                    "Internal",
                    "External",
                    "Total",
                    "Result",
                    "Grade",
                ],
                "rows": rows,
            },
        }
    )


def result_sheet(user: CurrentUser, exam_id: str, division_id: str | None) -> dict[str, Any]:
    with db().connection() as conn:
        institution = institution_scope(user, conn)
        exam = exams.load_exam(conn, institution, exam_id)
        if not _is_admin(user):
            if exam["status"] == "draft":
                raise NotFoundError("Examination not found.")
            if division_id is None:
                raise ValidationError(details={"division_id": ["Choose your class."]})
            if not _is_class_teacher(conn, user, division_id):
                raise NotFoundError("Class not found.")
        data = result_service.compute(conn, exam)
        college = _college(conn, institution)
    students = [
        s for s in data["students"] if division_id is None or s["division_id"] == division_id
    ]
    papers = [calc.Paper.of(p) for p in data["papers"]]
    rows = []
    json_rows = []
    for student in students:
        result: calc.StudentResult = student["result"]
        cells = []
        for subject in result.subjects:
            if not subject.complete:
                cells.append("")
            elif subject.absent:
                cells.append("AB")
            else:
                cells.append(calc.format_marks(subject.total) + ("" if subject.passed else " F"))
        rows.append(
            [
                student["division_code"],
                student["roll_no"],
                student["enrollment_no"],
                student["full_name"],
                *cells,
                f"{calc.format_marks(result.total_obtained)} / "
                f"{calc.format_marks(result.total_max)}",
                f"{calc.format_marks(result.percentage)}%",
                result.grade or "",
                ("Pass" if result.passed else "Fail") if result.complete else "Incomplete",
            ]
        )
        json_rows.append(
            {
                **{
                    k: student[k]
                    for k in (
                        "student_id",
                        "full_name",
                        "enrollment_no",
                        "roll_no",
                        "division_code",
                    )
                },
                **result.summary(),
                "complete": result.complete,
            }
        )
    passed = sum(1 for s in students if s["result"].passed)
    subtitle = [
        college,
        f"{exam['name']} ({exam['exam_type_name']}), {exam['course_code']} semester "
        f"{exam['semester_number']}, {exam['academic_year']}",
        f"Students {len(students)}, passed {passed}, failed {len(students) - passed}. "
        "F after marks: subject not passed; AB: absent.",
        "Published results."
        if exam["status"] == "published"
        else "Provisional: these results are not published.",
    ]
    return serialise(
        {
            "exam": {
                k: exam[k] for k in ("id", "name", "status", "course_code", "semester_number")
            },
            "papers": data["papers"],
            "students": json_rows,
            "table": {
                "title": f"Result sheet: {exam['name']}",
                "subtitle": subtitle,
                "columns": [
                    "Division",
                    "Roll",
                    "Enrollment",
                    "Student",
                    *[p.subject_code for p in papers],
                    "Total",
                    "Percentage",
                    "Grade",
                    "Result",
                ],
                "rows": rows,
            },
        }
    )


def progress(user: CurrentUser, student_id: str) -> dict[str, Any]:
    """Staff view of a student's published progress (scope enforced by result_service)."""
    report = result_service.progress_table(user, student_id)
    with db().connection() as conn:
        data = result_service.progress_data(conn, student_id)
    return {**serialise(data), **report}


_OPTIONS_SQL = """
select ex.id::text as examination_id, ex.name as examination_name, ex.status,
       c.code as course_code, sem.number as semester_number,
       es.id::text as examination_subject_id, sub.code as subject_code,
       sub.name as subject_name, d.id::text as division_id, d.code as division_code,
       %(admin)s or exists (
           select 1 from public.teacher_assignments ta
           join public.teachers t on t.id = ta.teacher_id
           where ta.division_id = d.id and ta.is_active
             and ta.assignment_type = 'class_teacher'
             and t.profile_id = %(profile)s and t.status = 'active'
             and t.deleted_at is null) as class_scope,
       %(admin)s or exists (
           select 1 from public.teacher_assignments ta
           join public.teachers t on t.id = ta.teacher_id
           where ta.division_id = d.id and ta.subject_id = es.subject_id and ta.is_active
             and ta.assignment_type = 'subject'
             and t.profile_id = %(profile)s and t.status = 'active'
             and t.deleted_at is null) as subject_scope
from public.examination_subjects es
join public.examinations ex on ex.id = es.examination_id
join public.semesters sem on sem.id = ex.semester_id
join public.courses c on c.id = sem.course_id
join public.subjects sub on sub.id = es.subject_id
join public.divisions d on d.semester_id = ex.semester_id and d.deleted_at is null
where ex.institution_id = %(i)s and ex.deleted_at is null
  and ex.status in ('scheduled', 'published')
order by (ex.status = 'published'), ex.starts_on desc nulls last, ex.name, sub.code, d.code
"""


def report_options(user: CurrentUser) -> dict[str, Any]:
    """The reports the caller may open: subject-wise papers (paper x division) and
    result sheets (examination x division). Administrators see every scheduled or
    published examination; a teacher sees papers of the subjects they teach plus
    every paper and the result sheet of the class they are class teacher of."""
    admin = _is_admin(user)
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        cur.execute(_OPTIONS_SQL, {"i": institution, "admin": admin, "profile": user.profile_id})
        rows = cur.fetchall()
    papers = [
        {k: r[k] for k in r if k not in ("class_scope", "subject_scope")}
        for r in rows
        if r["class_scope"] or r["subject_scope"]
    ]
    exams_by_id: dict[str, dict[str, Any]] = {}
    for r in rows:
        if not r["class_scope"]:
            continue
        exam = exams_by_id.setdefault(
            r["examination_id"],
            {
                "examination_id": r["examination_id"],
                "examination_name": r["examination_name"],
                "status": r["status"],
                "course_code": r["course_code"],
                "semester_number": r["semester_number"],
                "divisions": [],
            },
        )
        if all(d["id"] != r["division_id"] for d in exam["divisions"]):
            exam["divisions"].append({"id": r["division_id"], "code": r["division_code"]})
    return {"papers": papers, "examinations": list(exams_by_id.values()), "all_divisions": admin}
