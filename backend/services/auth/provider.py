"""Identity provider interface.

The API never stores passwords. Credentials, password hashes, refresh tokens and
recovery emails are handled by the identity provider (Supabase Auth in every real
environment). The API proxies those calls so that:

* the browser never talks to Supabase directly and never holds a Supabase key;
* every login is checked against the EduConnect profile (role, status, app) before
  tokens are handed out, and recorded as a server-side session that can be revoked.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol

SignOutScope = Literal["local", "global", "others"]
# verify: confirm the account's own address; email_change: confirm a new address.
EmailLinkKind = Literal["verify", "email_change"]


@dataclass(frozen=True)
class ProviderUser:
    """What the provider knows about a login. email_confirmed_at is the source of
    truth for "email verified" (design v3)."""

    id: str
    email: str
    email_confirmed_at: datetime | None
    new_email: str | None = None


@dataclass(frozen=True)
class EmailLink:
    """A one-time token from the provider, sent to the person inside our own link to
    the portal (never logged). token_type is what the provider's verify call expects."""

    token_hash: str
    token_type: str


@dataclass(frozen=True)
class ProviderSession:
    access_token: str
    refresh_token: str
    expires_in: int
    expires_at: int  # unix seconds
    user_id: str


class AuthProviderError(Exception):
    """The identity provider failed or could not be reached (maps to 503)."""


class InvalidCredentialsError(AuthProviderError):
    """Wrong email/password, unknown user or banned user."""


class EmailNotConfirmedError(InvalidCredentialsError):
    """sign_in: the password is right but the provider will not sign in an unconfirmed
    email (a Supabase project setting, register A-176)."""


class InvalidTokenError(AuthProviderError):
    """A refresh token or recovery token is invalid, used or expired."""


class PasswordRejectedError(AuthProviderError):
    """The provider refused the new password (too weak, same as before...)."""


class UserAlreadyExistsError(AuthProviderError):
    """admin_create_user: the email is already registered."""


class AuthProvider(Protocol):
    def sign_in(self, email: str, password: str) -> ProviderSession: ...

    def refresh(self, refresh_token: str) -> ProviderSession: ...

    def sign_out(self, access_token: str, scope: SignOutScope = "local") -> None: ...

    def send_password_reset(self, email: str, redirect_to: str) -> None: ...

    def verify_recovery(self, token_hash: str) -> ProviderSession: ...

    def update_password(self, access_token: str, new_password: str) -> None: ...

    # Administrative operations (service-role key; backend only).
    def admin_create_user(
        self, email: str, password: str | None, *, email_confirmed: bool = True
    ) -> str: ...

    def admin_get_user(self, user_id: str) -> ProviderUser | None: ...

    def admin_email_link(
        self, kind: EmailLinkKind, email: str, new_email: str | None = None
    ) -> EmailLink: ...

    def verify_email_link(self, token_hash: str, token_type: str) -> str | None:
        """Use a link token; returns the user id (None when the provider accepted it but
        did not say whose it was). Raises InvalidTokenError when it is
        wrong, used or expired. Any session the provider opens is closed again."""
        ...

    def admin_find_user_id(self, email: str) -> str | None: ...

    def admin_set_banned(self, user_id: str, banned: bool) -> None: ...

    def admin_delete_user(self, user_id: str) -> None: ...

    def admin_update_email(self, user_id: str, email: str) -> None: ...

    def admin_set_password(self, user_id: str, password: str) -> None: ...
