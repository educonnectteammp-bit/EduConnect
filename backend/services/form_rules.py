"""Form rules without database access (ADR-030): field and document definitions, answer
validation and the submission window. Every screen and endpoint uses these, so the
rules are written once and unit-tested directly.

Definitions
    fields: [{key, label, type, required, help?, options?, max_length?, min?, max?}]
        type: text | textarea | number | date | select | checkbox | email | phone
        A required checkbox must be ticked (consent and declarations).
    required_documents: [{key, label, required, help?}]
        Each is one PDF, JPG or PNG file.

Submission window (register §8: late submissions are accepted and marked late)
    draft / archived / deleted          nothing can be submitted
    published, before opens_at          not open yet
    published, after due_at             accepted, marked late
    closed                              only with an administrator's reopen for that
                                        student (reopened_until in the future)
    The assignment must be pending, submitted (not yet reviewed: the new version
    replaces it) or resubmission_requested. Approved and rejected are final unless an
    administrator reopens them.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from utils.validation import Errors

# "radio" is a choice shown as round buttons (spec S-48); file questions are the form's
# required documents (A-203).
FIELD_TYPES = (
    "text",
    "textarea",
    "number",
    "date",
    "select",
    "radio",
    "checkbox",
    "email",
    "phone",
)
CHOICE_TYPES = ("select", "radio")
FORM_TYPES = ("document_upload", "information", "consent", "survey")
KEY_PATTERN = re.compile(r"^[a-z][a-z0-9_]{0,49}$")
MAX_FIELDS = 30
MAX_DOCUMENTS = 10
OPEN_STATUSES = ("pending", "submitted", "resubmission_requested")
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PHONE_PATTERN = re.compile(r"^\+?[0-9 ()-]{7,20}$")


def _text(value: Any, max_length: int) -> str | None:
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value if 0 < len(value) <= max_length else None


def _key(raw: Any, label: Any) -> str | None:
    if isinstance(raw, str) and raw:
        return raw if KEY_PATTERN.match(raw) else None
    if isinstance(label, str):
        derived = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_")[:50]
        if derived and not derived[0].isalpha():
            derived = f"f_{derived}"[:50]
        return derived if derived and KEY_PATTERN.match(derived) else None
    return None


def validate_fields(raw: Any, errors: Errors, field: str = "fields") -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        errors.add(field, "Must be a list of questions.")
        return []
    if len(raw) > MAX_FIELDS:
        errors.add(field, f"A form can have at most {MAX_FIELDS} questions.")
        return []
    out: list[dict[str, Any]] = []
    keys: set[str] = set()
    for index, item in enumerate(raw, start=1):
        where = f"Question {index}"
        if not isinstance(item, dict):
            errors.add(field, f"{where} is not valid.")
            return []
        label = _text(item.get("label"), 200)
        if label is None:
            errors.add(field, f"{where} needs a label of up to 200 characters.")
            return []
        kind = item.get("type")
        if kind not in FIELD_TYPES:
            errors.add(field, f"{where} needs a valid answer type.")
            return []
        key = _key(item.get("key"), label)
        if key is None or key in keys:
            errors.add(field, f"{where} needs a unique key (lowercase letters, digits, _).")
            return []
        keys.add(key)
        clean: dict[str, Any] = {
            "key": key,
            "label": label,
            "type": kind,
            "required": bool(item.get("required", False)),
        }
        help_text = item.get("help")
        if help_text not in (None, ""):
            help_clean = _text(help_text, 300)
            if help_clean is None:
                errors.add(field, f"{where}: the help text is limited to 300 characters.")
                return []
            clean["help"] = help_clean
        if kind in CHOICE_TYPES:
            options = item.get("options")
            if (
                not isinstance(options, list)
                or not 2 <= len(options) <= 30
                or any(_text(o, 100) is None for o in options)
                or len({str(o).strip() for o in options}) != len(options)
            ):
                errors.add(field, f"{where} needs 2 to 30 different options.")
                return []
            clean["options"] = [str(o).strip() for o in options]
        if kind in ("text", "textarea"):
            limit = item.get("max_length")
            ceiling = 500 if kind == "text" else 4000
            if limit in (None, ""):
                clean["max_length"] = ceiling
            elif isinstance(limit, int) and not isinstance(limit, bool) and 1 <= limit <= ceiling:
                clean["max_length"] = limit
            else:
                errors.add(field, f"{where}: the length limit must be 1 to {ceiling}.")
                return []
        if kind == "number":
            for bound in ("min", "max"):
                value = item.get(bound)
                if value in (None, ""):
                    continue
                try:
                    clean[bound] = float(Decimal(str(value)))
                except InvalidOperation:
                    errors.add(field, f"{where}: {bound} must be a number.")
                    return []
            if "min" in clean and "max" in clean and clean["min"] > clean["max"]:
                errors.add(field, f"{where}: min cannot be more than max.")
                return []
        out.append(clean)
    return out


def validate_documents(
    raw: Any, errors: Errors, field: str = "required_documents"
) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        errors.add(field, "Must be a list of documents.")
        return []
    if len(raw) > MAX_DOCUMENTS:
        errors.add(field, f"A form can ask for at most {MAX_DOCUMENTS} documents.")
        return []
    out: list[dict[str, Any]] = []
    keys: set[str] = set()
    for index, item in enumerate(raw, start=1):
        where = f"Document {index}"
        if not isinstance(item, dict):
            errors.add(field, f"{where} is not valid.")
            return []
        label = _text(item.get("label"), 200)
        if label is None:
            errors.add(field, f"{where} needs a name of up to 200 characters.")
            return []
        key = _key(item.get("key"), label)
        if key is None or key in keys:
            errors.add(field, f"{where} needs a unique key (lowercase letters, digits, _).")
            return []
        keys.add(key)
        clean = {"key": key, "label": label, "required": bool(item.get("required", True))}
        help_text = item.get("help")
        if help_text not in (None, ""):
            help_clean = _text(help_text, 300)
            if help_clean is None:
                errors.add(field, f"{where}: the help text is limited to 300 characters.")
                return []
            clean["help"] = help_clean
        out.append(clean)
    return out


def validate_draft(fields: list[dict[str, Any]], raw: Any) -> tuple[dict[str, Any], Errors]:
    """A draft (S-49): nothing is required yet, but each answer given must be valid. A
    ticked box is kept; an unticked one is left out so a draft stays small."""
    optional = [{**spec, "required": False} for spec in fields]
    clean, errors = validate_response(optional, raw)
    return {k: v for k, v in clean.items() if v is not False}, errors


def display_status(assignment: dict[str, Any]) -> str:
    """The spec's status words (S-50, A-203): not_started, draft, submitted, under_review,
    approved, rejected, changes_requested."""
    status = assignment["status"]
    if status == "pending":
        return "draft" if assignment.get("draft_saved_at") else "not_started"
    if status == "submitted":
        return "under_review" if assignment.get("review_started_at") else "submitted"
    if status == "resubmission_requested":
        return "changes_requested"
    return str(status)


def validate_response(fields: list[dict[str, Any]], raw: Any) -> tuple[dict[str, Any], Errors]:
    """Clean answers keyed by field key; errors are keyed `response.<key>`."""
    errors = Errors()
    answers = raw if isinstance(raw, dict) else {}
    if raw is not None and not isinstance(raw, dict):
        errors.add("response", "The answers are not valid.")
    clean: dict[str, Any] = {}
    for spec in fields:
        key = spec["key"]
        name = f"response.{key}"
        value = answers.get(key)
        kind = spec["type"]
        blank = value is None or (isinstance(value, str) and not value.strip())
        if kind == "checkbox":
            if value not in (None, True, False):
                errors.add(name, "Must be ticked or not.")
                continue
            ticked = value is True
            if spec["required"] and not ticked:
                errors.add(name, "Tick this box to continue.")
                continue
            clean[key] = ticked
            continue
        if blank:
            if spec["required"]:
                errors.add(name, "This answer is required.")
            continue
        if kind in ("text", "textarea", *CHOICE_TYPES, "email", "phone", "date") and not isinstance(
            value, str
        ):
            errors.add(name, "Must be text.")
            continue
        if kind in ("text", "textarea"):
            text = value.strip()
            if len(text) > spec.get("max_length", 500):
                errors.add(name, f"Use at most {spec.get('max_length', 500)} characters.")
                continue
            clean[key] = text
        elif kind in CHOICE_TYPES:
            if value.strip() not in spec.get("options", []):
                errors.add(name, "Choose one of the options.")
                continue
            clean[key] = value.strip()
        elif kind == "email":
            if not EMAIL_PATTERN.match(value.strip()) or len(value) > 254:
                errors.add(name, "Enter a valid email address.")
                continue
            clean[key] = value.strip().lower()
        elif kind == "phone":
            if not PHONE_PATTERN.match(value.strip()):
                errors.add(name, "Enter a valid phone number.")
                continue
            clean[key] = value.strip()
        elif kind == "date":
            try:
                clean[key] = date.fromisoformat(value.strip()).isoformat()
            except ValueError:
                errors.add(name, "Enter a date as YYYY-MM-DD.")
                continue
        elif kind == "number":
            if isinstance(value, bool):
                errors.add(name, "Must be a number.")
                continue
            try:
                number = Decimal(str(value).strip())
            except InvalidOperation:
                errors.add(name, "Must be a number.")
                continue
            if not number.is_finite():
                errors.add(name, "Must be a number.")
                continue
            if "min" in spec and number < Decimal(str(spec["min"])):
                errors.add(name, f"Must be {spec['min']:g} or more.")
                continue
            if "max" in spec and number > Decimal(str(spec["max"])):
                errors.add(name, f"Must be {spec['max']:g} or less.")
                continue
            clean[key] = float(number)
    return clean, errors


@dataclass(frozen=True)
class Window:
    allowed: bool
    late: bool
    reason: str | None  # why not, in words a family can act on


def submission_window(form: dict[str, Any], assignment: dict[str, Any], now: datetime) -> Window:
    status = form["status"]
    reopened_until = assignment.get("reopened_until")
    reopened = reopened_until is not None and reopened_until > now
    due = form.get("due_at")
    late = due is not None and now > due
    if form.get("deleted_at") is not None or status in ("draft", "archived"):
        return Window(False, late, "This form is no longer available.")
    if assignment["status"] not in OPEN_STATUSES and not (
        reopened and assignment["status"] in ("approved", "rejected")
    ):
        if assignment["status"] == "approved":
            return Window(False, late, "This form has been approved.")
        return Window(False, late, "This submission was rejected and cannot be sent again.")
    if status == "closed" and not reopened:
        return Window(False, late, "The college has closed this form. Contact the office.")
    if assignment["status"] == "submitted" and assignment.get("review_started_at") is not None:
        return Window(
            False,
            late,
            "The college is reviewing this form. You can change it if they ask for changes.",
        )
    opens = form.get("opens_at")
    if status == "published" and opens is not None and now < opens and not reopened:
        return Window(False, False, "This form is not open yet.")
    return Window(True, late, None)
