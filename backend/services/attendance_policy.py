"""Attendance calculation: the single place an attendance percentage is computed.

Every screen, report, dashboard and alert gets its numbers from here, so they always
agree. A percentage is never stored as input: it is derived from attendance records
every time (attendance_alert_states keeps only the last computed value for alerting).

Policy (institution settings, ADR-019, register A-10):

* Only lectures that took place count. A cancelled session counts for nobody, and a
  student counts only in sessions they were marked in (on the roll at the time), so a
  student who joins mid-semester is not penalised for earlier lectures.
* present -> attended. absent -> not attended.
* approved_leave depends on `attendance_leave_policy`:
    exclude (default)  left out of the count: neither helps nor hurts
    present            counted as attended
    absent             counted as not attended (recorded for information only)
* percentage = attended / counted * 100, rounded half-up to 2 decimals; None when
  nothing is counted yet.
* A student is SHORT when counted >= `attendance_min_sessions` and
  percentage < `attendance_threshold` (strictly below: exactly at the threshold is fine).
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

import psycopg
from psycopg import sql
from psycopg.rows import dict_row

from services.institution_service import load_settings

STATUSES = ("present", "absent", "approved_leave")
LEAVE_POLICIES = ("exclude", "present", "absent")
# Sessions that took place. "open" is never produced by the API (attendance is saved in
# one step) but would be a draft; "cancelled" lectures did not happen.
COUNTED_SESSION_STATUSES = ("submitted", "locked")

_TWO_PLACES = Decimal("0.01")


@dataclass(frozen=True)
class AttendancePolicy:
    threshold: Decimal
    leave_policy: str
    min_sessions: int
    edit_window_hours: int
    alert_scope: str
    cooldown_days: int
    notify_on_recovery: bool
    alerts_enabled: bool

    @property
    def alerts_per_subject(self) -> bool:
        return self.alert_scope == "overall_and_subject"

    def describe(self) -> dict[str, Any]:
        return {
            "threshold": float(self.threshold),
            "leave_policy": self.leave_policy,
            "min_sessions": self.min_sessions,
            "edit_window_hours": self.edit_window_hours,
            "alert_scope": self.alert_scope,
            "cooldown_days": self.cooldown_days,
            "notify_on_recovery": self.notify_on_recovery,
            "alerts_enabled": self.alerts_enabled,
        }


def policy_from_settings(settings: dict[str, Any]) -> AttendancePolicy:
    leave = settings.get("attendance_leave_policy", "exclude")
    return AttendancePolicy(
        threshold=Decimal(str(settings.get("attendance_threshold", 75))),
        leave_policy=leave if leave in LEAVE_POLICIES else "exclude",
        min_sessions=int(settings.get("attendance_min_sessions", 10)),
        edit_window_hours=int(settings.get("attendance_edit_window_hours", 48)),
        alert_scope=settings.get("attendance_alert_scope", "overall_and_subject"),
        cooldown_days=int(settings.get("attendance_alert_cooldown_days", 7)),
        notify_on_recovery=bool(settings.get("attendance_notify_on_recovery", False)),
        alerts_enabled=bool(settings.get("low_attendance_alerts", True)),
    )


def load_policy(conn: psycopg.Connection, institution_id: str) -> AttendancePolicy:
    return policy_from_settings(load_settings(conn, institution_id))


@dataclass(frozen=True)
class Counts:
    present: int = 0
    absent: int = 0
    approved_leave: int = 0

    def __add__(self, other: Counts) -> Counts:
        return Counts(
            self.present + other.present,
            self.absent + other.absent,
            self.approved_leave + other.approved_leave,
        )

    @property
    def marked(self) -> int:
        return self.present + self.absent + self.approved_leave


@dataclass(frozen=True)
class Summary:
    counts: Counts
    attended: int
    counted: int
    percentage: Decimal | None
    is_short: bool

    def as_dict(self) -> dict[str, Any]:
        return {
            "present": self.counts.present,
            "absent": self.counts.absent,
            "approved_leave": self.counts.approved_leave,
            "attended": self.attended,
            "counted": self.counted,
            "percentage": float(self.percentage) if self.percentage is not None else None,
            "is_short": self.is_short,
        }


def summarise(counts: Counts, policy: AttendancePolicy) -> Summary:
    """Apply the leave policy and threshold to raw counts."""
    if policy.leave_policy == "present":
        attended = counts.present + counts.approved_leave
        counted = counts.marked
    elif policy.leave_policy == "absent":
        attended = counts.present
        counted = counts.marked
    else:  # exclude
        attended = counts.present
        counted = counts.present + counts.absent
    percentage = (
        (Decimal(attended) * 100 / Decimal(counted)).quantize(_TWO_PLACES, ROUND_HALF_UP)
        if counted
        else None
    )
    short = (
        percentage is not None and counted >= policy.min_sessions and percentage < policy.threshold
    )
    return Summary(counts, attended, counted, percentage, short)


# ------------------------------------------------------------------ aggregation

_GROUPS = {
    "student": ["ar.student_id"],
    "student_subject": ["ar.student_id", "ses.subject_id"],
}


def count_records(
    conn: psycopg.Connection,
    *,
    institution_id: str,
    group: str = "student",
    semester_id: str | None = None,
    division_id: str | None = None,
    subject_ids: Iterable[str] | None = None,
    student_ids: Iterable[str] | None = None,
    date_from: Any = None,
    date_to: Any = None,
) -> dict[tuple[str, ...], Counts]:
    """Raw present/absent/leave counts from attendance records of sessions that took
    place, grouped by student (and subject). Keys are tuples of ids as text."""
    columns = _GROUPS[group]
    subjects = list(subject_ids) if subject_ids is not None else None
    students = list(student_ids) if student_ids is not None else None
    query = sql.SQL(
        """
        select {cols},
               count(*) filter (where ar.status = 'present') as present,
               count(*) filter (where ar.status = 'absent') as absent,
               count(*) filter (where ar.status = 'approved_leave') as approved_leave
        from public.attendance_records ar
        join public.attendance_sessions ses on ses.id = ar.session_id
        join public.divisions d on d.id = ses.division_id
        where ses.institution_id = %(institution)s
          and ses.status = any(%(counted)s)
          and (%(semester)s::uuid is null or d.semester_id = %(semester)s::uuid)
          and (%(division)s::uuid is null or ses.division_id = %(division)s::uuid)
          and (%(subjects)s::uuid[] is null or ses.subject_id = any(%(subjects)s::uuid[]))
          and (%(students)s::uuid[] is null or ar.student_id = any(%(students)s::uuid[]))
          and (%(date_from)s::date is null or ses.session_date >= %(date_from)s::date)
          and (%(date_to)s::date is null or ses.session_date <= %(date_to)s::date)
        group by {cols}
        """
    ).format(cols=sql.SQL(", ").join(sql.SQL(c) for c in columns))
    params = {
        "institution": institution_id,
        "counted": list(COUNTED_SESSION_STATUSES),
        "semester": semester_id,
        "division": division_id,
        "subjects": subjects,
        "students": students,
        "date_from": date_from,
        "date_to": date_to,
    }
    result: dict[tuple[str, ...], Counts] = {}
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(query, params)
        for row in cur.fetchall():
            key_names = [c.split(".")[1] for c in columns]
            key = tuple(str(row[name]) for name in key_names)
            result[key] = Counts(
                int(row["present"]), int(row["absent"]), int(row["approved_leave"])
            )
    return result


def student_summaries(
    conn: psycopg.Connection,
    policy: AttendancePolicy,
    **filters: Any,
) -> dict[str, Summary]:
    """Overall summary per student for the given filters."""
    counts = count_records(conn, group="student", **filters)
    return {key[0]: summarise(value, policy) for key, value in counts.items()}


def student_subject_summaries(
    conn: psycopg.Connection,
    policy: AttendancePolicy,
    **filters: Any,
) -> dict[tuple[str, str], Summary]:
    """Summary per (student, subject) for the given filters."""
    counts = count_records(conn, group="student_subject", **filters)
    return {(key[0], key[1]): summarise(value, policy) for key, value in counts.items()}


def day_counts(history: list[dict[str, Any]]) -> dict[str, int]:
    """Day counts for "My Attendance" and the dashboard (A-198). Attendance is taken
    per lecture; a day counts once. A working day had at least one lecture that took
    place (submitted or locked); a present day had at least one lecture attended; a
    leave day had only approved leave; every other working day is an absent day."""
    by_day: dict[str, set[str]] = {}
    for h in history:
        if h.get("session_status") not in COUNTED_SESSION_STATUSES:
            continue
        by_day.setdefault(str(h["session_date"]), set()).add(h["status"])
    present = sum(1 for st in by_day.values() if "present" in st)
    leave = sum(1 for st in by_day.values() if st == {"approved_leave"})
    return {
        "working": len(by_day),
        "present": present,
        "leave": leave,
        "absent": len(by_day) - present - leave,
    }
