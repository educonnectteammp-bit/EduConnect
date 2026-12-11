"""Live statistics for the admin dashboard.

Every number is computed from the database on request; nothing is cached or made
up. Thresholds come from the institution's settings (institution_service):

* attendance_threshold  students short of attendance in their current semester. All
                        attendance figures come from attendance_policy (leave policy,
                        cancelled lectures, minimum lectures), like every other screen
* fee_reminder_days     how far ahead "upcoming fee deadlines" looks
* exam_lookahead_days   how far ahead "upcoming examinations" looks
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from psycopg.rows import dict_row

from models.auth import CurrentUser
from services import attendance_policy as calc
from services.admin_common import db, institution_scope, serialise
from services.institution_service import load_settings


def institution_today(timezone: str) -> date:
    """Today's date where the college is (computed here, not in SQL, so it does not
    depend on the database server's time zone files)."""
    try:
        return datetime.now(ZoneInfo(timezone)).date()
    except (ZoneInfoNotFoundError, ValueError):
        return datetime.now(ZoneInfo("Asia/Kolkata")).date()


def dashboard(user: CurrentUser) -> dict[str, Any]:
    with db().connection() as conn, conn.cursor(row_factory=dict_row) as cur:
        institution = institution_scope(user, conn)
        settings = load_settings(conn, institution)
        p: dict[str, Any] = {
            "i": institution,
            "threshold": settings["attendance_threshold"],
            "fee_days": settings["fee_reminder_days"],
            "exam_days": settings["exam_lookahead_days"],
            "counted": list(calc.COUNTED_SESSION_STATUSES),
        }
        cur.execute(
            """
            select
              (select timezone from public.institutions where id = %(i)s) as timezone,
              (select count(*) from public.students
                where institution_id = %(i)s and deleted_at is null and status = 'active')
                  as students,
              (select count(*) from public.students
                where institution_id = %(i)s and deleted_at is null and status <> 'active')
                  as students_inactive,
              (select count(*) from public.teachers t
                 join public.profiles pr on pr.id = t.profile_id
                where t.institution_id = %(i)s and t.deleted_at is null
                  and pr.status <> 'disabled') as teachers,
              (select count(*) from public.parents
                where institution_id = %(i)s and deleted_at is null) as parents,
              (select count(*) from public.parents
                where institution_id = %(i)s and deleted_at is null and profile_id is not null)
                  as parents_with_login,
              (select count(*) from public.departments
                where institution_id = %(i)s and deleted_at is null) as departments
            """,
            p,
        )
        counts = cur.fetchone() or {}
        timezone = counts.pop("timezone", None) or "Asia/Kolkata"
        p["today"] = institution_today(timezone)

        policy = calc.policy_from_settings(settings)

        # Today's attendance, in the institution's own time zone (lectures held).
        cur.execute(
            """
            select count(distinct asn.id) as sessions,
                   count(ar.id) filter (where ar.status = 'present') as present,
                   count(ar.id) filter (where ar.status = 'absent') as absent,
                   count(ar.id) filter (where ar.status = 'approved_leave') as approved_leave
            from public.attendance_sessions asn
            left join public.attendance_records ar on ar.session_id = asn.id
            where asn.institution_id = %(i)s
              and asn.session_date = %(today)s::date
              and asn.status = any(%(counted)s)
            """,
            p,
        )
        today_row = cur.fetchone() or {}
        today_summary = calc.summarise(
            calc.Counts(
                int(today_row.get("present") or 0),
                int(today_row.get("absent") or 0),
                int(today_row.get("approved_leave") or 0),
            ),
            policy,
        )
        today = {
            "sessions": int(today_row.get("sessions") or 0),
            "marked": today_summary.counts.marked,
            "present": today_summary.counts.present,
            "absent": today_summary.counts.absent,
            "approved_leave": today_summary.counts.approved_leave,
            "percentage": (
                float(today_summary.percentage) if today_summary.percentage is not None else None
            ),
        }

        # Students short of the threshold in their current (active) enrollment.
        cur.execute(
            """
            select d.semester_id::text as semester_id, array_agg(e.student_id::text) as students
            from public.student_enrollments e
            join public.students s on s.id = e.student_id
                 and s.deleted_at is null and s.status = 'active'
            join public.divisions d on d.id = e.division_id
            where e.institution_id = %(i)s and e.status = 'active'
            group by d.semester_id
            """,
            p,
        )
        below = with_attendance = 0
        for group in cur.fetchall():
            summaries = calc.student_summaries(
                conn,
                policy,
                institution_id=institution,
                semester_id=group["semester_id"],
                student_ids=group["students"],
            )
            below += sum(1 for summary in summaries.values() if summary.is_short)
            with_attendance += sum(1 for summary in summaries.values() if summary.counted)
        low = {"below": below, "with_attendance": with_attendance}

        cur.execute(
            """
            select count(*) as count,
                   coalesce(sum(sf.balance), 0) as amount,
                   count(*) filter (where sf.due_date < %(today)s::date)
                       as overdue
            from public.student_fees sf
            join public.students s on s.id = sf.student_id and s.deleted_at is null
            where sf.institution_id = %(i)s and sf.deleted_at is null
              and sf.status in ('unpaid', 'partial')
            """,
            p,
        )
        fees = cur.fetchone() or {}

        cur.execute(
            """
            select sf.fee_structure_id::text as fee_structure_id, sf.name, sf.due_date,
                   count(*) as students,
                   sum(sf.balance) as outstanding
            from public.student_fees sf
            join public.students s on s.id = sf.student_id and s.deleted_at is null
            where sf.institution_id = %(i)s and sf.deleted_at is null
              and sf.status in ('unpaid', 'partial')
              and sf.due_date between %(today)s::date
                                  and %(today)s::date + %(fee_days)s
            group by sf.fee_structure_id, sf.name, sf.due_date
            order by sf.due_date, sf.name
            limit 5
            """,
            p,
        )
        deadlines = cur.fetchall()
        cur.execute(
            """
            select count(*) as count from public.student_fees sf
            join public.students s on s.id = sf.student_id and s.deleted_at is null
            where sf.institution_id = %(i)s and sf.deleted_at is null
              and sf.status in ('unpaid', 'partial')
              and sf.due_date between %(today)s::date
                                  and %(today)s::date + %(fee_days)s
            """,
            p,
        )
        deadline_row = cur.fetchone()

        cur.execute(
            """
            select ex.id::text as id, ex.name, t.code as exam_type, t.name as exam_type_name,
                   ex.starts_on, ex.ends_on, ex.status,
                   sem.number as semester_number, c.code as course_code
            from public.examinations ex
            join public.examination_types t on t.id = ex.examination_type_id
            join public.semesters sem on sem.id = ex.semester_id
            join public.courses c on c.id = sem.course_id
            where ex.institution_id = %(i)s and ex.deleted_at is null
              and ex.status in ('draft', 'scheduled')
              and ex.starts_on between %(today)s::date
                                   and %(today)s::date + %(exam_days)s
            order by ex.starts_on, ex.name
            limit 5
            """,
            p,
        )
        exams = cur.fetchall()
        cur.execute(
            """
            select count(*) as count from public.examinations ex
            where ex.institution_id = %(i)s and ex.deleted_at is null
              and ex.status in ('draft', 'scheduled')
              and ex.starts_on between %(today)s::date
                                   and %(today)s::date + %(exam_days)s
            """,
            p,
        )
        exam_row = cur.fetchone()

        cur.execute(
            """
            select count(*) as count,
                   count(*) filter (where f.due_at < now()) as overdue
            from public.student_form_assignments sfa
            join public.forms f on f.id = sfa.form_id
            join public.students s on s.id = sfa.student_id and s.deleted_at is null
            where sfa.institution_id = %(i)s and f.deleted_at is null and f.status = 'published'
              and sfa.status in ('pending', 'resubmission_requested')
            """,
            p,
        )
        forms = cur.fetchone() or {}

        cur.execute(
            """
            select count(*) as total,
                   count(*) filter (where n.status = 'failed') as failed,
                   count(*) filter (where n.status in ('pending', 'processing')) as pending,
                   (select count(*) from public.notification_attempts na
                     where na.institution_id = %(i)s and na.status in ('failed', 'bounced'))
                       as failed_attempts
            from public.notifications n
            where n.institution_id = %(i)s
            """,
            p,
        )
        notifications = cur.fetchone() or {}

        # Daily attendance for the last 14 days that had lectures (real records only).
        # "marked" is what the policy counts and "present" what it counts as attended.
        cur.execute(
            """
            select asn.session_date as date,
                   count(ar.id) filter (where ar.status = 'present') as present,
                   count(ar.id) filter (where ar.status = 'absent') as absent,
                   count(ar.id) filter (where ar.status = 'approved_leave') as approved_leave
            from public.attendance_sessions asn
            join public.attendance_records ar on ar.session_id = asn.id
            where asn.institution_id = %(i)s
              and asn.status = any(%(counted)s)
              and asn.session_date > %(today)s::date - 14
              and asn.session_date <= %(today)s::date
            group by asn.session_date
            order by asn.session_date
            """,
            p,
        )
        trend = []
        for day in cur.fetchall():
            summary = calc.summarise(
                calc.Counts(int(day["present"]), int(day["absent"]), int(day["approved_leave"])),
                policy,
            )
            trend.append(
                {"date": day["date"], "marked": summary.counted, "present": summary.attended}
            )

    return serialise(
        {
            "generated_at": datetime.now(UTC),
            "timezone": timezone,
            "today": p["today"],
            "settings": {
                "attendance_threshold": settings["attendance_threshold"],
                "fee_reminder_days": settings["fee_reminder_days"],
                "exam_lookahead_days": settings["exam_lookahead_days"],
            },
            "people": counts,
            "attendance_today": today,
            "low_attendance": {
                "students": int(low.get("below") or 0),
                "students_with_attendance": int(low.get("with_attendance") or 0),
            },
            "fees": {
                "pending_count": int(fees.get("count") or 0),
                "pending_amount": fees.get("amount") or 0,
                "overdue_count": int(fees.get("overdue") or 0),
                "upcoming_count": int(deadline_row["count"]) if deadline_row else 0,
                "upcoming": deadlines,
            },
            "examinations": {
                "upcoming_count": int(exam_row["count"]) if exam_row else 0,
                "upcoming": exams,
            },
            "forms": {
                "incomplete": int(forms.get("count") or 0),
                "overdue": int(forms.get("overdue") or 0),
            },
            "notifications": {
                "total": int(notifications.get("total") or 0),
                "failed": int(notifications.get("failed") or 0),
                "pending": int(notifications.get("pending") or 0),
                "failed_attempts": int(notifications.get("failed_attempts") or 0),
            },
            "attendance_trend": trend,
        }
    )
