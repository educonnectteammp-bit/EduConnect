from __future__ import annotations

import pytest

from config import ConfigError, load_settings

PROD_OK = {
    "APP_ENV": "production",
    "SECRET_KEY": "x" * 48,
    "DATABASE_URL": "postgresql://user:pw@db.example.com:5432/postgres",
    "CORS_ORIGINS": "https://admin.educonnect.example,https://portal.educonnect.example",
}


def test_development_defaults() -> None:
    settings = load_settings({"APP_ENV": "development"})
    assert settings.debug is True
    assert settings.log_format == "text"
    assert settings.api_prefix == "/api/v1"
    assert settings.cors_origins == ("http://localhost:5173", "http://localhost:5174")
    assert len(settings.secret_key) >= 32  # generated per process
    assert settings.database_configured is False


def test_valid_production_settings() -> None:
    settings = load_settings(PROD_OK)
    assert settings.is_production
    assert settings.debug is False
    assert settings.db_sslmode == "require"
    assert settings.log_format == "json"


@pytest.mark.parametrize(
    ("override", "message"),
    [
        ({"SECRET_KEY": ""}, "SECRET_KEY"),
        ({"SECRET_KEY": "short"}, "SECRET_KEY"),
        ({"DATABASE_URL": ""}, "DATABASE_URL is required"),
        ({"DATABASE_URL": "mysql://x"}, "postgresql://"),
        ({"CORS_ORIGINS": ""}, "CORS_ORIGINS is required"),
        ({"CORS_ORIGINS": "*"}, "'*' is not allowed"),
        ({"CORS_ORIGINS": "http://admin.example"}, "must use https"),
        ({"CORS_ORIGINS": "https://admin.example/path"}, "must look like"),
        ({"DEBUG": "true"}, "DEBUG must be off"),
        ({"DB_SSLMODE": "disable"}, "DB_SSLMODE"),
    ],
)
def test_production_rejects_insecure_settings(override: dict[str, str], message: str) -> None:
    with pytest.raises(ConfigError, match=message):
        load_settings({**PROD_OK, **override})


def test_wildcard_cors_rejected_everywhere() -> None:
    with pytest.raises(ConfigError, match="not allowed"):
        load_settings({"APP_ENV": "development", "CORS_ORIGINS": "*"})


def test_unknown_environment_rejected() -> None:
    with pytest.raises(ConfigError, match="APP_ENV"):
        load_settings({"APP_ENV": "staging-ish"})


def test_trailing_slash_on_origin_is_normalised() -> None:
    settings = load_settings({"APP_ENV": "development", "CORS_ORIGINS": "http://localhost:5173/"})
    assert settings.cors_origins == ("http://localhost:5173",)


def test_bad_integer_rejected() -> None:
    with pytest.raises(ConfigError, match="DB_POOL_MAX_SIZE"):
        load_settings({"APP_ENV": "development", "DB_POOL_MAX_SIZE": "many"})
