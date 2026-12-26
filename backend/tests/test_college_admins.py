"""The super admin manages college administrators (A-214)."""

from __future__ import annotations

from typing import Any

import pytest

from services.auth.provider import AuthProviderError
from tests.support.api import ApiHarness
from tests.support.db import TEST_PASSWORD

pytestmark = pytest.mark.database

BASE = "/admin/administrators"
NEW = {
    "full_name": "Asha Kulkarni",
    "email": "Asha.Kulkarni@educonnect.test",
    "phone": "98220 22222",
    "designation": "Principal",
}
EMAIL = NEW["email"].lower()


def data(response: Any) -> Any:
    body = response.get_json()
    assert body["success"], body
    return body["data"]


def error(response: Any) -> dict[str, Any]:
    return response.get_json()["error"]


def sql(api: ApiHarness, query: str, *params: Any) -> list[tuple[Any, ...]]:
    with api.db.connect() as conn:
        return conn.execute(query, params).fetchall()


def create(api: ApiHarness, college: str = "inst_a", **over: Any) -> dict[str, Any]:
    response = api.post(BASE, "superadmin", {**NEW, "institution_id": api.id(college), **over})
    assert response.status_code == 201, response.get_json()
    return data(response)


def sign_in(api: ApiHarness, email: str, password: str = TEST_PASSWORD) -> Any:
    return api.client.post(
        "/api/v1/auth/login", json={"email": email, "password": password, "app": "staff"}
    )


def choose_password(api: ApiHarness, email: str) -> None:
    """Open the emailed link and choose a password, as the new person would."""
    sent_to, _link, token = api.provider.sent_resets[-1]
    assert sent_to == email
    response = api.client.post(
        "/api/v1/auth/password/reset",
        json={"token_hash": token, "new_password": TEST_PASSWORD},
    )
    assert response.status_code == 200, response.get_json()


def names(api: ApiHarness, query: str = "") -> list[str]:
    return [a["email"] for a in data(api.get(f"{BASE}{query}", "superadmin"))]


def assigned_query(api: ApiHarness, admin_id: str) -> str:
    body = {"category": "general", "subject": "Receipt", "message": "Please send my receipt."}
    response = api.post("/portal/queries", "student1", body)
    assert response.status_code == 201, response.get_json()
    query_id = data(response)["id"]
    response = api.post(f"/staff/queries/{query_id}/assign", "admin.a", {"assigned_to": admin_id})
    assert response.status_code == 200, response.get_json()
    return query_id


# ----------------------------------------------------------------------- access


@pytest.mark.parametrize("handle", ["admin.a", "teacher1", "student1", "parent1"])
def test_only_the_super_admin_gets_in(api: ApiHarness, handle: str) -> None:
    target = f"{BASE}/{api.id('admin.b')}"
    body = {**NEW, "institution_id": api.id("inst_a")}
    assert api.get(BASE, handle).status_code == 403
    assert api.post(BASE, handle, body).status_code == 403
    assert api.patch(target, handle, {"full_name": "X"}).status_code == 403
    for action in ("invite", "remove", "restore", "replace"):
        assert api.post(f"{target}/{action}", handle, NEW).status_code == 403
    assert sql(api, "select count(*) from public.profiles where role = 'COLLEGE_ADMIN'") == [(2,)]


def test_signed_out_is_refused(api: ApiHarness) -> None:
    assert api.get(BASE, None).status_code == 401


# ------------------------------------------------------------------------- list


def test_list_and_filters(api: ApiHarness) -> None:
    rows = data(api.get(BASE, "superadmin"))
    assert {r["email"] for r in rows} == {"admin.a@educonnect.test", "admin.b@educonnect.test"}
    assert all(r["other_admins"] == 0 and r["institution_code"] for r in rows)
    assert names(api, f"?institution_id={api.id('inst_b')}") == ["admin.b@educonnect.test"]
    assert names(api, "?q=admin.b") == ["admin.b@educonnect.test"]
    assert names(api, "?q=%25") == []  # a wildcard is searched for as text
    assert names(api, "?status=removed") == []
    assert api.get(f"{BASE}?status=nope", "superadmin").status_code == 422


# -------------------------------------------------------------------------- add


def test_add_sends_a_link_and_the_person_can_sign_in(api: ApiHarness) -> None:
    admin = create(api)
    assert admin["status"] == "invited"
    assert admin["invite_sent"] is True
    assert admin["phone"] == "+919822022222"
    assert admin["designation"] == "Principal"
    assert admin["other_admins"] == 1
    assert api.provider.users[EMAIL].password is None
    choose_password(api, EMAIL)
    signed_in = sign_in(api, EMAIL)
    assert signed_in.status_code == 200
    headers = {"Authorization": f"Bearer {data(signed_in)['access_token']}"}
    me = data(api.client.get("/api/v1/me", headers=headers))
    assert me["role"] == "COLLEGE_ADMIN"
    # Their own college only, and never this screen.
    users = data(api.client.get("/api/v1/admin/users?page_size=100", headers=headers))
    assert {u["institution_id"] for u in users} == {api.id("inst_a")}
    assert api.client.get(f"/api/v1{BASE}", headers=headers).status_code == 403
    colleges = {i["id"]: i for i in data(api.get("/admin/institutions", "superadmin"))}
    assert colleges[api.id("inst_a")]["admin_count"] == 2


def test_add_checks_its_fields(api: ApiHarness) -> None:
    response = api.post(BASE, "superadmin", {"email": "nope", "phone": "12"})
    assert response.status_code == 422
    assert set(error(response)["details"]) == {"institution_id", "full_name", "email", "phone"}
    missing = {**NEW, "institution_id": "00000000-0000-4000-8000-000000000000"}
    assert api.post(BASE, "superadmin", missing).status_code == 422
    # The role cannot be chosen by the caller.
    assert create(api, role="SUPER_ADMIN")["institution_id"] == api.id("inst_a")
    assert sql(api, "select role from public.profiles where email = %s", EMAIL) == [
        ("COLLEGE_ADMIN",)
    ]


def test_add_refuses_a_used_email_and_leaves_nothing_behind(api: ApiHarness) -> None:
    body = {**NEW, "institution_id": api.id("inst_a"), "email": "teacher1@educonnect.test"}
    before = len(api.provider.users)
    response = api.post(BASE, "superadmin", body)
    assert response.status_code == 409
    assert "email" in error(response)["details"]
    assert len(api.provider.users) == before


def test_failed_email_keeps_the_account_and_can_be_resent(
    api: ApiHarness, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(_email: str, _url: str) -> None:
        raise AuthProviderError("smtp down")

    with monkeypatch.context() as patch:
        patch.setattr(api.provider, "send_password_reset", broken)
        admin = create(api)
    assert admin["invite_sent"] is False
    resent = api.post(f"{BASE}/{admin['id']}/invite", "superadmin")
    assert data(resent) == {"invite_sent": True}
    choose_password(api, EMAIL)
    assert sign_in(api, EMAIL).status_code == 200
    again = api.post(f"{BASE}/{admin['id']}/invite", "superadmin")
    assert again.status_code == 409
    assert error(again)["code"] == "already_active"


# ------------------------------------------------------------------------- edit


def test_edit_details(api: ApiHarness) -> None:
    target = f"{BASE}/{api.id('admin.b')}"
    body = {"full_name": "New Name", "phone": "", "designation": "Registrar"}
    admin = data(api.patch(target, "superadmin", body))
    assert (admin["full_name"], admin["phone"], admin["designation"]) == (
        "New Name",
        None,
        "Registrar",
    )
    # Only what is sent changes.
    admin = data(api.patch(target, "superadmin", {"designation": "Dean"}))
    assert (admin["full_name"], admin["designation"]) == ("New Name", "Dean")
    assert api.patch(target, "superadmin", {"full_name": " "}).status_code == 422
    for handle in ("teacher1", "superadmin", "student1"):
        other = api.patch(f"{BASE}/{api.id(handle)}", "superadmin", {"full_name": "X"})
        assert other.status_code == 404


def test_edit_email_moves_the_login(api: ApiHarness) -> None:
    target = f"{BASE}/{api.id('admin.b')}"
    taken = api.patch(target, "superadmin", {"email": "teacher1@educonnect.test"})
    assert taken.status_code == 409
    changed = api.patch(target, "superadmin", {"email": "office.b@educonnect.test"})
    assert changed.status_code == 200, changed.get_json()
    assert sign_in(api, "admin.b@educonnect.test").status_code == 401
    assert sign_in(api, "office.b@educonnect.test").status_code == 200


def test_correcting_the_email_of_an_invited_admin_sends_a_new_link(api: ApiHarness) -> None:
    admin = create(api, email="typo@educonnect.test")
    target = f"{BASE}/{admin['id']}"
    changed = data(api.patch(target, "superadmin", {"email": NEW["email"]}))
    assert changed["invite_sent"] is True
    choose_password(api, EMAIL)
    assert sign_in(api, EMAIL).status_code == 200


# --------------------------------------------------------------- remove, restore


def test_remove_ends_access_and_restore_gives_it_back(api: ApiHarness) -> None:
    admin_id = api.id("admin.a")
    query_id = assigned_query(api, admin_id)
    headers = api.headers("admin.a")
    rows = {r["id"]: r for r in data(api.get(BASE, "superadmin"))}
    assert rows[admin_id]["open_queries"] == 1
    removed = data(api.post(f"{BASE}/{admin_id}/remove", "superadmin", {"reason": "Retired"}))
    assert removed["removed_at"]
    assert removed["status"] == "disabled"
    assert api.client.get("/api/v1/me", headers=headers).status_code == 401
    assert api.login("admin.a").status_code in (401, 403)
    assert names(api) == ["admin.b@educonnect.test"]
    assert names(api, "?status=removed") == ["admin.a@educonnect.test"]
    users = data(api.get("/admin/users?role=COLLEGE_ADMIN", "superadmin"))
    assert admin_id not in {u["id"] for u in users}
    # The open query is free for the next administrator, with the step in its history.
    assert sql(
        api, "select assigned_to, assigned_by from public.feedback_queries where id = %s", query_id
    ) == [(None, None)]
    assert sql(
        api,
        "select kind from public.feedback_query_events where query_id = %s "
        "order by created_at desc limit 1",
        query_id,
    ) == [("unassigned",)]

    target = f"{BASE}/{admin_id}"
    assert api.post(f"{target}/remove", "superadmin").status_code == 404
    assert api.patch(target, "superadmin", {"full_name": "X"}).status_code == 404
    assert api.post(f"/admin/users/{admin_id}/activate", "superadmin").status_code == 404
    readd = {**NEW, "institution_id": api.id("inst_b"), "email": "admin.a@educonnect.test"}
    clash = api.post(BASE, "superadmin", readd)
    assert clash.status_code == 409
    assert error(clash)["code"] == "removed_admin"

    restored = data(api.post(f"{target}/restore", "superadmin"))
    assert restored["removed_at"] is None
    assert restored["status"] == "active"
    assert api.login("admin.a").status_code == 200
    assert api.post(f"{target}/restore", "superadmin").status_code == 404


# ---------------------------------------------------------------------- replace


def test_replace_swaps_the_person_and_hands_over_open_queries(api: ApiHarness) -> None:
    old_id = api.id("admin.a")
    query_id = assigned_query(api, old_id)
    response = api.post(f"{BASE}/{old_id}/replace", "superadmin", NEW)
    assert response.status_code == 201, response.get_json()
    new = data(response)
    assert new["email"] == EMAIL
    assert new["invite_sent"] is True
    assert new["institution_id"] == api.id("inst_a")
    assert new["open_queries"] == 1
    assert names(api, f"?institution_id={api.id('inst_a')}") == [EMAIL]
    assert api.login("admin.a").status_code in (401, 403)
    choose_password(api, EMAIL)
    assert sign_in(api, EMAIL).status_code == 200
    assert sql(
        api, "select assigned_to::text from public.feedback_queries where id = %s", query_id
    ) == [(new["id"],)]
    actions = sql(
        api,
        "select action, actor_role from public.audit_logs "
        "where action like 'admin.%%' order by occurred_at, action",
    )
    assert set(actions) == {("admin.created", "SUPER_ADMIN"), ("admin.removed", "SUPER_ADMIN")}


def test_a_failed_replace_changes_nothing(api: ApiHarness, monkeypatch: pytest.MonkeyPatch) -> None:
    old_id = api.id("admin.a")
    used = {**NEW, "email": "teacher1@educonnect.test"}
    assert api.post(f"{BASE}/{old_id}/replace", "superadmin", used).status_code == 409

    from services import college_admin_service

    def broken(*_args: Any, **_kwargs: Any) -> None:
        raise RuntimeError("boom")

    with monkeypatch.context() as patch:
        patch.setattr(college_admin_service, "_remove", broken)
        api.app.config["PROPAGATE_EXCEPTIONS"] = False
        assert api.post(f"{BASE}/{old_id}/replace", "superadmin", NEW).status_code == 500
    assert EMAIL not in api.provider.users
    assert sql(api, "select count(*) from public.profiles where email = %s", EMAIL) == [(0,)]
    assert api.login("admin.a").status_code == 200
