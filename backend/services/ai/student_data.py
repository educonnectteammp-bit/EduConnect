"""The student's own data, fetched by fixed backend functions (S-84).

The model never touches the database. The backend reads the question, decides which of
these functions to run and passes their plain-text summaries to the model as data.

* Every function takes the signed-in student only (no id from the question or the
  model) and calls the same service the student's own pages use, so the same user,
  college, role and approval checks apply. Unpublished results never come back: the
  result service returns published results only.
* Only what an answer needs is sent (A-189): numbers, dates, titles and statuses. No
  names, email addresses, phone numbers, addresses, enrolment numbers or ids.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from models.auth import CurrentUser
from services import (
    admin_misc_service,
    announcement_service,
    attendance_reports,
    contact_service,
    document_service,
    form_portal_service,
    result_service,
    student_fee_service,
)
from utils.errors import ApiError

log = logging.getLogger(__name__)

BODY_LIMIT = 600


@dataclass
class DataBlock:
    topic: str
    text: str
    sources: list[dict[str, str]] = field(default_factory=list)


def _pct(value: Any) -> str:
    return "not available" if value is None else f"{float(value):g}%"


def _money(value: Any) -> str:
    return f"Rs {float(value or 0):,.2f}"


def _clip(text: Any, limit: int = BODY_LIMIT) -> str:
    clean = re.sub(r"\s+", " ", str(text or "")).strip()
    return clean if len(clean) <= limit else clean[: limit - 1] + "…"


def attendance(user: CurrentUser) -> DataBlock:
    report = attendance_reports.student_report(
        user, student_id=user.student_id or "", semester_id=None, date_from=None, date_to=None
    )
    policy = report.get("policy") or {}
    overall = report.get("overall")
    lines = [f"Required minimum attendance: {_pct(policy.get('threshold'))}"]
    if overall:
        lines.append(
            f"Overall attendance: {_pct(overall.get('percentage'))} "
            f"({overall.get('attended')} attended of {overall.get('counted')} classes counted; "
            f"absent {overall.get('absent')}, approved leave {overall.get('approved_leave')})"
            + (" - below the minimum" if overall.get("is_short") else "")
        )
    else:
        lines.append("No attendance has been recorded yet.")
    days = report.get("days")
    if days:
        lines.append(
            f"Days: {days.get('working')} working, {days.get('present')} present, "
            f"{days.get('absent')} absent, {days.get('leave')} on leave"
        )
    for subject in report.get("subjects") or []:
        lines.append(
            f"- {subject.get('name')} ({subject.get('code')}): {_pct(subject.get('percentage'))}, "
            f"{subject.get('attended')} of {subject.get('counted')} attended, "
            f"absent {subject.get('absent')}"
            + (" - below the minimum" if subject.get("is_short") else "")
        )
    return DataBlock(
        "My attendance", "\n".join(lines), [{"title": "My attendance", "link": "/attendance"}]
    )


def fees(user: CurrentUser) -> DataBlock:
    view = student_fee_service.student_overview(user, user.student_id or "")
    summary = view.get("summary") or {}
    lines = [f"Today: {view.get('today')}"]
    if view.get("visibility") == "full":
        lines += [
            f"Total assigned: {_money(summary.get('total_assigned'))}",
            f"Paid: {_money(summary.get('paid'))}",
            f"Payments waiting to clear: {_money(summary.get('pending_clearance'))}",
            f"Concessions and adjustments: {_money(summary.get('adjustments'))}",
            f"Balance still due: {_money(summary.get('balance'))}",
            f"Overdue: {_money(summary.get('overdue_amount'))} in "
            f"{summary.get('overdue_count')} fee(s)",
            f"Next due date: {summary.get('next_due_date') or 'none'}",
        ]
        for row in view.get("by_category") or []:
            lines.append(
                f"Category {row.get('category')}: {_money(row.get('total'))} "
                f"({row.get('count')} fee(s))"
            )
        for fee in view.get("fees") or []:
            if float(fee.get("balance") or 0) > 0:
                lines.append(
                    f"- {fee.get('name')} ({fee.get('category')}, {fee.get('academic_year')}): "
                    f"due {_money(fee.get('balance'))}, "
                    f"due date {fee.get('due_date') or 'not set'}, "
                    f"status {fee.get('status')}"
                )
    else:
        lines += [
            "The college shows fee status only (no amounts).",
            f"Overdue fees: {summary.get('overdue_count')}",
            f"Next due date: {summary.get('next_due_date') or 'none'}",
            f"All paid: {'yes' if summary.get('all_paid') else 'no'}",
        ]
    return DataBlock("My fees", "\n".join(lines), [{"title": "My fees", "link": "/fees"}])


def results(user: CurrentUser) -> DataBlock:
    view = result_service.student_results(user, user.student_id or "")
    lines: list[str] = []
    published = view.get("results") or []
    if not published:
        lines.append("No results have been published yet.")
    for row in published[:6]:
        failed = row.get("subjects_failed")
        lines.append(
            f"- {row.get('examination_name')} ({row.get('exam_type_name')}, semester "
            f"{row.get('semester_number')}): {row.get('total_obtained')}/{row.get('total_max')}, "
            f"{_pct(row.get('percentage'))}, grade {row.get('grade') or '-'}, "
            f"result {row.get('result')}"
            + (f", subjects failed {failed}" if failed else "")
            + f", published {str(row.get('result_published_at') or '')[:10]}"
        )
    upcoming = view.get("upcoming") or []
    if upcoming:
        lines.append("Upcoming examinations:")
    for exam in upcoming[:4]:
        lines.append(
            f"- {exam.get('name')}: {exam.get('starts_on') or 'date not set'} "
            f"to {exam.get('ends_on') or '-'}"
        )
        for paper in (exam.get("papers") or [])[:12]:
            lines.append(
                f"  - {paper.get('subject_name')}: {paper.get('exam_date') or 'date not set'}"
                + (f" {paper.get('start_time')}" if paper.get("start_time") else "")
                + (f", venue {paper.get('venue')}" if paper.get("venue") else "")
            )
    return DataBlock(
        "My results and examinations",
        "\n".join(lines),
        [{"title": "My results", "link": "/results"}],
    )


def notices(user: CurrentUser) -> DataBlock:
    rows, _ = announcement_service.feed(user, kind=None, unread=False, page=1, page_size=5)
    lines: list[str] = []
    sources: list[dict[str, str]] = []
    if not rows:
        lines.append("There are no published notices.")
    for row in rows:
        kind = row.get("kind")
        link = f"/events/{row['id']}" if kind == "event" else f"/notices/{row['id']}"
        lines.append(
            f"- [{kind}] {row.get('title')} (published {str(row.get('published_at') or '')[:10]}): "
            f"{_clip(row.get('body'))}"
        )
        sources.append({"title": str(row.get("title") or "Notice"), "link": link})
    return DataBlock("Latest college notices", "\n".join(lines), sources)


def events(user: CurrentUser) -> DataBlock:
    rows = announcement_service.events(user, include_past=False)
    lines: list[str] = []
    sources: list[dict[str, str]] = []
    if not rows:
        lines.append("There are no upcoming events.")
    for row in rows[:6]:
        lines.append(
            f"- {row.get('title')}: starts {row.get('event_starts_at') or 'not set'}"
            + (f", venue {row.get('event_venue')}" if row.get("event_venue") else "")
            + (f", organised by {row.get('event_organizer')}" if row.get("event_organizer") else "")
            + f". {_clip(row.get('summary'), 300)}"
        )
        sources.append({"title": str(row.get("title") or "Event"), "link": f"/events/{row['id']}"})
    return DataBlock(
        "Upcoming events", "\n".join(lines), sources or [{"title": "Events", "link": "/events"}]
    )


def inbox(user: CurrentUser) -> DataBlock:
    rows, _ = admin_misc_service.my_notifications(user, unread_only=False, page=1, page_size=5)
    unread, _meta = admin_misc_service.my_notifications(user, unread_only=True, page=1, page_size=1)
    lines = [f"Unread messages: {'yes' if unread else 'none'}"]
    for row in rows:
        lines.append(
            f"- {row.get('title')} ({row.get('category') or 'message'}, "
            f"{str(row.get('created_at') or '')[:10]}, "
            f"{'read' if row.get('read_at') else 'unread'})"
        )
    return DataBlock(
        "My inbox (latest messages)", "\n".join(lines), [{"title": "Inbox", "link": "/inbox"}]
    )


def forms(user: CurrentUser) -> DataBlock:
    view = form_portal_service.overview(user, None)
    summary = view.get("summary") or {}
    lines = [
        f"To do: {summary.get('to_do')}, overdue: {summary.get('overdue')}, "
        f"waiting for review: {summary.get('waiting_review')}, approved: {summary.get('approved')}"
    ]
    for row in (view.get("forms") or [])[:8]:
        lines.append(
            f"- {row.get('title')}: {row.get('display_status') or row.get('status')}, "
            f"due {row.get('due_at') or 'no deadline'}"
        )
    return DataBlock("My forms", "\n".join(lines), [{"title": "My forms", "link": "/forms"}])


def documents(user: CurrentUser) -> DataBlock:
    view = document_service.student_documents(user, user.student_id or "")
    rows = view.get("documents") or []
    lines = [] if rows else ["No documents have been uploaded."]
    for row in rows[:10]:
        lines.append(
            f"- {row.get('title')} ({row.get('category_label')}): {row.get('verification_status')}"
        )
    return DataBlock(
        "My documents", "\n".join(lines), [{"title": "My documents", "link": "/documents"}]
    )


PROFILE_FIELDS = {
    "course_name": "Course",
    "course_code": "Course code",
    "department_name": "Department",
    "semester_number": "Semester",
    "division_code": "Division",
    "academic_year": "Academic year",
    "admission_year": "Admission year",
    "status": "Status",
}


def profile(user: CurrentUser) -> DataBlock:
    view = contact_service.my_profile(user)
    details = view.get("details") or {}
    lines = [
        f"{label}: {details[key]}"
        for key, label in PROFILE_FIELDS.items()
        if details.get(key) not in (None, "")
    ]
    return DataBlock(
        "My study details",
        "\n".join(lines) or "No study details found.",
        [{"title": "My details", "link": "/profile"}],
    )


@dataclass(frozen=True)
class Topic:
    name: str
    pattern: re.Pattern[str]
    fetch: Callable[[CurrentUser], DataBlock]
    personal: bool


def _words(*words: str) -> re.Pattern[str]:
    return re.compile(r"\b(" + "|".join(words) + r")", re.IGNORECASE)


TOPICS: tuple[Topic, ...] = (
    Topic(
        "attendance",
        _words("attend", "absent", "present", "missed", "bunk", "shortage", "classes"),
        attendance,
        True,
    ),
    Topic(
        "fees",
        _words(
            "fee",
            "dues?\\b",
            "pay",
            "balance",
            "receipt",
            "refund",
            "concession",
            "scholarship",
            "installment",
            "instalment",
        ),
        fees,
        True,
    ),
    Topic(
        "results",
        _words(
            "result",
            "marks?\\b",
            "grade",
            "score",
            "exam",
            "examination",
            "timetable",
            "time table",
            "paper",
            "pass",
            "fail",
            "sgpa",
            "cgpa",
        ),
        results,
        True,
    ),
    Topic(
        "notices", _words("notice", "announcement", "circular", "latest", "news"), notices, False
    ),
    Topic(
        "events",
        _words(
            "event",
            "fest",
            "seminar",
            "workshop",
            "competition",
            "sports",
            "function",
            "celebration",
        ),
        events,
        False,
    ),
    Topic("inbox", _words("inbox", "message", "notification"), inbox, True),
    Topic("forms", _words("form", "application", "submission"), forms, True),
    Topic("documents", _words("document", "certificate", "upload"), documents, True),
    Topic(
        "profile",
        _words(
            "my details",
            "my profile",
            "my course",
            "my class",
            "my division",
            "my semester",
            "which semester",
            "which course",
            "which class",
        ),
        profile,
        True,
    ),
)

# The only student these functions can read is the one asking, so any question on a
# topic fetches their own data, except how-to questions ("How do I download a
# receipt?"), which are app help and fetch nothing personal.
_HOW_TO = re.compile(r"^\s*(how|where)\b", re.IGNORECASE)
_PUBLIC_ALWAYS = frozenset({"notices", "events"})


def topics_for(question: str) -> list[Topic]:
    """The data functions a question needs (S-84). How-to questions need none, except
    public notices and events, which are fetched whenever they are mentioned."""
    how_to = bool(_HOW_TO.search(question)) and not re.search(
        r"\bhow (many|much)\b", question, re.IGNORECASE
    )
    chosen: list[Topic] = []
    for topic in TOPICS:
        if topic.pattern.search(question) and (topic.name in _PUBLIC_ALWAYS or not how_to):
            chosen.append(topic)
    return chosen[:4]


def gather(user: CurrentUser, topics: list[Topic]) -> list[DataBlock]:
    blocks: list[DataBlock] = []
    for topic in topics:
        try:
            blocks.append(topic.fetch(user))
        except ApiError as exc:
            # A page the student may not open (e.g. no fee access) simply adds nothing.
            log.info("ai_data_skipped topic=%s code=%s", topic.name, exc.code)
    return blocks
