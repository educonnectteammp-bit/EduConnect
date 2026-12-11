"""In-memory stand-in for Supabase Auth, used by tests and local UI verification.

It issues real HS256 JWTs shaped like Supabase access tokens (iss, aud, sub,
session_id, role), so the API's token verification runs unchanged. It must never be
used in production: create_app refuses it there.
"""

from __future__ import annotations

import hmac
import secrets
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

import jwt

from services.auth.provider import (
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordRejectedError,
    ProviderSession,
    SignOutScope,
    UserAlreadyExistsError,
)
from services.auth.tokens import TokenVerifier

FAKE_ISSUER = "http://fake-supabase.test/auth/v1"


@dataclass
class FakeUser:
    id: str
    email: str
    password: str | None
    banned: bool = False


@dataclass
class FakeAuthProvider:
    secret: str = field(default_factory=lambda: secrets.token_urlsafe(32))
    issuer: str = FAKE_ISSUER
    access_ttl: int = 3600
    users: dict[str, FakeUser] = field(default_factory=dict)
    sessions: dict[str, str] = field(default_factory=dict)  # session_id -> user_id
    revoked_sessions: set[str] = field(default_factory=set)
    refresh_tokens: dict[str, str] = field(default_factory=dict)  # token -> session_id
    recovery_tokens: dict[str, str] = field(default_factory=dict)  # token_hash -> user_id
    sent_resets: list[tuple[str, str, str]] = field(default_factory=list)
    calls: list[str] = field(default_factory=list)

    # ------------------------------------------------------------- test helpers
    def verifier(self) -> TokenVerifier:
        return TokenVerifier(issuer=self.issuer, hs256_secret=self.secret)

    def mint(self, user_id: str, session_id: str, **overrides: Any) -> str:
        now = int(time.time())
        claims: dict[str, Any] = {
            "iss": self.issuer,
            "aud": "authenticated",
            "sub": user_id,
            "session_id": session_id,
            "role": "authenticated",
            "iat": now,
            "exp": now + self.access_ttl,
        }
        claims.update(overrides)
        return jwt.encode(claims, self.secret, algorithm="HS256")

    def add_user(self, email: str, password: str | None, user_id: str | None = None) -> str:
        uid = user_id or str(uuid.uuid4())
        self.users[email.lower()] = FakeUser(id=uid, email=email.lower(), password=password)
        return uid

    def _user_by_id(self, user_id: str) -> FakeUser | None:
        return next((u for u in self.users.values() if u.id == user_id), None)

    def _new_session(self, user: FakeUser) -> ProviderSession:
        session_id = str(uuid.uuid4())
        self.sessions[session_id] = user.id
        refresh_token = secrets.token_urlsafe(24)
        self.refresh_tokens[refresh_token] = session_id
        return ProviderSession(
            access_token=self.mint(user.id, session_id),
            refresh_token=refresh_token,
            expires_in=self.access_ttl,
            expires_at=int(time.time()) + self.access_ttl,
            user_id=user.id,
        )

    def _session_of(self, access_token: str) -> tuple[str, str]:
        try:
            claims = jwt.decode(
                access_token,
                self.secret,
                algorithms=["HS256"],
                audience="authenticated",
                issuer=self.issuer,
            )
        except jwt.PyJWTError as exc:
            raise InvalidTokenError("bad token") from exc
        session_id = claims["session_id"]
        if session_id in self.revoked_sessions:
            raise InvalidTokenError("session revoked")
        return claims["sub"], session_id

    # ----------------------------------------------------------- provider API
    def sign_in(self, email: str, password: str) -> ProviderSession:
        self.calls.append("sign_in")
        user = self.users.get(email.strip().lower())
        if (
            user is None
            or user.banned
            or user.password is None
            or not hmac.compare_digest(user.password, password)
        ):
            raise InvalidCredentialsError("invalid_credentials")
        return self._new_session(user)

    def refresh(self, refresh_token: str) -> ProviderSession:
        self.calls.append("refresh")
        session_id = self.refresh_tokens.pop(refresh_token, None)
        if session_id is None or session_id in self.revoked_sessions:
            raise InvalidTokenError("refresh_token_not_found")
        user = self._user_by_id(self.sessions[session_id])
        if user is None or user.banned:
            raise InvalidTokenError("user_banned")
        new_refresh = secrets.token_urlsafe(24)
        self.refresh_tokens[new_refresh] = session_id
        return ProviderSession(
            access_token=self.mint(user.id, session_id),
            refresh_token=new_refresh,
            expires_in=self.access_ttl,
            expires_at=int(time.time()) + self.access_ttl,
            user_id=user.id,
        )

    def sign_out(self, access_token: str, scope: SignOutScope = "local") -> None:
        self.calls.append(f"sign_out:{scope}")
        try:
            user_id, session_id = self._session_of(access_token)
        except InvalidTokenError:
            return
        for sid, uid in self.sessions.items():
            if uid != user_id:
                continue
            if (
                (scope == "local" and sid == session_id)
                or scope == "global"
                or (scope == "others" and sid != session_id)
            ):
                self.revoked_sessions.add(sid)

    def send_password_reset(self, email: str, redirect_to: str) -> None:
        self.calls.append("send_password_reset")
        user = self.users.get(email.strip().lower())
        if user is None:
            return
        token_hash = secrets.token_hex(28)
        self.recovery_tokens[token_hash] = user.id
        self.sent_resets.append((user.email, redirect_to, token_hash))

    def verify_recovery(self, token_hash: str) -> ProviderSession:
        self.calls.append("verify_recovery")
        user_id = self.recovery_tokens.pop(token_hash, None)
        user = self._user_by_id(user_id) if user_id else None
        if user is None:
            raise InvalidTokenError("otp_expired")
        return self._new_session(user)

    def update_password(self, access_token: str, new_password: str) -> None:
        self.calls.append("update_password")
        user_id, _ = self._session_of(access_token)
        user = self._user_by_id(user_id)
        if user is None:
            raise InvalidTokenError("user_not_found")
        if len(new_password) < 6:
            raise PasswordRejectedError("weak_password")
        if user.password == new_password:
            raise PasswordRejectedError("same_password")
        user.password = new_password

    def admin_create_user(self, email: str, password: str | None) -> str:
        self.calls.append("admin_create_user")
        if email.lower() in self.users:
            raise UserAlreadyExistsError(email)
        return self.add_user(email, password)

    def admin_find_user_id(self, email: str) -> str | None:
        user = self.users.get(email.strip().lower())
        return user.id if user else None

    def admin_set_banned(self, user_id: str, banned: bool) -> None:
        self.calls.append(f"admin_set_banned:{banned}")
        user = self._user_by_id(user_id)
        if user is not None:
            user.banned = banned

    def admin_update_email(self, user_id: str, email: str) -> None:
        self.calls.append("admin_update_email")
        if email.lower() in self.users:
            raise UserAlreadyExistsError(email)
        user = self._user_by_id(user_id)
        if user is not None:
            del self.users[user.email]
            user.email = email.lower()
            self.users[user.email] = user

    def admin_delete_user(self, user_id: str) -> None:
        self.calls.append("admin_delete_user")
        user = self._user_by_id(user_id)
        if user is not None:
            del self.users[user.email]
