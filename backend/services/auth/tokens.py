"""Access-token verification.

Supabase signs access tokens either with the project's asymmetric signing keys
(ES256/RS256, public keys published at /auth/v1/.well-known/jwks.json) or, on older
projects, with the shared HS256 JWT secret. Both are supported. A token is accepted
only if the signature, issuer, audience and expiry are valid and it carries a user
subject and a session id. Roles are NOT read from the token: the API loads them from
the profiles table.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from typing import Any

import jwt
from jwt import PyJWKClient

logger = logging.getLogger(__name__)

ASYMMETRIC_ALGORITHMS = ("ES256", "RS256", "EdDSA")
AUDIENCE = "authenticated"
LEEWAY_SECONDS = 30


class TokenError(Exception):
    """The token is missing, malformed, forged or expired."""


class TokenVerifierUnavailableError(Exception):
    """Signing keys could not be fetched (maps to 503)."""


@dataclass(frozen=True)
class TokenClaims:
    user_id: str
    session_id: str
    expires_at: int
    raw: dict[str, Any]


class TokenVerifier:
    def __init__(
        self,
        *,
        issuer: str,
        hs256_secret: str | None = None,
        jwks_url: str | None = None,
        jwks_client: PyJWKClient | None = None,
    ) -> None:
        self._issuer = issuer
        self._secret = hs256_secret
        self._jwks = jwks_client or (
            PyJWKClient(jwks_url, cache_keys=True, lifespan=600, timeout=5) if jwks_url else None
        )

    def verify(self, token: str) -> TokenClaims:
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError as exc:
            raise TokenError("malformed token") from exc

        alg = header.get("alg")
        key: Any
        if alg == "HS256":
            if not self._secret:
                raise TokenError("HS256 tokens are not accepted")
            key = self._secret
        elif alg in ASYMMETRIC_ALGORITHMS:
            if self._jwks is None:
                raise TokenError(f"{alg} tokens are not accepted")
            try:
                key = self._jwks.get_signing_key_from_jwt(token).key
            except jwt.PyJWKClientConnectionError as exc:
                raise TokenVerifierUnavailableError("could not fetch signing keys") from exc
            except jwt.PyJWTError as exc:
                raise TokenError("unknown signing key") from exc
        else:
            raise TokenError("unsupported token algorithm")

        try:
            claims = jwt.decode(
                token,
                key,
                algorithms=[alg],
                audience=AUDIENCE,
                issuer=self._issuer,
                leeway=LEEWAY_SECONDS,
                options={"require": ["exp", "iat", "sub", "aud", "iss"]},
            )
        except jwt.ExpiredSignatureError as exc:
            raise TokenError("token expired") from exc
        except jwt.PyJWTError as exc:
            raise TokenError("invalid token") from exc

        if claims.get("role") != "authenticated" or claims.get("is_anonymous") is True:
            raise TokenError("not a user token")
        user_id = _as_uuid(claims.get("sub"))
        session_id = _as_uuid(claims.get("session_id"))
        if not user_id or not session_id:
            raise TokenError("token has no user or session")
        return TokenClaims(
            user_id=user_id, session_id=session_id, expires_at=int(claims["exp"]), raw=claims
        )


def _as_uuid(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    try:
        return str(uuid.UUID(value))
    except ValueError:
        return None
