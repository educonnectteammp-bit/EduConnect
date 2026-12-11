"""Small request-validation helpers. Errors are collected per field and raised as one
422 ValidationError whose details map field -> list of messages."""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Any

from flask import request

from utils.errors import NotFoundError, ValidationError

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PASSWORD_MIN_LENGTH = 10
PASSWORD_MAX_LENGTH = 128


class Errors:
    def __init__(self) -> None:
        self.fields: dict[str, list[str]] = {}

    def add(self, field: str, message: str) -> None:
        self.fields.setdefault(field, []).append(message)

    def raise_if_any(self) -> None:
        if self.fields:
            raise ValidationError(details=self.fields)


def present(value: str | None) -> str:
    """Narrow a field that Errors.raise_if_any() has already proven present."""
    if value is None:
        raise ValidationError()
    return value


def json_body() -> dict[str, Any]:
    body = request.get_json(silent=True)
    if body is None:
        return {}
    if not isinstance(body, dict):
        raise ValidationError("The request body must be a JSON object.")
    return body


def string_field(
    body: dict[str, Any],
    name: str,
    errors: Errors,
    *,
    required: bool = True,
    max_length: int = 500,
    strip: bool = True,
) -> str | None:
    value = body.get(name)
    if value is None or (isinstance(value, str) and not value.strip()):
        if required:
            errors.add(name, "This field is required.")
        return None
    if not isinstance(value, str):
        errors.add(name, "Must be text.")
        return None
    if len(value) > max_length:
        errors.add(name, f"Must be at most {max_length} characters.")
        return None
    return value.strip() if strip else value


def email_field(body: dict[str, Any], name: str, errors: Errors) -> str | None:
    value = string_field(body, name, errors, max_length=254)
    if value is None:
        return None
    if not EMAIL_PATTERN.match(value):
        errors.add(name, "Enter a valid email address.")
        return None
    return value.lower()


def choice_field(
    body: dict[str, Any],
    name: str,
    choices: tuple[str, ...],
    errors: Errors,
    *,
    default: str | None = None,
) -> str | None:
    value = body.get(name, default)
    if value is None:
        errors.add(name, "This field is required.")
        return None
    if value not in choices:
        errors.add(name, f"Must be one of: {', '.join(choices)}.")
        return None
    return str(value)


def check_new_password(password: str | None, name: str, errors: Errors) -> None:
    """EduConnect password policy (Supabase may enforce additional rules)."""
    if password is None:
        return
    if len(password) < PASSWORD_MIN_LENGTH:
        errors.add(name, f"Use at least {PASSWORD_MIN_LENGTH} characters.")
    if len(password) > PASSWORD_MAX_LENGTH:
        errors.add(name, f"Use at most {PASSWORD_MAX_LENGTH} characters.")
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        errors.add(name, "Include at least one letter and one number.")


def uuid_param(value: str) -> str:
    """Path ids that are not UUIDs can never match a record: answer 404, not 500."""
    try:
        return str(uuid.UUID(value))
    except ValueError as exc:
        raise NotFoundError() from exc


def pagination() -> tuple[int, int]:
    """?page= (1-based) and ?page_size= (1..100, default 25)."""
    errors = Errors()
    page, size = 1, 25
    try:
        page = int(request.args.get("page", 1))
        size = int(request.args.get("page_size", 25))
    except ValueError:
        errors.add("page", "page and page_size must be whole numbers.")
    if page < 1:
        errors.add("page", "Must be 1 or more.")
    if not 1 <= size <= 100:
        errors.add("page_size", "Must be between 1 and 100.")
    errors.raise_if_any()
    return page, size


# ------------------------------------------------------------ typed body fields
# Each helper returns the cleaned value, None when the field is absent/blank (and
# not required), and records a message in `errors` when the value is invalid.
# `_MISSING` lets PATCH handlers tell "not sent" apart from "sent as null".

CODE_PATTERN = re.compile(r"^[A-Z0-9_-]{1,20}$")
IDENTIFIER_PATTERN = re.compile(r"^[A-Za-z0-9/_-]{1,30}$")
E164_PATTERN = re.compile(r"^\+[1-9][0-9]{7,14}$")


def _blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _required(errors: Errors, name: str, required: bool) -> None:
    if required:
        errors.add(name, "This field is required.")


def int_field(
    body: dict[str, Any],
    name: str,
    errors: Errors,
    *,
    required: bool = True,
    minimum: int | None = None,
    maximum: int | None = None,
) -> int | None:
    value = body.get(name)
    if _blank(value):
        _required(errors, name, required)
        return None
    if isinstance(value, bool):
        errors.add(name, "Must be a whole number.")
        return None
    try:
        number = int(str(value).strip())
    except ValueError:
        errors.add(name, "Must be a whole number.")
        return None
    if minimum is not None and number < minimum:
        errors.add(name, f"Must be {minimum} or more.")
        return None
    if maximum is not None and number > maximum:
        errors.add(name, f"Must be {maximum} or less.")
        return None
    return number


def decimal_field(
    body: dict[str, Any],
    name: str,
    errors: Errors,
    *,
    required: bool = True,
    minimum: float | None = None,
    maximum: float | None = None,
) -> float | None:
    value = body.get(name)
    if _blank(value):
        _required(errors, name, required)
        return None
    try:
        number = float(str(value).strip())
    except ValueError:
        errors.add(name, "Must be a number.")
        return None
    if minimum is not None and number < minimum:
        errors.add(name, f"Must be {minimum:g} or more.")
        return None
    if maximum is not None and number > maximum:
        errors.add(name, f"Must be {maximum:g} or less.")
        return None
    return number


def date_field(
    body: dict[str, Any], name: str, errors: Errors, *, required: bool = True
) -> str | None:
    """ISO date (YYYY-MM-DD)."""
    from datetime import date

    value = body.get(name)
    if _blank(value):
        _required(errors, name, required)
        return None
    try:
        return date.fromisoformat(str(value).strip()).isoformat()
    except ValueError:
        errors.add(name, "Enter a date as YYYY-MM-DD.")
        return None


def bool_field(body: dict[str, Any], name: str, errors: Errors, *, default: bool) -> bool:
    value = body.get(name, default)
    if value is None:
        return default
    if not isinstance(value, bool):
        errors.add(name, "Must be true or false.")
        return default
    return value


def uuid_field(
    body: dict[str, Any], name: str, errors: Errors, *, required: bool = True
) -> str | None:
    value = body.get(name)
    if _blank(value):
        _required(errors, name, required)
        return None
    try:
        return str(uuid.UUID(str(value)))
    except ValueError:
        errors.add(name, "Choose a valid option.")
        return None


def code_field(
    body: dict[str, Any],
    name: str,
    errors: Errors,
    *,
    required: bool = True,
    pattern: re.Pattern[str] = CODE_PATTERN,
    max_length: int = 20,
) -> str | None:
    """Short codes are stored upper-case: letters, digits, '-' and '_'."""
    value = string_field(body, name, errors, required=required, max_length=max_length)
    if value is None:
        return None
    value = value.upper()
    if not pattern.match(value):
        errors.add(name, "Use capital letters, digits, '-' or '_' only.")
        return None
    return value


def identifier_field(
    body: dict[str, Any], name: str, errors: Errors, *, required: bool = True
) -> str | None:
    """Enrollment / employee numbers: letters, digits, '/', '-' and '_' (max 30)."""
    value = string_field(body, name, errors, required=required, max_length=30)
    if value is None:
        return None
    if not IDENTIFIER_PATTERN.match(value):
        errors.add(name, "Use letters, digits, '/', '-' or '_' only.")
        return None
    return value


def normalise_phone(raw: str, default_country_code: str = "91") -> str | None:
    """Phone numbers are stored in E.164. A bare 10-digit number gets the default
    country code (India, +91; ambiguity A-43). Returns None when it cannot be valid."""
    cleaned = re.sub(r"[\s().-]", "", raw)
    if cleaned.startswith("00"):
        cleaned = "+" + cleaned[2:]
    if re.fullmatch(r"0?[6-9][0-9]{9}", cleaned):
        cleaned = f"+{default_country_code}{cleaned[-10:]}"
    return cleaned if E164_PATTERN.match(cleaned) else None


def phone_field(
    body: dict[str, Any], name: str, errors: Errors, *, required: bool = True
) -> str | None:
    value = string_field(body, name, errors, required=required, max_length=30)
    if value is None:
        return None
    phone = normalise_phone(value)
    if phone is None:
        errors.add(name, "Enter a 10-digit mobile number or a number starting with +.")
    return phone


def optional_email_field(body: dict[str, Any], name: str, errors: Errors) -> str | None:
    if _blank(body.get(name)):
        return None
    return email_field(body, name, errors)


def datetime_field(
    body: dict[str, Any],
    name: str,
    errors: Errors,
    *,
    required: bool = True,
    zone: Any = None,
) -> datetime | None:
    """ISO date-time. With no offset it is read in `zone` (the college's time zone)."""
    value = body.get(name)
    if _blank(value):
        _required(errors, name, required)
        return None
    if not isinstance(value, str):
        errors.add(name, "Enter a date and time.")
        return None
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        errors.add(name, "Enter a date and time as YYYY-MM-DDTHH:MM.")
        return None
    if parsed.tzinfo is None:
        if zone is None:
            errors.add(name, "Include the time zone.")
            return None
        parsed = parsed.replace(tzinfo=zone)
    return parsed
