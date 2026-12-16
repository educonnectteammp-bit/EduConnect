"""Groq chat completions, called from the backend only (S-81).

Groq's API is OpenAI-compatible: POST {GROQ_BASE_URL}/chat/completions with a bearer
key. The key comes from the server environment and never leaves this module: it is not
logged, not returned and not put in error messages.

Transient failures (timeouts, connection errors, 429 and 5xx) are retried twice with a
short back-off; anything else, or a third failure, raises AiProviderError, which the API
turns into 503 ``ai_unavailable`` (S-94).
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from typing import Any, Protocol

import httpx

from config import Settings

log = logging.getLogger(__name__)

RETRY_STATUSES = frozenset({408, 409, 429, 500, 502, 503, 504})
MAX_ATTEMPTS = 3


class AiProviderError(Exception):
    """The model could not answer (not set up, down, or refused the request)."""


@dataclass(frozen=True)
class Completion:
    text: str
    tokens_in: int
    tokens_out: int


class ChatClient(Protocol):
    def complete(
        self, messages: list[dict[str, str]], *, max_tokens: int, temperature: float
    ) -> Completion: ...


class GroqClient:
    def __init__(
        self,
        *,
        api_key: str,
        model: str,
        base_url: str,
        timeout_seconds: int,
        transport: httpx.BaseTransport | None = None,
        sleep: Any = time.sleep,
    ) -> None:
        self._model = model
        self._url = f"{base_url.rstrip('/')}/chat/completions"
        self._sleep = sleep
        self._http = httpx.Client(
            timeout=httpx.Timeout(timeout_seconds, connect=5.0),
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            transport=transport,
        )

    def complete(
        self, messages: list[dict[str, str]], *, max_tokens: int, temperature: float
    ) -> Completion:
        payload = {
            "model": self._model,
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
        }
        if "gpt-oss" in self._model:
            # Reasoning models spend part of max_tokens thinking; keep that short so the
            # answer itself is not cut off.
            payload["reasoning_effort"] = "low"
        for attempt in range(1, MAX_ATTEMPTS + 1):
            try:
                response = self._http.post(self._url, json=payload)
            except httpx.HTTPError as exc:
                log.warning("ai_provider_error kind=%s attempt=%s", type(exc).__name__, attempt)
                if attempt == MAX_ATTEMPTS:
                    raise AiProviderError("provider unreachable") from None
                self._sleep(0.5 * attempt)
                continue
            if response.status_code in RETRY_STATUSES and attempt < MAX_ATTEMPTS:
                log.warning("ai_provider_retry status=%s attempt=%s", response.status_code, attempt)
                self._sleep(_retry_after(response, attempt))
                continue
            if response.status_code != 200:
                log.warning("ai_provider_failed status=%s", response.status_code)
                raise AiProviderError(f"provider status {response.status_code}")
            return _parse(response)
        raise AiProviderError("provider failed")  # pragma: no cover - loop always returns


def _retry_after(response: httpx.Response, attempt: int) -> float:
    try:
        wait = float(response.headers.get("retry-after", ""))
    except ValueError:
        wait = 0.5 * attempt
    return min(max(wait, 0.2), 3.0)


def _parse(response: httpx.Response) -> Completion:
    try:
        body = response.json()
        text = body["choices"][0]["message"]["content"]
        usage = body.get("usage") or {}
    except (ValueError, KeyError, IndexError, TypeError):
        raise AiProviderError("unexpected provider response") from None
    if not isinstance(text, str) or not text.strip():
        raise AiProviderError("empty provider response")
    return Completion(
        text=text.strip(),
        tokens_in=int(usage.get("prompt_tokens") or 0),
        tokens_out=int(usage.get("completion_tokens") or 0),
    )


def build_client(settings: Settings) -> ChatClient | None:
    """The configured client, or None when GROQ_API_KEY or GROQ_MODEL is missing."""
    if not settings.ai_configured:
        return None
    return GroqClient(
        api_key=settings.groq_api_key or "",
        model=settings.groq_model or "",
        base_url=settings.groq_base_url,
        timeout_seconds=settings.groq_timeout_seconds,
    )
