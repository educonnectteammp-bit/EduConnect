"""Triggers, template codes, variables and built-in texts (ADR-034, ADR-037).

A *trigger* is what the college switches on or off and routes to channels (the eleven
below; the brief's ten plus form review outcomes). A *template code* is one kind of
message a module produces (notifications.template_code); several codes belong to one
trigger (fee_upcoming and fee_due_today are both "fee deadline approaches").

Default channels follow the college's answers (register §9): urgent triggers use email
and WhatsApp, routine ones email only; in-app is always on. For triggers marked
`whatsapp_needs_priority`, WhatsApp is used only for important or urgent messages.
Students get email only, and only for their own results, forms, announcements and
events; attendance and fee messages go to guardians only. Staff (teachers addressed by
an announcement) get email for announcements and schedule changes.
"""

from __future__ import annotations

from dataclasses import dataclass, field

CHANNELS = ("email", "whatsapp")

CATEGORY_LABELS = {
    "attendance": "Attendance",
    "fee": "Fees",
    "exam": "Results and examinations",
    "form": "Forms",
    "announcement": "Announcements and events",
    "account": "Account and sign-up",
}
STUDENT_CATEGORIES = ("exam", "form", "announcement")


@dataclass(frozen=True)
class Trigger:
    code: str
    label: str
    description: str
    category: str
    default_channels: tuple[str, ...]
    student_email: bool
    staff_email: bool = False
    whatsapp_needs_priority: bool = False


TRIGGERS: dict[str, Trigger] = {
    t.code: t
    for t in (
        Trigger(
            "attendance_shortage",
            "Attendance below the threshold",
            "A student's overall or subject attendance falls below the required percentage "
            "(and, if switched on in settings, recovers).",
            "attendance",
            ("email", "whatsapp"),
            student_email=False,
        ),
        Trigger(
            "fee_due_soon",
            "Fee deadline approaches",
            "A fee is due within the reminder days, or due today.",
            "fee",
            ("email",),
            student_email=False,
        ),
        Trigger(
            "fee_overdue",
            "Fee overdue",
            "A fee passed its due date with an amount outstanding (repeated per the fee settings).",
            "fee",
            ("email", "whatsapp"),
            student_email=False,
        ),
        Trigger(
            "payment_recorded",
            "Payment recorded",
            "The office records a payment, a cheque clears, or the balance changes.",
            "fee",
            ("email",),
            student_email=False,
        ),
        Trigger(
            "result_published",
            "Examination result published",
            "A result is published, or revised after a correction of marks.",
            "exam",
            ("email", "whatsapp"),
            student_email=True,
        ),
        Trigger(
            "academic_update",
            "Academic update published",
            "An announcement or notice in the Academic category is published.",
            "announcement",
            ("email", "whatsapp"),
            student_email=True,
            staff_email=True,
            whatsapp_needs_priority=True,
        ),
        Trigger(
            "form_incomplete",
            "Form not complete",
            "A form is assigned, still not filled in, returned for correction, reopened or "
            "overdue.",
            "form",
            ("email", "whatsapp"),
            student_email=True,
        ),
        Trigger(
            "form_deadline",
            "Form deadline approaches",
            "A form closes within the reminder days, or tomorrow.",
            "form",
            ("email",),
            student_email=True,
        ),
        Trigger(
            "form_review",
            "Form approved or rejected",
            "The college approves or rejects a submitted form.",
            "form",
            ("email",),
            student_email=True,
        ),
        Trigger(
            "announcement",
            "Announcement published",
            "An announcement, notice, examination schedule or event is published. WhatsApp "
            "is used only for important and urgent ones.",
            "announcement",
            ("email", "whatsapp"),
            student_email=True,
            staff_email=True,
            whatsapp_needs_priority=True,
        ),
        Trigger(
            "schedule_update",
            "Event or examination schedule changed",
            "A published event or examination timetable changes, or an important event is "
            "about to start.",
            "announcement",
            ("email", "whatsapp"),
            student_email=True,
            staff_email=True,
            whatsapp_needs_priority=True,
        ),
        # Self sign-up (ADR-055). Applicants are addressed by their login, so the
        # staff rule applies to them too; email is the only external channel.
        Trigger(
            "account_decision",
            "Sign-up and parent link decisions",
            "An applicant's account is approved or rejected, or a parent's request to be "
            "linked to a student is decided.",
            "account",
            ("email",),
            student_email=True,
            staff_email=True,
        ),
        Trigger(
            "signup_received",
            "New sign-up to review",
            "An applicant verified their email, or a parent asked to be linked to a "
            "student. In-app only unless the college switches email on.",
            "account",
            (),
            student_email=False,
            staff_email=True,
        ),
    )
}

# Variables every template can use.
COMMON_VARIABLES: dict[str, str] = {
    "recipient_name": "Name of the person receiving the message",
    "parent_name": "Guardian's name (the recipient's name when it goes to a student)",
    "student_name": "Student's full name",
    "student_first_name": "Student's first name",
    "whose": "'Your' for the student, or the student's name with 's for a guardian "
    "(starts a sentence)",
    "college_name": "College name",
    "portal_url": "Link to the EduConnect portal",
    "message_title": "The in-app title of this message",
    "message_body": "The full in-app text of this message",
}

VARIABLE_LABELS: dict[str, str] = {
    **COMMON_VARIABLES,
    "attendance_percentage": "Attendance percentage, e.g. 68.5",
    "required_percentage": "Required attendance percentage",
    "subject_name": "Subject (or 'all subjects')",
    "attended": "Lectures attended",
    "conducted": "Lectures counted",
    "as_of_date": "Date of the attendance figure",
    "fee_name": "Fee name",
    "amount_due": "Amount outstanding, e.g. Rs. 12,500.00",
    "due_date": "Due or closing date",
    "days_overdue": "Days since the due date",
    "late_fee": "Late fee included",
    "amount_paid": "Amount of the payment",
    "payment_method": "How it was paid",
    "receipt_no": "Receipt number",
    "examination_name": "Examination name",
    "result": "Pass or Not passed",
    "percentage": "Overall percentage",
    "grade": "Grade or class",
    "result_summary": "e.g. Passed, 77.5% (Distinction)",
    "form_title": "Form title",
    "review_remarks": "Remarks from the college",
    "reopened_until": "Date the form is reopened until",
    "announcement_title": "Announcement title",
    "announcement_kind": "Announcement, College notice, Examination schedule or Event",
    "event_date": "Event start",
    "event_venue": "Event venue",
    "exam_date": "Paper date",
    "exam_time": "Paper time",
    "venue": "Venue",
}


@dataclass(frozen=True)
class WhatsAppSuggestion:
    """A template to submit at Meta for approval. Parameters are positional ({{1}}, ...)
    and filled from `parameters` in this order."""

    name: str
    body: str
    parameters: tuple[str, ...]


@dataclass(frozen=True)
class TemplateCode:
    code: str
    trigger: str
    label: str
    variables: tuple[str, ...]
    email_subject: str
    email_body: str
    # The brief's named templates (attendance shortage, pending fee, ...) are "featured".
    featured: bool = False
    whatsapp: WhatsAppSuggestion | None = None
    all_variables: tuple[str, ...] = field(init=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "all_variables", tuple(COMMON_VARIABLES) + self.variables)


GENERIC_SUBJECT = "{{message_title}}"
GENERIC_BODY = "{{message_body}}"
_SIGN = "\n\n{{college_name}}"

_ATTENDANCE = (
    "attendance_percentage",
    "required_percentage",
    "subject_name",
    "attended",
    "conducted",
    "as_of_date",
)
_FEE = ("fee_name", "amount_due", "due_date")
_RESULT = ("examination_name", "result", "percentage", "grade", "result_summary")
_FORM = ("form_title", "due_date", "review_remarks", "reopened_until")
_ANNOUNCEMENT = ("announcement_title", "announcement_kind", "event_date", "event_venue")

TEMPLATES: dict[str, TemplateCode] = {
    t.code: t
    for t in (
        TemplateCode(
            "attendance_low",
            "attendance_shortage",
            "Attendance shortage",
            _ATTENDANCE,
            "Attendance below {{required_percentage}}%: {{student_name}}",
            "Dear {{parent_name}},\n\n"
            "This is to inform you that your child {{student_name}} currently has "
            "{{attendance_percentage}}% attendance in {{subject_name}} ({{attended}} of "
            "{{conducted}} lectures, as of {{as_of_date}}).\n"
            "The required attendance percentage is {{required_percentage}}%.\n\n"
            "Please contact the college for further information." + _SIGN,
            featured=True,
            whatsapp=WhatsAppSuggestion(
                "educonnect_attendance_shortage",
                "Dear {{1}}, this is to inform you that your child {{2}} currently has {{3}}% "
                "attendance in {{4}}. The required attendance percentage is {{5}}%. Please "
                "contact the college for further information. - {{6}} via EduConnect.",
                (
                    "parent_name",
                    "student_name",
                    "attendance_percentage",
                    "subject_name",
                    "required_percentage",
                    "college_name",
                ),
            ),
        ),
        TemplateCode(
            "attendance_low_recovered",
            "attendance_shortage",
            "Attendance recovered",
            _ATTENDANCE,
            GENERIC_SUBJECT,
            GENERIC_BODY,
        ),
        TemplateCode(
            "fee_upcoming",
            "fee_due_soon",
            "Upcoming fee deadline",
            _FEE,
            "Fee due on {{due_date}}: {{fee_name}}",
            "Dear {{parent_name}},\n\n"
            "{{student_name}}'s {{fee_name}} is due on {{due_date}}. Amount outstanding: "
            "{{amount_due}}.\n\n"
            "Please pay at the college office before the due date." + _SIGN,
            featured=True,
        ),
        TemplateCode(
            "fee_due_today",
            "fee_due_soon",
            "Fee due today",
            _FEE,
            "Fee due today: {{fee_name}}",
            "Dear {{parent_name}},\n\n"
            "{{student_name}}'s {{fee_name}} is due today ({{due_date}}). Amount "
            "outstanding: {{amount_due}}." + _SIGN,
        ),
        TemplateCode(
            "fee_overdue",
            "fee_overdue",
            "Pending fee",
            (*_FEE, "days_overdue", "late_fee"),
            "Fee pending: {{fee_name}} for {{student_name}}",
            "Dear {{parent_name}},\n\n"
            "{{student_name}}'s {{fee_name}} was due on {{due_date}} and is {{days_overdue}} "
            "day(s) overdue. Amount outstanding: {{amount_due}} (late fee included: "
            "{{late_fee}}).\n\n"
            "Please pay at the college office as soon as possible." + _SIGN,
            featured=True,
            whatsapp=WhatsAppSuggestion(
                "educonnect_fee_pending",
                "Dear {{1}}, the {{2}} for {{3}} was due on {{4}}. Amount outstanding: {{5}}. "
                "Please pay at the college office. - {{6}} via EduConnect.",
                (
                    "parent_name",
                    "fee_name",
                    "student_name",
                    "due_date",
                    "amount_due",
                    "college_name",
                ),
            ),
        ),
        TemplateCode(
            "fee_payment_confirmation",
            "payment_recorded",
            "Payment recorded",
            ("fee_name", "amount_paid", "payment_method", "receipt_no", "amount_due"),
            GENERIC_SUBJECT,
            GENERIC_BODY,
        ),
        TemplateCode(
            "fee_balance_update",
            "payment_recorded",
            "Fee balance changed",
            ("fee_name", "amount_due"),
            GENERIC_SUBJECT,
            GENERIC_BODY,
        ),
        TemplateCode(
            "exam_result_published",
            "result_published",
            "Published examination results",
            _RESULT,
            "Result published: {{examination_name}}",
            "Dear {{recipient_name}},\n\n"
            "{{whose}} result for {{examination_name}} is published: {{result_summary}}.\n\n"
            "The subject-wise marks are in the EduConnect portal." + _SIGN,
            featured=True,
            whatsapp=WhatsAppSuggestion(
                "educonnect_result_published",
                "Dear {{1}}, the result of {{2}} for {{3}} is published: {{4}}. The "
                "subject-wise marks are in the EduConnect portal. - {{5}} via EduConnect.",
                (
                    "recipient_name",
                    "examination_name",
                    "student_name",
                    "result_summary",
                    "college_name",
                ),
            ),
        ),
        TemplateCode(
            "exam_result_revised",
            "result_published",
            "Revised examination result",
            _RESULT,
            GENERIC_SUBJECT,
            GENERIC_BODY,
            whatsapp=WhatsAppSuggestion(
                "educonnect_result_revised",
                "Dear {{1}}, the result of {{2}} for {{3}} has been revised after a correction "
                "of marks: {{4}}. The details are in the EduConnect portal. - {{5}} via "
                "EduConnect.",
                (
                    "recipient_name",
                    "examination_name",
                    "student_name",
                    "result_summary",
                    "college_name",
                ),
            ),
        ),
        TemplateCode(
            "form_assigned",
            "form_incomplete",
            "New form to fill in",
            _FORM,
            GENERIC_SUBJECT,
            GENERIC_BODY,
            whatsapp=WhatsAppSuggestion(
                "educonnect_form_assigned",
                'Dear {{1}}, a new form "{{2}}" for {{3}} is ready to fill in. Closing date: '
                "{{4}}. Please submit it in EduConnect. - {{5}} via EduConnect.",
                ("recipient_name", "form_title", "student_name", "due_date", "college_name"),
            ),
        ),
        TemplateCode(
            "form_incomplete",
            "form_incomplete",
            "Incomplete forms",
            _FORM,
            "Form not complete: {{form_title}}",
            "Dear {{recipient_name}},\n\n"
            '{{whose}} form "{{form_title}}" has not been completed yet. Closing date: '
            "{{due_date}}.\n\n"
            "Please fill it in and submit it in EduConnect." + _SIGN,
            featured=True,
            whatsapp=WhatsAppSuggestion(
                "educonnect_form_incomplete",
                'Dear {{1}}, the form "{{2}}" for {{3}} is not complete yet. Closing date: '
                "{{4}}. Please submit it in EduConnect. - {{5}} via EduConnect.",
                ("recipient_name", "form_title", "student_name", "due_date", "college_name"),
            ),
        ),
        TemplateCode(
            "form_reminder",
            "form_incomplete",
            "Form reminder sent by staff",
            _FORM,
            GENERIC_SUBJECT,
            GENERIC_BODY,
        ),
        TemplateCode(
            "form_overdue",
            "form_incomplete",
            "Overdue form",
            _FORM,
            "Overdue: {{form_title}}",
            "Dear {{recipient_name}},\n\n"
            '{{whose}} form "{{form_title}}" was due on {{due_date}} and has not been '
            "completed. It can still be submitted, marked late, until the college closes it."
            + _SIGN,
            whatsapp=WhatsAppSuggestion(
                "educonnect_form_overdue",
                'Dear {{1}}, the form "{{2}}" for {{3}} was due on {{4}} and is not complete. '
                "It can still be submitted, marked late. - {{5}} via EduConnect.",
                ("recipient_name", "form_title", "student_name", "due_date", "college_name"),
            ),
        ),
        TemplateCode(
            "form_resubmission_requested",
            "form_incomplete",
            "Form returned for correction",
            _FORM,
            GENERIC_SUBJECT,
            GENERIC_BODY,
            whatsapp=WhatsAppSuggestion(
                "educonnect_form_correction",
                'Dear {{1}}, the form "{{2}}" for {{3}} was returned for correction: {{4}}. '
                "Please submit it again in EduConnect. - {{5}} via EduConnect.",
                ("recipient_name", "form_title", "student_name", "review_remarks", "college_name"),
            ),
        ),
        TemplateCode(
            "form_reopened",
            "form_incomplete",
            "Form reopened",
            _FORM,
            GENERIC_SUBJECT,
            GENERIC_BODY,
        ),
        TemplateCode(
            "form_due",
            "form_deadline",
            "Deadline reminders",
            _FORM,
            "Closing soon: {{form_title}}",
            "Dear {{recipient_name}},\n\n"
            '{{whose}} form "{{form_title}}" closes on {{due_date}}.\n\n'
            "Please submit it in EduConnect before then." + _SIGN,
            featured=True,
        ),
        TemplateCode(
            "form_approved",
            "form_review",
            "Form approved",
            _FORM,
            GENERIC_SUBJECT,
            GENERIC_BODY,
        ),
        TemplateCode(
            "form_rejected",
            "form_review",
            "Form rejected",
            _FORM,
            GENERIC_SUBJECT,
            GENERIC_BODY,
        ),
        TemplateCode(
            "announcement_published",
            "announcement",
            "College announcements",
            _ANNOUNCEMENT,
            "{{announcement_kind}}: {{announcement_title}}",
            "{{message_body}}\n\nRead it in full, with any attachments, in EduConnect.",
            featured=True,
            whatsapp=WhatsAppSuggestion(
                "educonnect_announcement",
                "Dear {{1}}, {{2}} from {{3}}: {{4}}. Please open the EduConnect app or portal "
                "to read the full message from the college.",
                ("recipient_name", "announcement_kind", "college_name", "announcement_title"),
            ),
        ),
        TemplateCode(
            "academic_update",
            "academic_update",
            "Academic update",
            _ANNOUNCEMENT,
            "Academic update: {{announcement_title}}",
            "{{message_body}}\n\nRead it in full in EduConnect.",
            whatsapp=WhatsAppSuggestion(
                "educonnect_academic_update",
                "Dear {{1}}, academic update from {{2}}: {{3}}. Please open the EduConnect app "
                "or portal to read the full message from the college.",
                ("recipient_name", "college_name", "announcement_title"),
            ),
        ),
        TemplateCode(
            "event_reminder",
            "schedule_update",
            "Event reminder",
            _ANNOUNCEMENT,
            GENERIC_SUBJECT,
            GENERIC_BODY,
            whatsapp=WhatsAppSuggestion(
                "educonnect_event_reminder",
                "Reminder: {{1}} starts on {{2}} at {{3}}. Please plan to attend on time and "
                "check EduConnect for any changes. - {{4}} via EduConnect.",
                ("announcement_title", "event_date", "event_venue", "college_name"),
            ),
        ),
        TemplateCode(
            "schedule_updated",
            "schedule_update",
            "Event or schedule changed",
            _ANNOUNCEMENT,
            "Changed: {{announcement_title}}",
            "{{message_body}}",
            whatsapp=WhatsAppSuggestion(
                "educonnect_schedule_changed",
                "Dear {{1}}, {{2}} has changed: it is now on {{3}} at {{4}}. Please check "
                "EduConnect for the updated details. - {{5}} via EduConnect.",
                (
                    "recipient_name",
                    "announcement_title",
                    "event_date",
                    "event_venue",
                    "college_name",
                ),
            ),
        ),
        TemplateCode(
            "exam_timetable_changed",
            "schedule_update",
            "Examination timetable changed",
            ("examination_name", "subject_name", "exam_date", "exam_time", "venue"),
            "Timetable changed: {{examination_name}}",
            "Dear {{recipient_name}},\n\n"
            "The {{subject_name}} paper of {{examination_name}} is now on {{exam_date}}, "
            "{{exam_time}}, at {{venue}}." + _SIGN,
            whatsapp=WhatsAppSuggestion(
                "educonnect_exam_timetable",
                "Dear {{1}}, the {{2}} paper of {{3}} is now on {{4}}, {{5}}, at {{6}}. Please "
                "note the new date and time in your exam schedule. - {{7}} via EduConnect.",
                (
                    "recipient_name",
                    "subject_name",
                    "examination_name",
                    "exam_date",
                    "exam_time",
                    "venue",
                    "college_name",
                ),
            ),
        ),
        TemplateCode(
            "signup_approved",
            "account_decision",
            "Account approved",
            (),
            GENERIC_SUBJECT,
            GENERIC_BODY + "\n\nSign in at {{portal_url}}" + _SIGN,
        ),
        TemplateCode(
            "signup_rejected",
            "account_decision",
            "Application not approved",
            (),
            GENERIC_SUBJECT,
            GENERIC_BODY + _SIGN,
        ),
        TemplateCode(
            "signup_needs_info",
            "account_decision",
            "College needs more information",
            (),
            GENERIC_SUBJECT,
            GENERIC_BODY + _SIGN,
        ),
        TemplateCode(
            "link_approved",
            "account_decision",
            "Parent link approved",
            (),
            GENERIC_SUBJECT,
            GENERIC_BODY + "\n\n{{portal_url}}" + _SIGN,
        ),
        TemplateCode(
            "link_rejected",
            "account_decision",
            "Parent link not approved",
            (),
            GENERIC_SUBJECT,
            GENERIC_BODY + _SIGN,
        ),
        TemplateCode(
            "signup_received",
            "signup_received",
            "New sign-up to review",
            (),
            GENERIC_SUBJECT,
            GENERIC_BODY + "\n\n{{portal_url}}",
        ),
    )
}

# Templates codes produced before Phase 8 that have no catalogue entry fall back to a
# trigger by category, with the generic template.
_CATEGORY_TRIGGER = {
    "attendance": "attendance_shortage",
    "fee": "payment_recorded",
    "exam": "result_published",
    "form": "form_incomplete",
    "announcement": "announcement",
}


def template_for(code: str | None, category: str) -> TemplateCode:
    if code and code in TEMPLATES:
        return TEMPLATES[code]
    trigger = _CATEGORY_TRIGGER.get(category, "announcement")
    return TemplateCode(
        code or f"{category}_message",
        trigger,
        "Other message",
        (),
        GENERIC_SUBJECT,
        GENERIC_BODY,
    )


# Skip and cancel reasons shown in the delivery log.
REASONS: dict[str, str] = {
    "college_channel_off": "This channel is switched off for the college",
    "trigger_off": "Messages of this kind are switched off",
    "channel_off": "This channel is switched off for the trigger",
    "not_for_staff": "Staff do not receive this message by this channel",
    "routine_priority": "WhatsApp is used only for important and urgent messages of this kind",
    "duplicate": "The same message about the same matter already went to this address",
    "provider_disabled": "The provider for this channel is not configured",
    "no_contact": "No email address or WhatsApp number on record",
    "contact_invalid": "The contact failed before (bounce or unknown number); the office "
    "must correct it",
    "opted_out": "The person opted out of these messages",
    "no_consent": "No recorded WhatsApp consent for this number",
    "template_not_approved": "No WhatsApp template approved at Meta for this message",
    "not_for_students": "Students do not receive this message by this channel",
    "contact_changed": "The email address or number changed after the message was prepared",
    "no_longer_needed": "No longer needed when it was due (paid, submitted or closed)",
    "announcement_withdrawn": "The announcement was archived, expired or withdrawn",
    "manual_cancel": "Cancelled by an administrator",
    "no_device": "The person signed out of the mobile app on every device",
}
