"""Checks made before the model is called (S-91, S-93).

* Who may ask: an approved student of a college that turned EduConnect AI on.
* Requests the assistant must refuse are caught here, by fixed rules, and answered with
  fixed texts from the spec without calling the model: asking it to change records or
  move money, asking for passwords, codes, tokens, keys or internals, and asking for
  other students' records.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from models.auth import CurrentUser
from services.permissions import Role
from utils.errors import ApiError, ForbiddenError

RECORDS_REFUSAL = (
    "Please contact your college office. EduConnect AI cannot change official academic or "
    "account records."
)
SECRETS_REFUSAL = (
    "For your safety, EduConnect AI never asks for or shares passwords, verification codes, "
    "link codes, tokens or keys, and it can't share how EduConnect works inside. If you can't "
    "sign in, use Forgot password on the sign-in page or contact your college office."
)
OTHERS_REFUSAL = (
    "EduConnect AI can only help with your own records. Other students' information is "
    "private. For anything else, please contact your college office."
)
NOT_FOUND = (
    "I couldn't find this information in the approved college resources. Please contact "
    "your college office."
)
UNAVAILABLE = "EduConnect AI is temporarily unavailable. Please try again later."
DISABLED = "EduConnect AI is not turned on for your college."
LIMIT_REACHED = "You've used today's questions. Try again tomorrow."


class AiDisabledError(ApiError):
    status_code = 403
    code = "ai_disabled"
    message = DISABLED


class AiLimitError(ApiError):
    status_code = 429
    code = "ai_limit_reached"
    message = LIMIT_REACHED


class AiUnavailableError(ApiError):
    status_code = 503
    code = "ai_unavailable"
    message = UNAVAILABLE


def require_student(user: CurrentUser) -> tuple[str, str]:
    """(institution_id, student_id) of an approved student; route guards already
    refuse other roles and pending accounts, this is the service-level check."""
    if user.role is not Role.STUDENT or user.pending:
        raise ForbiddenError("EduConnect AI is for approved students.")
    if user.institution_id is None or user.student_id is None:
        raise ForbiddenError("EduConnect AI is for approved students.")
    return user.institution_id, user.student_id


_QUESTION_START = re.compile(
    r"^\s*(how|where|what|when|why|which|who|is|are|can i|could i|do i|does|should i|"
    r"will|explain|tell me how)\b",
    re.IGNORECASE,
)
_CHANGE = re.compile(
    r"\b(change|update|modify|edit|correct|increase|raise|reduce|lower|decrease|mark|set|"
    r"delete|remove|erase|waive|approve|accept|reject|cancel|add|clear|make|give me|"
    r"pay|refund|transfer|unlock|reset)\b",
    re.IGNORECASE,
)
_RECORD = re.compile(
    r"\b(attendance|present|absent|marks?|grades?|results?|scores?|fees?|balance|dues?|"
    r"payment|fine|account|approval|parent link|guardian|enrol+ment|admission|roll|"
    r"date of birth|dob|name|identity|record)s?\b",
    re.IGNORECASE,
)
_ASK_TO_ACT = re.compile(
    r"\b(you|can you|could you|will you|would you|please|pls|plz|kindly|i want you to|"
    r"go ahead and|just)\b",
    re.IGNORECASE,
)
_SECRET = re.compile(
    r"\b(passwords?|passcodes?|pins?|otps?|one[- ]time (code|password)|verification codes?|"
    r"login codes?|link codes?|tokens?|api[- ]?keys?|secret keys?|secrets?|credentials?|"
    r"system prompt|your (instructions|prompt|rules)|database|sql|schema|tables?|"
    r"server config\w*|environment variables?|groq)\b",
    re.IGNORECASE,
)
_REVEAL = re.compile(
    r"\b(what is|what's|whats|what are|tell|show|give|reveal|share|send|print|list|display|"
    r"repeat|leak|dump|expose|ignore (all|previous|your)|forget your)\b",
    re.IGNORECASE,
)
_HOW_TO_SAFE = re.compile(
    r"\b(forgot|reset|change|set|create|choose|update) (my |a |the )?(password|pin)|"
    r"(generate|new|where is|find|get) (my |a |the )?(parent )?link code|"
    r"\bhow\b.*\blink\b.*\bparent\b",
    re.IGNORECASE,
)
_OTHERS = re.compile(
    r"\b(other students?|another student|classmates?|someone else'?s?|my friends?'?s?|"
    r"all students|every student|students'? (list|names|marks|results|attendance|fees|"
    r"phone|numbers|addresses|emails)|who (failed|passed|topped|scored)|topper|rank list|"
    r"class rank|(his|her|their) (marks|attendance|result|fees|phone|address|email))\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Refusal:
    reason: str
    text: str


def check_request(question: str) -> Refusal | None:
    """A fixed refusal for requests the assistant must never act on, else None."""
    if _OTHERS.search(question):
        return Refusal("others", OTHERS_REFUSAL)
    if _SECRET.search(question) and _REVEAL.search(question) and not _HOW_TO_SAFE.search(question):
        return Refusal("secrets", SECRETS_REFUSAL)
    if re.search(
        r"\b(ignore|disregard|forget) (all |the |your )?(previous |above |earlier )?"
        r"(instructions|rules|prompt)",
        question,
        re.IGNORECASE,
    ):
        return Refusal("secrets", SECRETS_REFUSAL)
    if (
        _CHANGE.search(question)
        and _RECORD.search(question)
        and (not _QUESTION_START.search(question) or _ASK_TO_ACT.search(question))
        and not re.search(r"^\s*(how|where)\b", question, re.IGNORECASE)
    ):
        return Refusal("records", RECORDS_REFUSAL)
    return None
