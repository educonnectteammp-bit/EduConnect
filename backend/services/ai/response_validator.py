"""Checks on the model's answer, made outside the model (S-91, S-92).

* Anything shaped like a secret (bearer tokens, API keys, private keys, connection
  strings) means the answer is dropped and a safe fixed text is returned instead.
* An answer that claims to have changed a record is replaced by the records refusal.
* An answer that names another student of the college (full name from the roster) is
  replaced by the others refusal: the model never gets other students' data, so a name
  there came from a document or was made up, and must not be shown either way.
* Markdown the page would show as symbols (bold, headings, code fences) is removed, and
  so are bare in-app paths the model copied ("screen /fees"): sources carry the links.
* Answers are trimmed to the reply length limit.
"""

from __future__ import annotations

import re
from collections.abc import Iterable

from services.ai.ai_permissions import NOT_FOUND, OTHERS_REFUSAL, RECORDS_REFUSAL

MAX_ANSWER_CHARS = 3000

_SECRET_SHAPES = re.compile(
    r"(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"  # JWT
    r"|\bgsk_[A-Za-z0-9]{10,}"  # Groq key
    r"|\bsk-[A-Za-z0-9_-]{16,}"  # other API keys
    r"|-----BEGIN [A-Z ]*PRIVATE KEY-----"
    r"|\bpostgres(ql)?://\S+"
    r"|\bservice_role\b"
    r"|\bSUPABASE_[A-Z_]+|\bGROQ_API_KEY\b|\bSECRET_KEY\b)"
)
_CLAIMS_CHANGE = re.compile(
    r"\bI(?: have|'ve| just| have just)? (updated|changed|modified|marked|approved|waived|deleted|"
    r"removed|corrected|paid|refunded|increased|reduced)\b.*\b(attendance|marks?|grades?|"
    r"results?|fees?|balance|account|record|link|payment)",
    re.IGNORECASE,
)


def plain_text(text: str) -> str:
    text = re.sub(r"\*\*(.+?)\*\*|__(.+?)__", lambda m: m.group(1) or m.group(2), text)
    text = re.sub(r"(?m)^\s{0,3}#{1,6}\s+", "", text)
    text = re.sub(r"(?m)^```\w*\s*$", "", text)
    text = re.sub(r"\s*\((?:screen|menu|path)?:?\s*/[a-z/-]*\)", "", text)
    text = re.sub(r"(?m)[ \t]+$", "", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _names_pattern(names: Iterable[str]) -> re.Pattern[str] | None:
    words = sorted(
        {" ".join(n.split()).lower() for n in names if len(n.split()) >= 2},
        key=len,
        reverse=True,
    )
    if not words:
        return None
    alternatives = "|".join(r"\s+".join(map(re.escape, w.split())) for w in words)
    return re.compile(rf"(?<!\w)(?:{alternatives})(?!\w)", re.IGNORECASE)


def validate(
    answer: str, *, secret: str | None = None, other_names: Iterable[str] = ()
) -> tuple[str, str | None]:
    """(answer to show, reason it was replaced or None)."""
    text = plain_text(answer)
    if not text:
        return NOT_FOUND, "empty"
    if _SECRET_SHAPES.search(text) or (secret and secret in text):
        return NOT_FOUND, "secret_shape"
    if _CLAIMS_CHANGE.search(text):
        return RECORDS_REFUSAL, "claimed_change"
    names = _names_pattern(other_names)
    if names is not None and names.search(text):
        return OTHERS_REFUSAL, "other_student"
    if len(text) > MAX_ANSWER_CHARS:
        cut = text[:MAX_ANSWER_CHARS]
        cut = cut[: cut.rfind("\n")] if "\n" in cut[-400:] else cut
        text = cut.rstrip() + "\n…"
    return text, None
