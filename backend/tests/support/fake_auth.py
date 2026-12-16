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
from datetime import UTC, datetime
from typing import Any

import jwt

from services.auth.provider import (
    AuthProviderError,
    EmailLink,
    EmailLinkKind,
    EmailNotConfirmedError,
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordRejectedError,
    ProviderSession,
    ProviderUser,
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
    email_confirmed_at: datetime | None = None
    new_email: str | None = None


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
    # token_hash -> (user_id, token_type); a used token is removed.
    email_tokens: dict[str, tuple[str, str]] = field(default_factory=dict)
    # Hosted Supabase refuses password login for an unconfirmed email unless the
    # project allows it (A-176); tests can switch this off to see the refusal.
    allow_unverified_sign_in: bool = True
    # Supabase "secure email change": the old address must confirm too.
    secure_email_change: bool = False
    email_change_current_tokens: dict[str, str] = field(default_factory=dict)
    fail_links: bool = False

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

    def add_user(
        self,
        email: str,
        password: str | None,
        user_id: str | None = None,
        *,
        email_confirmed: bool = True,
    ) -> str:
        uid = user_id or str(uuid.uuid4())
        self.users[email.lower()] = FakeUser(
            id=uid,
            email=email.lower(),
            password=password,
            email_confirmed_at=datetime.now(UTC) if email_confirmed else None,
        )
        return uid

    def expire_email_tokens(self) -> None:
        self.email_tokens.clear()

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
        if user.email_confirmed_at is None and not self.allow_unverified_sign_in:
            raise EmailNotConfirmedError("email_not_confirmed")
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

    def admin_create_user(
        self, email: str, password: str | None, *, email_confirmed: bool = True
    ) -> str:
        self.calls.append("admin_create_user")
        if email.lower() in self.users:
            raise UserAlreadyExistsError(email)
        return self.add_user(email, password, email_confirmed=email_confirmed)

    def admin_get_user(self, user_id: str) -> ProviderUser | None:
        user = self._user_by_id(user_id)
        if user is None:
            return None
        return ProviderUser(
            id=user.id,
            email=user.email,
            email_confirmed_at=user.email_confirmed_at,
            new_email=user.new_email,
        )

    def admin_email_link(
        self, kind: EmailLinkKind, email: str, new_email: str | None = None
    ) -> EmailLink:
        self.calls.append(f"admin_email_link:{kind}")
        if self.fail_links:
            raise AuthProviderError("generate_link failed")
        user = self.users.get(email.lower())
        if user is None:
            raise AuthProviderError("user not found")
        token = secrets.token_hex(28)
        if kind == "verify":
            self.email_tokens[token] = (user.id, "signup")
            return EmailLink(token_hash=token, token_type="signup")
        assert new_email is not None
        if new_email.lower() in self.users:
            raise UserAlreadyExistsError(new_email)
        user.new_email = new_email.lower()
        self.email_tokens[token] = (user.id, "email_change")
        if self.secure_email_change:
            self.email_change_current_tokens[user.id] = "waiting"
        return EmailLink(token_hash=token, token_type="email_change")

    def verify_email_link(self, token_hash: str, token_type: str) -> str | None:
        self.calls.append(f"verify_email_link:{token_type}")
        found = self.email_tokens.get(token_hash)
        if found is None or found[1] != token_type:
            raise InvalidTokenError("otp_expired")
        del self.email_tokens[token_hash]
        user = self._user_by_id(found[0])
        if user is None:
            raise InvalidTokenError("user_not_found")
        if token_type == "signup":
            user.email_confirmed_at = user.email_confirmed_at or datetime.now(UTC)
            return user.id
        if self.email_change_current_tokens.pop(user.id, None):
            return None  # accepted; the old address must confirm too
        assert user.new_email is not None
        del self.users[user.email]
        user.email, user.new_email = user.new_email, None
        user.email_confirmed_at = datetime.now(UTC)
        self.users[user.email] = user
        return user.id

    def email_token_for(self, user_id: str, token_type: str = "signup") -> str:
        """The newest unused link token of a user (tests read 'the email')."""
        found = [t for t, (u, k) in self.email_tokens.items() if u == user_id and k == token_type]
        assert found, "no link was sent"
        return found[-1]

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

    def admin_set_password(self, user_id: str, password: str) -> None:
        self.calls.append("admin_set_password")
        user = self._user_by_id(user_id)
        if user is not None:
            user.password = password

    def admin_delete_user(self, user_id: str) -> None:
        self.calls.append("admin_delete_user")
        user = self._user_by_id(user_id)
        if user is not None:
            del self.users[user.email]
