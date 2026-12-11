"""Access-token verification: forged, expired and malformed tokens are rejected."""

from __future__ import annotations

import time
import uuid
from types import SimpleNamespace
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from services.auth.tokens import TokenError, TokenVerifier, TokenVerifierUnavailableError

ISSUER = "https://project.supabase.co/auth/v1"
SECRET = "a-test-only-hs256-secret-that-is-long-enough"


def claims(**overrides: Any) -> dict[str, Any]:
    now = int(time.time())
    base = {
        "iss": ISSUER,
        "aud": "authenticated",
        "sub": str(uuid.uuid4()),
        "session_id": str(uuid.uuid4()),
        "role": "authenticated",
        "iat": now,
        "exp": now + 600,
    }
    base.update(overrides)
    return {k: v for k, v in base.items() if v is not None}


def hs_token(**overrides: Any) -> str:
    return jwt.encode(claims(**overrides), SECRET, algorithm="HS256")


@pytest.fixture
def verifier() -> TokenVerifier:
    return TokenVerifier(issuer=ISSUER, hs256_secret=SECRET)


def test_valid_hs256_token(verifier: TokenVerifier) -> None:
    payload = claims()
    token = jwt.encode(payload, SECRET, algorithm="HS256")
    result = verifier.verify(token)
    assert result.user_id == payload["sub"]
    assert result.session_id == payload["session_id"]


@pytest.mark.parametrize(
    ("description", "token_factory"),
    [
        ("wrong secret", lambda: jwt.encode(claims(), "another-secret-of-sufficient-len", "HS256")),
        ("expired", lambda: hs_token(exp=int(time.time()) - 120)),
        ("wrong audience", lambda: hs_token(aud="anon")),
        ("wrong issuer", lambda: hs_token(iss="https://evil.example/auth/v1")),
        ("no session id", lambda: hs_token(session_id=None)),
        ("no subject", lambda: hs_token(sub=None)),
        ("subject not a uuid", lambda: hs_token(sub="admin")),
        ("anon key role", lambda: hs_token(role="anon")),
        ("service role token", lambda: hs_token(role="service_role")),
        ("anonymous sign-in", lambda: hs_token(is_anonymous=True)),
        ("garbage", lambda: "not.a.jwt"),
        ("empty", lambda: ""),
    ],
)
def test_rejected_tokens(verifier: TokenVerifier, description: str, token_factory: Any) -> None:
    with pytest.raises(TokenError):
        verifier.verify(token_factory())


def test_alg_none_is_rejected(verifier: TokenVerifier) -> None:
    unsigned = jwt.encode(claims(), key=None, algorithm="none")  # type: ignore[arg-type]
    with pytest.raises(TokenError):
        verifier.verify(unsigned)


def test_hs256_rejected_when_no_secret_configured() -> None:
    with pytest.raises(TokenError):
        TokenVerifier(issuer=ISSUER).verify(hs_token())


def test_role_claims_in_token_are_ignored(verifier: TokenVerifier) -> None:
    # A token cannot promote its holder: the API reads roles from the database only.
    token = hs_token(user_metadata={"role": "SUPER_ADMIN"}, app_metadata={"role": "SUPER_ADMIN"})
    result = verifier.verify(token)
    assert not hasattr(result, "role")


class _StubJwks:
    def __init__(self, public_key: Any, *, fail: Exception | None = None) -> None:
        self._key = public_key
        self._fail = fail

    def get_signing_key_from_jwt(self, _token: str) -> Any:
        if self._fail:
            raise self._fail
        return SimpleNamespace(key=self._key)


def test_es256_token_verified_with_jwks() -> None:
    private_key = ec.generate_private_key(ec.SECP256R1())
    verifier = TokenVerifier(issuer=ISSUER, jwks_client=_StubJwks(private_key.public_key()))  # type: ignore[arg-type]
    token = jwt.encode(claims(), private_key, algorithm="ES256", headers={"kid": "k1"})
    assert verifier.verify(token).user_id


def test_es256_token_signed_by_other_key_rejected() -> None:
    trusted = ec.generate_private_key(ec.SECP256R1())
    attacker = ec.generate_private_key(ec.SECP256R1())
    verifier = TokenVerifier(issuer=ISSUER, jwks_client=_StubJwks(trusted.public_key()))  # type: ignore[arg-type]
    token = jwt.encode(claims(), attacker, algorithm="ES256", headers={"kid": "k1"})
    with pytest.raises(TokenError):
        verifier.verify(token)


def test_jwks_unreachable_is_reported_as_unavailable() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    verifier = TokenVerifier(
        issuer=ISSUER,
        jwks_client=_StubJwks(None, fail=jwt.PyJWKClientConnectionError("down")),  # type: ignore[arg-type]
    )
    token = jwt.encode(claims(), key, algorithm="ES256", headers={"kid": "k1"})
    with pytest.raises(TokenVerifierUnavailableError):
        verifier.verify(token)


def test_asymmetric_token_rejected_without_jwks() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    token = jwt.encode(claims(), key, algorithm="ES256")
    with pytest.raises(TokenError):
        TokenVerifier(issuer=ISSUER, hs256_secret=SECRET).verify(token)
