"""Attendance reports: daily, monthly, subject-wise, one student's history, shortages.

Every report is built from attendance records through attendance_policy, so it shows
the same numbers as the dashboards and alerts. Each returns a dict with a printable
`table` (title, subtitle, columns, rows) that the routes export as CSV or PDF, next to
structured data for the screens.

Scope (scope.py) applies to every report. A teacher sees only their divisions; inside
a division, only the subjects they teach unless they are its class teacher. The
overall percentage is shown only to people who can see every subject of the class.
Students and parents may read their own / their children's history.
"""

from __future__ import annotations

import calendar
from datetime import date
from typing import Any

import psycopg
from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import attendance_policy as calc
from services import scope
from services.admin_common import db, institution_scope, serialise
from services.attendance_policy import AttendancePolicy, Counts, Summary
from services.attendance_service import _division, local_clock
from services.permissions import Role
from utils.errors import NotFoundError, ValidationError

STATUS_LETTER = {"present": "P", "absent": "A", "approved_leave": "L"}
LEAVE_POLICY_TEXT = {
    "exclude": "approved leave is not counted",
    "present": "approved leave counts as attended",
    "absent": "approved leave counts as absent",
}


def _pct(summary: Summary | None) -> str:
    if summary is None or summary.percentage is None:
        return ""
    return f"{summary.percentage:.2f}"


def _policy_line(policy: AttendancePolicy) -> str:
    return (
        f"Threshold {policy.threshold:g}%; {LEAVE_POLICY_TEXT[policy.leave_policy]}; "
        "cancelled lectures are not counted."
    )


def _allowed_subjects(
    conn: psycopg.Connection, user: CurrentUser, division_id: str
) -> set[str] | None:
    """Subjects of a division the caller may report on; None means all of them."""
    if user.role in (Role.SUPER_ADMIN, Role.COLLEGE_ADMIN):
        scope.ensure_division_access(conn, user, division_id)
        return None
    if user.role is not Role.TEACHER:
        raise NotFoundError("Class not found.")
    rows = conn.execute(
        """
        select ta.assignment_type, ta.subject_id::text
        from public.teacher_assignments ta
        join public.teachers t on t.id = ta.teacher_id
        where ta.division_id = %s and ta.is_active and t.profile_id = %s
          and t.status = 'active' and t.deleted_at is null
        """,
        (division_id, user.profile_id),
    ).fetchall()
    if not rows:
        raise NotFoundError("Class not found.")
    if any(r[0] == "class_teacher" for r in rows):
        return None
    return {r[1] for r in rows if r[1]}


def _subjects(
    conn: psycopg.Connection, semester_id: str, allowed: set[str] | None
) -> list[dict[str, Any]]:
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select sub.id::text as id, sub.code, sub.name
            from public.subjects sub
            join public.semesters sem
              on sem.course_id = sub.course_id and sem.number = sub.semester_number
            where sem.id = %s and sub.deleted_at is null
            order by sub.code
            """,
            (semester_id,),
        )
        rows = cur.fetchall()
    return [r for r in rows if allowed is None or r["id"] in allowed]


def _division_students(
    conn: psycopg.Connection, division_id: str, date_from: date | None, date_to: date | None
) -> list[dict[str, Any]]:
    """Students currently on the roll plus anyone marked in the period (left since)."""
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select s.id::text as student_id, s.full_name, s.enrollment_no,
                   min(e.roll_no) as roll_no
            from public.students s
            left join public.student_enrollments e
              on e.student_id = s.id and e.division_id = %(division)s
            where s.deleted_at is null and (
                (e.status = 'active' and s.status = 'active')
                or exists (
                    select 1 from public.attendance_records ar
                    join public.attendance_sessions ses on ses.id = ar.session_id
                    where ar.student_id = s.id and ses.division_id = %(division)s
                      and (%(from)s::date is null or ses.session_date >= %(from)s::date)
                      and (%(to)s::date is null or ses.session_date <= %(to)s::date)))
            group by s.id
            order by min(e.roll_no) nulls last, s.full_name
            """,
            {"division": division_id, "from": date_from, "to": date_to},
        )
        return cur.fetchall()


def _parse_date(value: str | None, name: str) -> date | None:
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValidationError(details={name: ["Enter a date as YYYY-MM-DD."]}) from None


def _check_range(date_from: date | None, date_to: date | None) -> None:
    if date_from and date_to and date_to < date_from:
        raise ValidationError(details={"to": ["The end date is before the start date."]})


def _division_label(division: dict[str, Any]) -> str:
    return (
        f"{division['course_code']} semester {division['semester_number']}, "
        f"division {division['name']} ({division['code']}), {division['academic_year']}"
    )


# ------------------------------------------------------------------ daily


def daily(
    user: CurrentUser,
    *,
    day: str,
    division_id: str | None = None,
    subject_id: str | None = None,
) -> dict[str, Any]:
    """One day. With a division: a register (students x lectures). Without: every
    lecture in the caller's scope that day with its counts."""
    on = _parse_date(day, "date")
    if on is None:
        raise ValidationError(details={"date": ["Choose a date."]})
    with db().connection() as conn:
        if division_id:
            return _daily_register(conn, user, on, division_id, subject_id)
        institution_id = (
            user.institution_id if user.role is Role.TEACHER else institution_scope(user, conn)
        )
        policy = calc.load_policy(conn, str(institution_id))
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select ses.id::text as id, ses.period_no, ses.status, ses.cancel_reason,
                       d.code as division_code, d.name as division_name,
                       sub.code as subject_code, sub.name as subject_name,
                       p.full_name as marked_by_name,
                       count(ar.id) filter (where ar.status = 'present') as present,
                       count(ar.id) filter (where ar.status = 'absent') as absent,
                       count(ar.id) filter (where ar.status = 'approved_leave') as approved_leave
                from public.attendance_sessions ses
                join public.divisions d on d.id = ses.division_id
                join public.subjects sub on sub.id = ses.subject_id
                left join public.profiles p on p.id = ses.created_by
                left join public.attendance_records ar on ar.session_id = ses.id
                where ses.institution_id = %(institution)s and ses.session_date = %(day)s
                  and (%(subject)s::uuid is null or ses.subject_id = %(subject)s::uuid)
                  and (%(teacher)s::uuid is null or exists (
                        select 1 from public.teacher_assignments ta
                        join public.teachers t on t.id = ta.teacher_id
                        where ta.division_id = ses.division_id and ta.is_active
                          and t.profile_id = %(teacher)s::uuid and t.status = 'active'
                          and (ta.assignment_type = 'class_teacher'
                               or ta.subject_id = ses.subject_id)))
                group by ses.id, d.id, sub.id, p.full_name
                order by d.code, ses.period_no, sub.code
                """,
                {
                    "institution": institution_id,
                    "day": on,
                    "subject": subject_id,
                    "teacher": user.profile_id if user.role is Role.TEACHER else None,
                },
            )
            sessions = cur.fetchall()
    rows = []
    for s in sessions:
        summary = calc.summarise(
            Counts(int(s["present"]), int(s["absent"]), int(s["approved_leave"])), policy
        )
        s["percentage"] = (
            float(summary.percentage)
            if summary.percentage is not None and s["status"] != "cancelled"
            else None
        )
        rows.append(
            [
                s["division_code"],
                s["period_no"],
                f"{s['subject_code']} {s['subject_name']}",
                "Cancelled" if s["status"] == "cancelled" else "Held",
                s["present"],
                s["absent"],
                s["approved_leave"],
                "" if s["percentage"] is None else f"{s['percentage']:.2f}",
                s["marked_by_name"] or "",
            ]
        )
    return {
        "kind": "daily",
        "date": on.isoformat(),
        "sessions": serialise(sessions),
        "table": {
            "title": f"Daily attendance - {on.strftime('%d %b %Y')}",
            "subtitle": [_policy_line(policy)],
            "columns": [
                "Class",
                "Period",
                "Subject",
                "Lecture",
                "Present",
                "Absent",
                "Leave",
                "%",
                "Marked by",
            ],
            "rows": rows,
        },
    }


def _daily_register(
    conn: psycopg.Connection,
    user: CurrentUser,
    on: date,
    division_id: str,
    subject_id: str | None,
) -> dict[str, Any]:
    division = _division(conn, division_id)
    allowed = _allowed_subjects(conn, user, division_id)
    if subject_id and allowed is not None and subject_id not in allowed:
        raise NotFoundError("Subject not found for this class.")
    policy = calc.load_policy(conn, division["institution_id"])
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select ses.id::text as id, ses.period_no, ses.status, sub.id::text as subject_id,
                   sub.code as subject_code
            from public.attendance_sessions ses
            join public.subjects sub on sub.id = ses.subject_id
            where ses.division_id = %s and ses.session_date = %s
              and (%s::uuid is null or ses.subject_id = %s::uuid)
            order by ses.period_no, sub.code
            """,
            (division_id, on, subject_id, subject_id),
        )
        sessions = [s for s in cur.fetchall() if allowed is None or s["subject_id"] in allowed]
        cur.execute(
            """
            select session_id::text as session_id, student_id::text as student_id, status
            from public.attendance_records where session_id = any(%s::uuid[])
            """,
            ([s["id"] for s in sessions],),
        )
        marks = {(r["session_id"], r["student_id"]): r["status"] for r in cur.fetchall()}
    students = _division_students(conn, division_id, on, on)
    counted_sessions = [s for s in sessions if s["status"] != "cancelled"]
    rows = []
    out_students = []
    for st in students:
        statuses = {s["id"]: marks.get((s["id"], st["student_id"])) for s in sessions}
        counts = Counts(
            sum(1 for s in counted_sessions if statuses[s["id"]] == "present"),
            sum(1 for s in counted_sessions if statuses[s["id"]] == "absent"),
            sum(1 for s in counted_sessions if statuses[s["id"]] == "approved_leave"),
        )
        if counts.marked == 0 and not any(statuses.values()) and st["roll_no"] is None:
            continue
        summary = calc.summarise(counts, policy)
        out_students.append({**st, "statuses": statuses, **summary.as_dict()})
        rows.append(
            [st["roll_no"] or "", st["full_name"]]
            + [
                "X"
                if s["status"] == "cancelled"
                else STATUS_LETTER.get(statuses[s["id"]] or "", "")
                for s in sessions
            ]
            + [summary.attended, summary.counted, _pct(summary)]
        )
    return {
        "kind": "daily",
        "date": on.isoformat(),
        "division": serialise(division),
        "sessions": serialise(sessions),
        "students": serialise(out_students),
        "table": {
            "title": f"Daily register - {division['code']} - {on.strftime('%d %b %Y')}",
            "subtitle": [
                _division_label(division),
                "P present, A absent, L approved leave, X lecture cancelled. "
                + _policy_line(policy),
            ],
            "columns": ["Roll", "Student"]
            + [f"P{s['period_no']} {s['subject_code']}" for s in sessions]
            + ["Attended", "Counted", "%"],
            "rows": rows,
        },
    }


# ------------------------------------------------------------------ monthly


def monthly(
    user: CurrentUser, *, division_id: str, month: str, subject_id: str | None = None
) -> dict[str, Any]:
    try:
        year, month_no = (int(part) for part in month.split("-"))
        first = date(year, month_no, 1)
    except (ValueError, TypeError):
        raise ValidationError(details={"month": ["Choose a month as YYYY-MM."]}) from None
    last = date(year, month_no, calendar.monthrange(year, month_no)[1])
    with db().connection() as conn:
        division = _division(conn, division_id)
        allowed = _allowed_subjects(conn, user, division_id)
        subjects = _subjects(conn, division["semester_id"], allowed)
        if subject_id:
            subjects = [s for s in subjects if s["id"] == subject_id]
            if not subjects:
                raise NotFoundError("Subject not found for this class.")
        policy = calc.load_policy(conn, division["institution_id"])
        subject_ids = [s["id"] for s in subjects]
        filters = {
            "institution_id": division["institution_id"],
            "division_id": division_id,
            "date_from": first,
            "date_to": last,
        }
        per_subject = calc.count_records(
            conn, group="student_subject", subject_ids=subject_ids, **filters
        )
        held = conn.execute(
            """
            select subject_id::text, count(*) filter (where status <> 'cancelled'),
                   count(*) filter (where status = 'cancelled')
            from public.attendance_sessions
            where division_id = %s and session_date between %s and %s
            group by subject_id
            """,
            (division_id, first, last),
        ).fetchall()
        students = _division_students(conn, division_id, first, last)
    held_by_subject = {r[0]: (int(r[1]), int(r[2])) for r in held}
    show_overall = allowed is None and not subject_id
    rows = []
    out = []
    for st in students:
        total = Counts()
        cells: dict[str, Any] = {}
        row: list[Any] = [st["roll_no"] or "", st["full_name"]]
        for sub in subjects:
            counts = per_subject.get((st["student_id"], sub["id"]), Counts())
            total = total + counts
            summary = calc.summarise(counts, policy)
            cells[sub["id"]] = summary.as_dict()
            row.append(f"{summary.attended}/{summary.counted}" if summary.counted else "")
            row.append(_pct(summary))
        overall = calc.summarise(total, policy)
        if show_overall:
            row += [f"{overall.attended}/{overall.counted}", _pct(overall)]
        rows.append(row)
        out.append(
            {**st, "subjects": cells, "overall": overall.as_dict() if show_overall else None}
        )
    columns = ["Roll", "Student"]
    for sub in subjects:
        columns += [f"{sub['code']} att.", f"{sub['code']} %"]
    if show_overall:
        columns += ["Overall att.", "Overall %"]
    return {
        "kind": "monthly",
        "month": f"{year:04d}-{month_no:02d}",
        "division": serialise(division),
        "subjects": [
            {
                **s,
                "held": held_by_subject.get(s["id"], (0, 0))[0],
                "cancelled": held_by_subject.get(s["id"], (0, 0))[1],
            }
            for s in subjects
        ],
        "students": serialise(out),
        "show_overall": show_overall,
        "table": {
            "title": f"Monthly attendance - {division['code']} - {first.strftime('%B %Y')}",
            "subtitle": [_division_label(division), _policy_line(policy)],
            "columns": columns,
            "rows": rows,
        },
    }


# ------------------------------------------------------------------ subject-wise


def subject_report(
    user: CurrentUser,
    *,
    division_id: str,
    subject_id: str,
    date_from: str | None = None,
    date_to: str | None = None,
) -> dict[str, Any]:
    start, end = _parse_date(date_from, "from"), _parse_date(date_to, "to")
    _check_range(start, end)
    with db().connection() as conn:
        division = _division(conn, division_id)
        scope.ensure_division_access(conn, user, division_id, subject_id)
        subjects = _subjects(conn, division["semester_id"], {subject_id})
        if not subjects:
            raise NotFoundError("Subject not found for this class.")
        subject = subjects[0]
        policy = calc.load_policy(conn, division["institution_id"])
        counts = calc.count_records(
            conn,
            group="student",
            institution_id=division["institution_id"],
            division_id=division_id,
            subject_ids=[subject_id],
            date_from=start,
            date_to=end,
        )
        held = conn.execute(
            """
            select count(*) filter (where status <> 'cancelled'),
                   count(*) filter (where status = 'cancelled')
            from public.attendance_sessions
            where division_id = %s and subject_id = %s
              and (%s::date is null or session_date >= %s::date)
              and (%s::date is null or session_date <= %s::date)
            """,
            (division_id, subject_id, start, start, end, end),
        ).fetchone()
        students = _division_students(conn, division_id, start, end)
    rows = []
    out = []
    for st in students:
        summary = calc.summarise(counts.get((st["student_id"],), Counts()), policy)
        out.append({**st, **summary.as_dict()})
        rows.append(
            [
                st["roll_no"] or "",
                st["full_name"],
                st["enrollment_no"],
                summary.counts.present,
                summary.counts.absent,
                summary.counts.approved_leave,
                summary.counted,
                _pct(summary),
                "Short" if summary.is_short else "",
            ]
        )
    period = f"{start.isoformat() if start else 'start'} to {end.isoformat() if end else 'today'}"
    return {
        "kind": "subject",
        "division": serialise(division),
        "subject": subject,
        "from": start.isoformat() if start else None,
        "to": end.isoformat() if end else None,
        "lectures_held": int(held[0]) if held else 0,
        "lectures_cancelled": int(held[1]) if held else 0,
        "policy": policy.describe(),
        "students": serialise(out),
        "table": {
            "title": (
                f"Subject attendance - {subject['code']} {subject['name']} - {division['code']}"
            ),
            "subtitle": [
                _division_label(division),
                f"Period: {period}. Lectures held: {held[0] if held else 0}, "
                f"cancelled: {held[1] if held else 0}.",
                _policy_line(policy)
                + f" Short = below threshold after {policy.min_sessions} lectures.",
            ],
            "columns": [
                "Roll",
                "Student",
                "Enrollment no.",
                "Present",
                "Absent",
                "Leave",
                "Counted",
                "%",
                "Status",
            ],
            "rows": rows,
        },
    }


# ------------------------------------------------------------------ student history


def _student_subject_filter(
    conn: psycopg.Connection, user: CurrentUser, student_id: str
) -> set[str] | None:
    """Subjects of the student a teacher may see (None = all)."""
    if user.role is not Role.TEACHER:
        return None
    rows = conn.execute(
        """
        select ta.assignment_type, ta.subject_id::text
        from public.teacher_assignments ta
        join public.teachers t on t.id = ta.teacher_id
        join public.student_enrollments e
          on e.division_id = ta.division_id and e.student_id = %s and e.status <> 'withdrawn'
        where ta.is_active and t.profile_id = %s and t.status = 'active'
          and t.deleted_at is null
        """,
        (student_id, user.profile_id),
    ).fetchall()
    if any(r[0] == "class_teacher" for r in rows):
        return None
    return {r[1] for r in rows if r[1]}


def student_report(
    user: CurrentUser,
    *,
    student_id: str,
    semester_id: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
) -> dict[str, Any]:
    start, end = _parse_date(date_from, "from"), _parse_date(date_to, "to")
    _check_range(start, end)
    with db().connection() as conn:
        scope.ensure_student_access(conn, user, student_id)
        allowed = _student_subject_filter(conn, user, student_id)
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(
                """
                select s.id::text as id, s.full_name, s.enrollment_no, s.status,
                       s.institution_id::text as institution_id
                from public.students s where s.id = %s
                """,
                (student_id,),
            )
            student = cur.fetchone()
            if student is None:
                raise NotFoundError("Student not found.")
            cur.execute(
                """
                select distinct sem.id::text as id, sem.number, c.code as course_code,
                       ay.label as academic_year, e.status as enrollment_status,
                       d.code as division_code, e.created_at
                from public.student_enrollments e
                join public.divisions d on d.id = e.division_id
                join public.semesters sem on sem.id = d.semester_id
                join public.courses c on c.id = sem.course_id
                join public.academic_years ay on ay.id = sem.academic_year_id
                where e.student_id = %s
                order by e.created_at desc
                """,
                (student_id,),
            )
            semesters = cur.fetchall()
        if semester_id is None:
            active = [s for s in semesters if s["enrollment_status"] == "active"]
            semester_id = (active or semesters or [{"id": None}])[0]["id"]
        elif semester_id not in {s["id"] for s in semesters}:
            raise NotFoundError("Semester not found for this student.")
        policy = calc.load_policy(conn, student["institution_id"])
        today, _ = local_clock(conn, student["institution_id"])
        subjects: list[dict[str, Any]] = []
        history: list[dict[str, Any]] = []
        events: list[dict[str, Any]] = []
        overall: Summary = calc.summarise(Counts(), policy)
        if semester_id:
            subjects = _subjects(conn, semester_id, allowed)
            subject_ids = [s["id"] for s in subjects]
            counts = calc.count_records(
                conn,
                group="student_subject",
                institution_id=student["institution_id"],
                semester_id=semester_id,
                student_ids=[student_id],
                subject_ids=subject_ids,
                date_from=start,
                date_to=end,
            )
            total = Counts()
            for sub in subjects:
                c = counts.get((student_id, sub["id"]), Counts())
                total = total + c
                sub.update(calc.summarise(c, policy).as_dict())
            overall = calc.summarise(total, policy)
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    """
                    select ses.id::text as session_id, ses.session_date, ses.period_no,
                           ses.status as session_status, sub.code as subject_code,
                           sub.name as subject_name, ar.status, ar.remarks,
                           p.full_name as marked_by_name, ar.updated_at,
                           (select count(*) from public.attendance_record_changes c
                             where c.session_id = ses.id and c.student_id = ar.student_id
                               and c.change_type = 'corrected') as corrections
                    from public.attendance_records ar
                    join public.attendance_sessions ses on ses.id = ar.session_id
                    join public.divisions d on d.id = ses.division_id
                    join public.subjects sub on sub.id = ses.subject_id
                    left join public.profiles p on p.id = ar.marked_by
                    where ar.student_id = %(student)s and d.semester_id = %(semester)s
                      and ses.subject_id = any(%(subjects)s::uuid[])
                      and (%(from)s::date is null or ses.session_date >= %(from)s::date)
                      and (%(to)s::date is null or ses.session_date <= %(to)s::date)
                    order by ses.session_date desc, ses.period_no desc
                    """,
                    {
                        "student": student_id,
                        "semester": semester_id,
                        "subjects": subject_ids,
                        "from": start,
                        "to": end,
                    },
                )
                history = cur.fetchall()
                cur.execute(
                    """
                    select ev.id::text as id, ev.event_type, ev.condition, ev.notification_count,
                           ev.created_at, sub.code as subject_code
                    from public.attendance_alert_events ev
                    left join public.subjects sub on sub.id = ev.subject_id
                    where ev.student_id = %s and ev.semester_id = %s
                      and (ev.subject_id is null or ev.subject_id = any(%s::uuid[]))
                    order by ev.created_at desc
                    """,
                    (student_id, semester_id, subject_ids),
                )
                events = cur.fetchall()
    semester = next((s for s in semesters if s["id"] == semester_id), None)
    show_overall = allowed is None
    rows = [
        [
            h["session_date"].strftime("%d %b %Y"),
            h["period_no"],
            h["subject_code"],
            "Cancelled" if h["session_status"] == "cancelled" else "",
            {"present": "Present", "absent": "Absent", "approved_leave": "Approved leave"}[
                h["status"]
            ],
            h["remarks"] or "",
            h["marked_by_name"] or "",
        ]
        for h in history
    ]
    summary_lines = [
        f"{s['code']}: {s['attended']}/{s['counted']} "
        f"({s['percentage'] if s['percentage'] is not None else '-'}%)"
        for s in subjects
    ]
    if show_overall:
        pct = _pct(overall) or "-"
        summary_lines.insert(0, f"Overall: {overall.attended}/{overall.counted} ({pct}%)")
    return {
        "kind": "student",
        "student": {k: v for k, v in student.items() if k != "institution_id"},
        "semesters": serialise(semesters),
        "semester_id": semester_id,
        "policy": policy.describe(),
        "today": today.isoformat(),
        "overall": overall.as_dict() if show_overall else None,
        "days": calc.day_counts(history) if show_overall else None,
        "subjects": serialise(subjects),
        "history": serialise(history),
        "alert_events": serialise(events),
        "table": {
            "title": f"Attendance history - {student['full_name']} ({student['enrollment_no']})",
            "subtitle": [
                (
                    f"{semester['course_code']} semester {semester['number']} "
                    f"({semester['academic_year']}), division {semester['division_code']}"
                    if semester
                    else "No enrollment"
                ),
                "; ".join(summary_lines) or "No attendance recorded.",
                _policy_line(policy),
            ],
            "columns": ["Date", "Period", "Subject", "Lecture", "Status", "Remarks", "Marked by"],
            "rows": rows,
        },
    }


# ------------------------------------------------------------------ shortages


def shortages(
    user: CurrentUser, *, division_id: str | None = None, limit: int = 200
) -> dict[str, Any]:
    """Students short of the threshold right now, computed live from records.

    Admins: their institution. Teachers: overall for divisions they are class teacher
    of, and per subject for subjects they teach."""
    with db().connection() as conn:
        if user.role is Role.TEACHER:
            institution_id = str(user.institution_id)
            rows = conn.execute(
                """
                select distinct ta.division_id::text, ta.assignment_type, ta.subject_id::text
                from public.teacher_assignments ta
                join public.teachers t on t.id = ta.teacher_id
                where ta.is_active and t.profile_id = %s and t.status = 'active'
                  and t.deleted_at is null
                """,
                (user.profile_id,),
            ).fetchall()
            overall_divisions = {r[0] for r in rows if r[1] == "class_teacher"}
            subject_pairs = {(r[0], r[2]) for r in rows if r[2]}
        else:
            institution_id = institution_scope(user, conn)
            overall_divisions = {
                r[0]
                for r in conn.execute(
                    "select id::text from public.divisions "
                    "where institution_id = %s and deleted_at is null",
                    (institution_id,),
                ).fetchall()
            }
            subject_pairs = set()
        if division_id:
            overall_divisions &= {division_id}
            subject_pairs = {p for p in subject_pairs if p[0] == division_id}
        policy = calc.load_policy(conn, institution_id)
        result: list[dict[str, Any]] = []
        divisions = overall_divisions | {d for d, _ in subject_pairs}
        info: dict[str, dict[str, Any]] = {}
        for div_id in sorted(divisions):
            division = _division(conn, div_id)
            info[div_id] = division
            enrolled = {
                r[0]
                for r in conn.execute(
                    "select student_id::text from public.student_enrollments "
                    "where division_id = %s and status = 'active'",
                    (div_id,),
                ).fetchall()
            }
            if not enrolled:
                continue
            if div_id in overall_divisions:
                summaries = calc.student_summaries(
                    conn,
                    policy,
                    institution_id=institution_id,
                    semester_id=division["semester_id"],
                    student_ids=list(enrolled),
                )
                for sid, summary in summaries.items():
                    if summary.is_short:
                        result.append(
                            {
                                "student_id": sid,
                                "division_id": div_id,
                                "subject_id": None,
                                **summary.as_dict(),
                            }
                        )
            subjects = [s for d, s in subject_pairs if d == div_id]
            if subjects:
                per = calc.student_subject_summaries(
                    conn,
                    policy,
                    institution_id=institution_id,
                    semester_id=division["semester_id"],
                    student_ids=list(enrolled),
                    subject_ids=subjects,
                )
                for (sid, sub), summary in per.items():
                    if summary.is_short:
                        result.append(
                            {
                                "student_id": sid,
                                "division_id": div_id,
                                "subject_id": sub,
                                **summary.as_dict(),
                            }
                        )
        names: dict[str, dict[str, Any]] = {}
        subject_names: dict[str, dict[str, Any]] = {}
        if result:
            with conn.cursor(row_factory=dict_row) as cur:
                cur.execute(
                    "select id::text as id, full_name, enrollment_no from public.students "
                    "where id = any(%s::uuid[])",
                    (list({r["student_id"] for r in result}),),
                )
                names = {r["id"]: r for r in cur.fetchall()}
                ids = [r["subject_id"] for r in result if r["subject_id"]]
                if ids:
                    cur.execute(
                        "select id::text as id, code, name from public.subjects "
                        "where id = any(%s::uuid[])",
                        (ids,),
                    )
                    subject_names = {r["id"]: r for r in cur.fetchall()}
    for r in result:
        r["full_name"] = names.get(r["student_id"], {}).get("full_name")
        r["enrollment_no"] = names.get(r["student_id"], {}).get("enrollment_no")
        r["division_code"] = info[r["division_id"]]["code"]
        sub = subject_names.get(r["subject_id"] or "")
        r["subject_code"] = sub["code"] if sub else None
        r["subject_name"] = sub["name"] if sub else None
    result.sort(
        key=lambda r: (r["percentage"] if r["percentage"] is not None else 0, r["full_name"] or "")
    )
    return {
        "policy": policy.describe(),
        "students": result[:limit],
        "total": len(result),
        # One student can be short overall and in several subjects: count people too.
        "student_count": len({r["student_id"] for r in result}),
    }
