"""Template validation and rendering (ADR-037).

Placeholders are written {{variable_name}}. Only the variables listed for a template code
may be used; saving a template with an unknown placeholder is refused, so a typo never
reaches a parent as "{{studnet_name}}". A variable without a value renders as empty text
(WhatsApp parameters, which Meta refuses when empty, become "-").

Email: the subject is one plain line; the body is plain text that is escaped and laid
out as simple HTML (paragraphs, line breaks, a button to the portal), with the same text
as the plain-text part. Editors never write HTML, so a template cannot inject markup or
scripts into an email.

WhatsApp: the message text is fixed by the template approved at Meta; EduConnect sends
the template name, its language and the positional parameters, cleaned to Meta's rules
(no new lines or tabs, no more than four spaces in a row).
"""

from __future__ import annotations

import html
import re
from dataclasses import dataclass
from typing import Any

PLACEHOLDER = re.compile(r"\{\{\s*([A-Za-z0-9_]+)\s*\}\}")
_STRAY_BRACES = re.compile(r"\{\{|\}\}")
MAX_SUBJECT = 200
MAX_BODY = 5000
MAX_WHATSAPP_PARAM = 1000


def placeholders(text: str) -> list[str]:
    return PLACEHOLDER.findall(text or "")


def unknown_placeholders(text: str, allowed: tuple[str, ...] | list[str]) -> list[str]:
    allowed_set = set(allowed)
    return sorted({name for name in placeholders(text) if name not in allowed_set})


def malformed(text: str) -> bool:
    """True when {{ or }} is left over after removing well-formed placeholders."""
    return bool(_STRAY_BRACES.search(PLACEHOLDER.sub("", text or "")))


def _value(variables: dict[str, Any], name: str) -> str:
    value = variables.get(name)
    return "" if value is None else str(value)


def render_text(text: str, variables: dict[str, Any]) -> str:
    return PLACEHOLDER.sub(lambda m: _value(variables, m.group(1)), text or "")


def render_subject(text: str, variables: dict[str, Any]) -> str:
    subject = " ".join(render_text(text, variables).split())  # one line: no header injection
    return subject[:MAX_SUBJECT] or "Message from your college"


@dataclass(frozen=True)
class RenderedEmail:
    subject: str
    text: str
    html: str


def _paragraphs(text: str) -> str:
    blocks = [b.strip("\n") for b in re.split(r"\n\s*\n", text.strip()) if b.strip()]
    return "".join(
        '<p style="margin:0 0 14px;line-height:1.5">'
        + "<br>".join(html.escape(line) for line in block.split("\n"))
        + "</p>"
        for block in blocks
    )


def render_email(subject: str, body: str, variables: dict[str, Any]) -> RenderedEmail:
    rendered_subject = render_subject(subject, variables)
    text = render_text(body, variables).strip()[: MAX_BODY * 3]
    college = html.escape(_value(variables, "college_name") or "EduConnect")
    portal = _value(variables, "portal_url")
    button = (
        f'<p style="margin:20px 0"><a href="{html.escape(portal, quote=True)}" '
        'style="background:#7a1f1f;color:#ffffff;padding:10px 18px;border-radius:6px;'
        'text-decoration:none;display:inline-block">Open EduConnect</a></p>'
        if portal.startswith("https://") or portal.startswith("http://localhost")
        else ""
    )
    document = (
        '<!doctype html><html><head><meta charset="utf-8">'
        f"<title>{html.escape(rendered_subject)}</title></head>"
        '<body style="margin:0;background:#f6f4f1;font-family:Arial,Helvetica,sans-serif;'
        'color:#1f1f1f">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">'
        '<tr><td align="center" style="padding:24px 12px">'
        '<table role="presentation" width="600" cellpadding="0" cellspacing="0" '
        'style="max-width:600px;background:#ffffff;border:1px solid #e5e0d8;border-radius:8px">'
        f'<tr><td style="padding:18px 24px;border-bottom:3px solid #7a1f1f;font-weight:bold;'
        f'font-size:16px">{college}</td></tr>'
        f'<tr><td style="padding:24px;font-size:15px">{_paragraphs(text)}{button}</td></tr>'
        '<tr><td style="padding:16px 24px;border-top:1px solid #e5e0d8;font-size:12px;'
        'color:#6b6b6b">You receive this because you are registered with '
        f"{college} on EduConnect. To choose which emails you receive, sign in and open "
        "Account, then Messages and consent.</td></tr>"
        "</table></td></tr></table></body></html>"
    )
    footer = (
        f"\n\n--\nYou receive this because you are registered with "
        f"{_value(variables, 'college_name') or 'your college'} on EduConnect."
    )
    return RenderedEmail(rendered_subject, text + footer, document)


def whatsapp_parameter(value: Any) -> str:
    text = "" if value is None else str(value)
    text = re.sub(r"[\r\n\t]+", " ", text)
    text = re.sub(r" {5,}", "    ", text).strip()
    if not text:
        return "-"
    return text[:MAX_WHATSAPP_PARAM]


def render_whatsapp(
    name: str, language: str, parameters: list[str] | tuple[str, ...], variables: dict[str, Any]
) -> dict[str, Any]:
    values = [whatsapp_parameter(variables.get(p)) for p in parameters]
    return {"template": name, "language": language, "parameters": values, "names": list(parameters)}


def whatsapp_preview(body: str, values: list[str]) -> str:
    """The approved text with {{1}}, {{2}} ... filled in, for the delivery log."""
    return re.sub(
        r"\{\{\s*(\d+)\s*\}\}",
        lambda m: values[int(m.group(1)) - 1] if 0 < int(m.group(1)) <= len(values) else "",
        body or "",
    )
