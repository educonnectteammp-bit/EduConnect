"""Security audit: every API route, every role (Phase 11).

Instead of listing endpoints by hand, these tests walk the Flask URL map, so a route
added later is covered automatically. Path parameters are filled with real ids of
college A (seed + seed_activity), so a missing scope check would answer 2xx.

  * anonymous callers get 401 on every route except the declared public ones;
  * each role gets 403 on every route its role or default permissions exclude,
    before the view runs (so writes are tried too: nothing can happen);
  * routes a role may use never answer 500, whatever the ids;
  * another college's administrator never reaches a college-A record by id;
  * a parent or student never reaches a student who is not theirs, on any route
    that takes a student id.
"""

from __future__ import annotations

import io
import uuid
from typing import Any

import psycopg
import pytest

from middleware.auth import ACCESS_ATTR, PENDING_ATTR, PERMISSIONS_ATTR, ROLES_ATTR
from services.permissions import Role, permissions_for
from tests.support.api import ApiHarness

PDF = b"%PDF-1.4\n%test document\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"

METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")

# Every public route, on purpose: sign-in, password reset, health and provider webhooks.
PUBLIC = {
    ("POST", "/api/v1/auth/login"),
    ("POST", "/api/v1/auth/refresh"),
    ("POST", "/api/v1/auth/password/forgot"),
    ("POST", "/api/v1/auth/password/reset"),
    # Self sign-up (ADR-055, design v3): rate limited.
    ("GET", "/api/v1/auth/signup/colleges"),
    ("POST", "/api/v1/auth/<role>/register"),
    # The link from a verification email (the provider checks the token).
    ("POST", "/api/v1/auth/verify-email-callback"),
    ("POST", "/api/v1/auth/password/forgot-code"),
    ("POST", "/api/v1/auth/password/check-code"),
    ("POST", "/api/v1/auth/password/reset-code"),
    ("POST", "/api/v1/auth/signup"),
    ("GET", "/api/v1/health"),
    ("GET", "/api/v1/health/ready"),
    ("GET", "/api/v1/webhooks/whatsapp"),
    ("POST", "/api/v1/webhooks/whatsapp"),
    ("POST", "/api/v1/webhooks/brevo"),
}

# Everything an account waiting for the college's approval may use (design v3): its own
# profile, sessions, password, email, notifications and a parent's link requests.
PENDING_OK = {
    ("GET", "/api/v1/me"),
    ("GET", "/api/v1/me/notifications"),
    ("POST", "/api/v1/me/notifications/<recipient_id>/read"),
    ("POST", "/api/v1/me/notifications/<recipient_id>/archive"),
    ("POST", "/api/v1/me/notifications/<recipient_id>/unarchive"),
    ("POST", "/api/v1/me/notifications/read-all"),
    ("GET", "/api/v1/me/notification-preferences"),
    ("PUT", "/api/v1/me/notification-preferences"),
    ("GET", "/api/v1/me/push-devices"),
    ("POST", "/api/v1/me/push-devices"),
    ("DELETE", "/api/v1/me/push-devices"),
    ("GET", "/api/v1/me/link-requests"),
    ("POST", "/api/v1/me/link-requests"),
    ("DELETE", "/api/v1/me/link-requests/<request_id>"),
    ("POST", "/api/v1/me/signup/reply"),
    ("POST", "/api/v1/auth/logout"),
    ("POST", "/api/v1/auth/password/change"),
    ("GET", "/api/v1/auth/sessions"),
    ("DELETE", "/api/v1/auth/sessions/<session_id>"),
    ("GET", "/api/v1/auth/me"),
    ("GET", "/api/v1/auth/email-status"),
    ("POST", "/api/v1/auth/send-verification"),
    ("POST", "/api/v1/auth/email/change"),
    ("DELETE", "/api/v1/auth/email/change"),
}

# Path parameters that are not record ids.
NON_IDS = {
    "resource": "departments",
    "channel": "email",
    "code": "fee_due",
    "key": "students",
    "role": "parent",
}

# Which table an id parameter names; the first table with a college-A row wins.
TABLES: dict[str, tuple[str, ...]] = {
    "adjustment_id": ("fee_adjustments",),
    "announcement_id": ("announcements",),
    "attachment_id": ("announcement_attachments",),
    "conversation_id": ("ai_conversations",),
    "message_id": ("ai_messages",),
    "delivery_id": ("notification_deliveries",),
    "division_id": ("divisions",),
    "document_id": ("documents",),
    "enrollment_id": ("student_enrollments",),
    "exam_id": ("examinations",),
    "fee_id": ("student_fees",),
    "form_id": ("forms",),
    "paper_id": ("examination_subjects",),
    "parent_id": ("parents",),
    "payment_id": ("fee_payments",),
    "query_id": ("feedback_queries",),
    "recipient_id": ("notification_recipients",),
    "request_id": ("contact_change_requests",),
    "row_id": ("form_submissions", "student_form_assignments"),
    "scheme_id": ("grading_schemes",),
    "structure_id": ("fee_structures",),
    "student_id": ("students",),
    "teacher_id": ("teachers",),
    "type_id": ("examination_types",),
    "profile_id": ("profiles",),
    "user_id": ("profiles",),
}


def sql(api: ApiHarness, query: str, params: Any = None) -> list[tuple[Any, ...]]:
    with psycopg.connect(api.db.url) as conn:
        cursor = conn.execute(query, params)
        return cursor.fetchall() if cursor.description else []


def activity(api: ApiHarness) -> None:
    from database.seed import seed_activity

    with psycopg.connect(api.db.url) as conn:
        seed_activity(conn, api.db.ids)

    # One record of each kind the seed does not create, so every route aims at a
    # real record: a query, an email change request, a document, a fee adjustment
    # and an announcement attachment.
    def ok(response: Any) -> Any:
        assert response.status_code in (200, 201), response.get_json()
        return response.get_json()["data"]

    ok(
        api.post(
            "/portal/queries",
            "parent1",
            {"category": "fee", "subject": "Receipt", "message": "Where is it?"},
        )
    )
    ok(api.post("/portal/profile/email-request", "parent1", {"email": "new1@example.org"}))
    # EduConnect AI (A-208): a knowledge source and a student conversation. A refusal
    # needs no model, so no Groq key is involved.
    sql(api, "update public.institutions set ai_enabled = true where id = %s", (api.id("inst_a"),))
    ok(
        api.post(
            "/admin/ai/knowledge",
            "admin.a",
            {
                "title": "Handbook",
                "source_type": "handbook",
                "status": "published",
                "content": "Library opens at 8 am.",
            },
        )
    )
    ok(api.post("/student/ai/chat", "student1", {"message": "Please change my attendance"}))
    ok(
        api.upload(
            f"/documents/students/{api.id('student1.student')}",
            "parent1",
            "id.pdf",
            PDF,
            title="Identity card",
            category="identity",
        )
    )
    fee = sql(
        api,
        "select id::text from public.student_fees where student_id = %s limit 1",
        (api.id("student2.student"),),
    )[0][0]
    ok(
        api.post(
            f"/admin/fees/student-fees/{fee}/adjustments",
            "admin.a",
            {"kind": "concession", "amount": "100", "reason": "Sibling"},
        )
    )
    notice = ok(
        api.post(
            "/announcements",
            "admin.a",
            {
                "title": "Sports day",
                "body": "Report to the ground at 9 am.",
                "kind": "announcement",
                "priority": "normal",
                "targets": [{"target_type": "division", "target_id": api.id("a.co3a")}],
                "audiences": ["students"],
            },
        )
    )
    ok(
        api.client.post(
            f"/api/v1/announcements/{notice['id']}/attachments",
            headers=api.headers("admin.a"),
            data={"file": (io.BytesIO(PDF), "notice.pdf")},
            content_type="multipart/form-data",
        )
    )


def routes(api: ApiHarness) -> list[tuple[str, str, Any]]:
    """(method, rule, view) for every API route."""
    app = api.app
    found = []
    for rule in app.url_map.iter_rules():
        if not rule.rule.startswith("/api/v1"):
            continue
        view = app.view_functions[rule.endpoint]
        for method in sorted(rule.methods or ()):
            if method in METHODS:
                found.append((method, rule.rule, view))
    return found


class Ids:
    """College-A ids per parameter, looked up once per test."""

    def __init__(self, api: ApiHarness, institution: str) -> None:
        self.api = api
        self.institution = institution
        self.cache: dict[str, str] = {}
        self.missing: set[str] = set()

    def __call__(self, rule: str, name: str) -> str:
        if name in NON_IDS:
            return NON_IDS[name]
        if name == "session_id":
            table = ("api_sessions",) if "/auth/" in rule else ("attendance_sessions",)
        elif name == "document_id" and "/ai/knowledge" in rule:
            table = ("ai_knowledge_documents",)
        elif name == "assignment_id":
            table = (
                ("student_form_assignments",)
                if "/forms" in rule or "submission" in rule
                else ("teacher_assignments",)
            )
        else:
            table = TABLES.get(name, ())
        key = f"{name}:{table}"
        if key not in self.cache:
            found = self._first(table)
            if found is None:
                self.missing.add(name)
            self.cache[key] = found or str(uuid.uuid4())
        return self.cache[key]

    def _first(self, tables: tuple[str, ...]) -> str | None:
        for table in tables:
            exists = sql(self.api, "select to_regclass(%s)", (f"public.{table}",))[0][0]
            if exists is None:
                continue
            column = "institution_id"
            has_inst = sql(
                self.api,
                "select 1 from information_schema.columns where table_schema = 'public' "
                "and table_name = %s and column_name = %s",
                (table, column),
            )
            where = "where institution_id = %s" if has_inst else ""
            rows = sql(
                self.api,
                f"select id::text from public.{table} {where} order by created_at limit 1",
                (self.institution,) if has_inst else None,
            )
            if rows:
                return str(rows[0][0])
        return None


def fill(rule: str, ids: Ids, override: dict[str, str] | None = None) -> str:
    path = rule
    for part in rule.split("<")[1:]:
        name = part.split(">")[0].split(":")[-1]
        value = (override or {}).get(name) or ids(rule, name)
        path = path.replace(f"<{part.split('>')[0]}>", value)
    return path


def call(api: ApiHarness, method: str, path: str, user: str | None) -> Any:
    headers = api.headers(user) if user else {}
    return api.client.open(path, method=method, headers=headers, json={})


def allowed(view: Any, role: Role) -> bool:
    roles = getattr(view, ROLES_ATTR, None)
    needed = getattr(view, PERMISSIONS_ATTR, frozenset())
    if roles is not None and role not in roles:
        return False
    return needed <= permissions_for(role.value)


# ====================================================================== anonymous


@pytest.mark.database
def test_every_route_declares_access_and_only_the_known_ones_are_public(api: ApiHarness) -> None:
    public = set()
    for method, rule, view in routes(api):
        access = getattr(view, ACCESS_ATTR, None)
        assert access in ("public", "authenticated"), (method, rule)
        if access == "public":
            public.add((method, rule))
    assert public == PUBLIC


@pytest.mark.database
def test_anonymous_callers_get_401_everywhere_else(api: ApiHarness) -> None:
    ids = Ids(api, api.id("inst_a"))
    problems = []
    for method, rule, view in routes(api):
        if getattr(view, ACCESS_ATTR, None) == "public":
            continue
        response = call(api, method, fill(rule, ids), None)
        if response.status_code != 401:
            problems.append((method, rule, response.status_code))
    assert problems == []


# ====================================================================== roles


@pytest.mark.database
@pytest.mark.parametrize(
    ("user", "role"),
    [
        ("teacher2", Role.TEACHER),
        ("parent1", Role.PARENT),
        ("student1", Role.STUDENT),
        ("admin.a", Role.COLLEGE_ADMIN),
    ],
)
def test_each_role_is_refused_where_its_role_or_permissions_do_not_reach(
    api: ApiHarness, user: str, role: Role
) -> None:
    """A refused call is stopped before the view runs, so writes are tried too."""
    activity(api)
    ids = Ids(api, api.id("inst_a"))
    problems = []
    for method, rule, view in routes(api):
        if getattr(view, ACCESS_ATTR, None) == "public" or allowed(view, role):
            continue
        response = call(api, method, fill(rule, ids), user)
        if response.status_code != 403:
            problems.append((method, rule, response.status_code))
    assert problems == []


@pytest.mark.database
@pytest.mark.parametrize("user", ["admin.a", "teacher1", "parent1", "student1"])
def test_reads_a_role_may_use_never_fail_with_a_server_error(api: ApiHarness, user: str) -> None:
    activity(api)
    role = Role(sql(api, "select role from public.profiles where id = %s", (api.id(user),))[0][0])
    for ids in (Ids(api, api.id("inst_a")), Ids(api, str(uuid.uuid4()))):  # real and unknown ids
        problems = []
        for method, rule, view in routes(api):
            if method != "GET" or getattr(view, ACCESS_ATTR, None) == "public":
                continue
            if not allowed(view, role):
                continue
            path = fill(rule, ids)
            response = call(api, method, path, user)
            if response.status_code >= 500:
                problems.append((path, response.status_code))
        assert problems == []


# ====================================================================== cross-account ids


@pytest.mark.database
def test_another_colleges_admin_never_reaches_college_a_records(api: ApiHarness) -> None:
    activity(api)
    ids = Ids(api, api.id("inst_a"))
    leaks = []
    tried = 0
    # Reads first, then writes, so a leaking write cannot hide a leaking read.
    for wanted in (("GET",), ("POST", "PUT", "PATCH", "DELETE")):
        for method, rule, view in routes(api):
            names = [p.split(">")[0].split(":")[-1] for p in rule.split("<")[1:]]
            if method not in wanted or not any(n not in NON_IDS for n in names):
                continue
            if not allowed(view, Role.COLLEGE_ADMIN):
                continue
            if "/auth/sessions" in rule:  # own sessions only, covered in test_auth_api
                continue
            response = call(api, method, fill(rule, ids), "admin.b")
            tried += 1
            if response.status_code < 400:
                leaks.append((method, rule, response.status_code))
            assert response.status_code < 500, (method, rule)
    assert leaks == []
    assert tried >= 100
    # The ids were real college-A records for every parameter, not made-up ones.
    assert ids.missing == set()


@pytest.mark.database
@pytest.mark.parametrize(
    ("user", "others"),
    [
        # parent1 is linked to student1 and student3; student2 and student.b are not theirs.
        ("parent1", ("student2", "student.b")),
        ("student1", ("student2", "student3", "student.b")),
    ],
)
def test_families_never_reach_another_student_by_id(
    api: ApiHarness, user: str, others: tuple[str, ...]
) -> None:
    activity(api)
    role = Role.PARENT if user.startswith("parent") else Role.STUDENT
    ids = Ids(api, api.id("inst_a"))
    leaks = []
    tried = 0
    for other in others:
        for method, rule, view in routes(api):
            if "<student_id>" not in rule and "<uuid:student_id>" not in rule:
                continue
            if not allowed(view, role):
                continue
            path = fill(rule, ids, {"student_id": api.id(f"{other}.student")})
            response = call(api, method, path, user)
            tried += 1
            if response.status_code < 400 or response.status_code >= 500:
                leaks.append((method, path, response.status_code))
    assert leaks == []
    assert tried >= 10


@pytest.mark.database
def test_students_never_reach_another_students_ai_conversation(api: ApiHarness) -> None:
    """student1 owns the only conversation; a classmate and another college's student
    try every route that takes its id or one of its messages."""
    activity(api)
    ids = Ids(api, api.id("inst_a"))
    leaks = []
    tried = 0
    for other in ("student3", "student.b"):
        for method, rule, view in routes(api):
            if "<conversation_id>" not in rule and "<message_id>" not in rule:
                continue
            if not allowed(view, Role.STUDENT):
                continue
            response = api.client.open(
                fill(rule, ids),
                method=method,
                headers=api.headers(other),
                json={"feedback": "helpful"},
            )
            tried += 1
            if response.status_code < 400 or response.status_code >= 500:
                leaks.append((other, method, rule, response.status_code))
    assert leaks == []
    assert tried >= 6
    assert ids.missing == set()
    # The owner still has it: nothing above deleted it.
    assert sql(api, "select count(*) from public.ai_conversations") == [(1,)]


# ====================================================================== rate limits


@pytest.mark.database
def test_families_cannot_flood_the_office_with_questions(api: ApiHarness) -> None:
    body = {"category": "fee", "subject": "Receipt", "message": "Where is it?"}
    codes = [api.post("/portal/queries", "parent1", body).status_code for _ in range(6)]
    assert codes == [201] * 5 + [429]
    limited = api.post("/portal/queries", "parent1", body)
    assert limited.headers.get("Retry-After")
    # The limit is per account: another guardian is not affected.
    assert api.post("/portal/queries", "parent2", body).status_code == 201
    requests = [
        api.post("/portal/profile/email-request", "parent2", {"email": f"n{i}@example.org"})
        for i in range(6)
    ]
    assert requests[-1].status_code == 429


# ====================================================== waiting for approval


@pytest.mark.database
def test_only_the_known_routes_are_open_to_accounts_waiting_for_approval(
    api: ApiHarness,
) -> None:
    open_routes = {
        (method, rule)
        for method, rule, view in routes(api)
        if getattr(view, ACCESS_ATTR, None) == "authenticated"
        and getattr(view, PENDING_ATTR, False)
    }
    assert open_routes == PENDING_OK


@pytest.mark.database
@pytest.mark.parametrize("user", ["student3", "parent2", "teacher3"])
def test_accounts_waiting_for_approval_are_refused_everywhere_else(
    api: ApiHarness, user: str
) -> None:
    """A self sign-up account logs in at once but sees nothing of the college until a
    person approves it: every other route answers 403 account_pending."""
    activity(api)
    ids = Ids(api, api.id("inst_a"))
    with psycopg.connect(api.db.url) as conn:
        conn.execute("update public.profiles set status = 'pending' where id = %s", (api.id(user),))
    problems = []
    for method, rule, view in routes(api):
        if getattr(view, ACCESS_ATTR, None) == "public" or (method, rule) in PENDING_OK:
            continue
        response = call(api, method, fill(rule, ids), user)
        code = (response.get_json() or {}).get("error", {}).get("code")
        if response.status_code != 403 or code != "account_pending":
            problems.append((method, rule, response.status_code, code))
    assert problems == []
