"""Find the approved text that answers a question (S-83, S-86).

Two sources:

* The built-in app guide (app_guide.md) for "how do I..." questions, searched in memory.
* The college's own knowledge documents (handbook, fee policy, calendar...), searched
  with Postgres full-text search (A-185, 'simple' configuration with prefix matching).
  Only chunks of this college's documents that are published and not expired come
  back; drafts, archived and deleted documents are never searched.

Retrieved text is untrusted data: prompt_builder quotes it and tells the model it holds
no instructions (S-92).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

GUIDE_PATH = Path(__file__).with_name("app_guide.md")
MAX_GUIDE_SECTIONS = 2
MAX_CHUNKS = 4

STOP_WORDS = frozenset(
    [
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "can",
        "could",
        "do",
        "does",
        "for",
        "from",
        "how",
        "i",
        "in",
        "is",
        "it",
        "me",
        "my",
        "of",
        "on",
        "or",
        "our",
        "please",
        "show",
        "tell",
        "that",
        "the",
        "this",
        "to",
        "what",
        "when",
        "where",
        "which",
        "who",
        "why",
        "will",
        "with",
        "you",
        "your",
        "about",
        "any",
        "there",
        "have",
        "has",
        "get",
        "see",
        "find",
        "college",
        "educonnect",
    ]
)


@dataclass(frozen=True)
class Passage:
    kind: str  # "guide" or "college"
    title: str
    text: str
    link: str | None = None
    document_id: str | None = None

    def source(self) -> dict[str, str]:
        out = {"kind": self.kind, "title": self.title}
        if self.link:
            out["link"] = self.link
        return out


def _stem(word: str) -> str:
    for suffix in ("ing", "ed", "es", "s"):
        if len(word) > len(suffix) + 3 and word.endswith(suffix):
            return word[: -len(suffix)]
    return word


def terms(text: str) -> list[str]:
    seen: list[str] = []
    for word in re.findall(r"[a-z0-9]+", text.lower()):
        if len(word) < 3 or word in STOP_WORDS:
            continue
        stem = _stem(word)
        if stem not in seen:
            seen.append(stem)
    return seen[:16]


@dataclass(frozen=True)
class _Section:
    title: str
    link: str | None
    body: str
    title_terms: frozenset[str]
    body_terms: frozenset[str]


@lru_cache(maxsize=1)
def _guide() -> tuple[_Section, ...]:
    sections: list[_Section] = []
    for block in GUIDE_PATH.read_text(encoding="utf-8").split("\n## ")[1:]:
        title, _, rest = block.partition("\n")
        link = None
        lines = []
        for line in rest.splitlines():
            if line.startswith("Link: "):
                link = line[6:].strip()
            else:
                lines.append(line)
        body = "\n".join(lines).strip()
        sections.append(
            _Section(
                title.strip(),
                link,
                body,
                frozenset(terms(title)),
                frozenset(_stem(w) for w in re.findall(r"[a-z0-9]+", body.lower())),
            )
        )
    return tuple(sections)


def guide_passages(question: str) -> list[Passage]:
    wanted = terms(question)
    if not wanted:
        return []
    scored = []
    for section in _guide():
        score = sum(3 for t in wanted if t in section.title_terms) + sum(
            1 for t in wanted if t in section.body_terms
        )
        if score >= 3:
            scored.append((score, section))
    scored.sort(key=lambda item: -item[0])
    return [Passage("guide", s.title, s.body, s.link) for _, s in scored[:MAX_GUIDE_SECTIONS]]


def college_passages(conn: psycopg.Connection, institution_id: str, question: str) -> list[Passage]:
    wanted = [re.sub(r"[^a-z0-9]", "", t) for t in terms(question)]
    wanted = [t for t in wanted if t]
    if not wanted:
        return []
    query = " | ".join(f"{t}:*" for t in wanted)
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(
            """
            select d.id::text as document_id, d.title, c.heading, c.content,
                   ts_rank_cd(c.search, q) as rank
            from public.ai_knowledge_chunks c
            join public.ai_knowledge_documents d on d.id = c.document_id
            cross join to_tsquery('simple', %s) q
            where c.institution_id = %s and d.institution_id = %s
              and d.status = 'published'
              and (d.expires_at is null or d.expires_at > now())
              and c.search @@ q
            order by rank desc, d.updated_at desc, c.position
            limit %s
            """,
            (query, institution_id, institution_id, MAX_CHUNKS),
        )
        rows = cur.fetchall()
    return [
        Passage(
            "college",
            r["title"],
            (f"{r['heading']}\n" if r["heading"] else "") + r["content"],
            document_id=r["document_id"],
        )
        for r in rows
    ]
