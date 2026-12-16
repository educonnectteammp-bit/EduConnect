"""Test client for the API: signs seeded users in and calls endpoints as them."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from flask import Flask
from flask.testing import FlaskClient
from werkzeug.test import TestResponse

from app import create_app
from tests.support.db import TEST_PASSWORD, SeededDatabase
from tests.support.fake_auth import FakeAuthProvider

STAFF_HANDLES = {
    "superadmin",
    "admin.a",
    "admin.b",
    "teacher1",
    "teacher2",
    "teacher3",
    "teacher.b",
}


@dataclass
class ApiHarness:
    app: Flask
    client: FlaskClient
    db: SeededDatabase
    provider: FakeAuthProvider
    tokens: dict[str, dict[str, Any]] = field(default_factory=dict)
    # Sign-up and password codes "sent" by email: (to, subject, text).
    emails: list[tuple[str, str, str]] = field(default_factory=list)

    @classmethod
    def create(cls, db: SeededDatabase, **settings_overrides: str) -> ApiHarness:
        from tests.conftest import make_settings

        provider = db.provider()
        settings = make_settings(
            DATABASE_URL=db.url,
            DB_SSLMODE="disable",
            LOGIN_RATE_LIMIT=settings_overrides.pop("LOGIN_RATE_LIMIT", "1000 per minute"),
            **settings_overrides,
        )
        emails: list[tuple[str, str, str]] = []

        def mailer(to_email: str, _name: str, subject: str, text: str) -> bool:
            emails.append((to_email, subject, text))
            return True

        app = create_app(
            settings,
            auth_provider=provider,
            token_verifier=provider.verifier(),
            account_mailer=mailer,
        )
        return cls(app=app, client=app.test_client(), db=db, provider=provider, emails=emails)

    def last_code(self, email: str) -> str:
        """The 6-digit code in the latest account email to this address."""
        import re

        for to_email, subject, _text in reversed(self.emails):
            if to_email == email.lower():
                match = re.match(r"(\d{6}) is your EduConnect code", subject)
                assert match, subject
                return match.group(1)
        raise AssertionError(f"no code sent to {email}")

    def close(self) -> None:
        self.app.extensions["database"].close()

    # ------------------------------------------------------------------ helpers
    def id(self, handle: str) -> str:
        return self.db.ids[handle]

    @staticmethod
    def email(handle: str) -> str:
        return f"{handle}@educonnect.test"

    def login(
        self, handle: str, *, password: str = TEST_PASSWORD, app: str | None = None
    ) -> TestResponse:
        target = app or ("staff" if handle in STAFF_HANDLES else "portal")
        response = self.client.post(
            "/api/v1/auth/login",
            json={"email": self.email(handle), "password": password, "app": target},
        )
        if response.status_code == 200:
            self.tokens[handle] = response.get_json()["data"]
        return response

    def token(self, handle: str) -> str:
        if handle not in self.tokens:
            response = self.login(handle)
            assert response.status_code == 200, response.get_json()
        return self.tokens[handle]["access_token"]

    def headers(self, handle: str) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token(handle)}"}

    def _headers(self, as_user: str | None, institution: str | None) -> dict[str, str]:
        headers = self.headers(as_user) if as_user else {}
        if institution:
            headers["X-Institution-ID"] = institution
        return headers

    def get(
        self,
        path: str,
        as_user: str | None = None,
        *,
        institution: str | None = None,
        **kwargs: Any,
    ) -> TestResponse:
        return self.client.get(
            f"/api/v1{path}", headers=self._headers(as_user, institution), **kwargs
        )

    def post(
        self,
        path: str,
        as_user: str | None = None,
        json: Any = None,
        *,
        institution: str | None = None,
        **kwargs: Any,
    ) -> TestResponse:
        return self.client.post(
            f"/api/v1{path}", headers=self._headers(as_user, institution), json=json, **kwargs
        )

    def patch(
        self,
        path: str,
        as_user: str | None = None,
        json: Any = None,
        *,
        institution: str | None = None,
    ) -> TestResponse:
        return self.client.patch(
            f"/api/v1{path}", headers=self._headers(as_user, institution), json=json
        )

    def put(
        self,
        path: str,
        as_user: str | None = None,
        json: Any = None,
        *,
        institution: str | None = None,
    ) -> TestResponse:
        return self.client.put(
            f"/api/v1{path}", headers=self._headers(as_user, institution), json=json
        )

    def delete(
        self, path: str, as_user: str | None = None, *, institution: str | None = None
    ) -> TestResponse:
        return self.client.delete(f"/api/v1{path}", headers=self._headers(as_user, institution))

    def upload(
        self,
        path: str,
        as_user: str,
        file_name: str,
        content: bytes,
        **form: str,
    ) -> TestResponse:
        """POST a multipart form with one file in field "file"."""
        import io

        data: dict[str, Any] = {"file": (io.BytesIO(content), file_name), **form}
        return self.client.post(
            f"/api/v1{path}",
            headers=self.headers(as_user),
            data=data,
            content_type="multipart/form-data",
        )
