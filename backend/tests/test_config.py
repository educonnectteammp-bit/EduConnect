from __future__ import annotations

import pytest

from config import ConfigError, load_settings

PROD_OK = {
    "APP_ENV": "production",
    "SECRET_KEY": "x" * 48,
    "DATABASE_URL": "postgresql://user:pw@db.example.com:5432/postgres",
    "CORS_ORIGINS": "https://admin.educonnect.example,https://portal.educonnect.example",
    "SUPABASE_URL": "https://project.supabase.co",
    "SUPABASE_ANON_KEY": "public-anon-key",
    "SUPABASE_SERVICE_ROLE_KEY": "server-only-service-key",
    "STAFF_APP_URL": "https://admin.educonnect.example",
    "PORTAL_APP_URL": "https://portal.educonnect.example",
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
    assert settings.auth_configured
    assert settings.trusted_proxy_count == 1  # Render's proxy
    assert settings.supabase_url == "https://project.supabase.co"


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
        ({"SUPABASE_URL": ""}, "SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY"),
        ({"SUPABASE_SERVICE_ROLE_KEY": ""}, "SUPABASE_SERVICE_ROLE_KEY"),
        ({"SUPABASE_URL": "http://project.supabase.co"}, "SUPABASE_URL must use https"),
        ({"SUPABASE_URL": "https://project.supabase.co/rest"}, "SUPABASE_URL must look like"),
        ({"PORTAL_APP_URL": "http://portal.example"}, "PORTAL_APP_URL must use https"),
        ({"STAFF_APP_URL": "admin.example"}, "STAFF_APP_URL must be an absolute"),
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


def test_auth_settings_are_optional_outside_production() -> None:
    settings = load_settings({"APP_ENV": "development"})
    assert settings.auth_configured is False
    assert settings.staff_app_url == "http://localhost:5173"
    assert settings.portal_app_url == "http://localhost:5174"
    assert settings.trusted_proxy_count == 0


def test_supabase_url_trailing_slash_normalised() -> None:
    settings = load_settings({"APP_ENV": "development", "SUPABASE_URL": "https://p.supabase.co/"})
    assert settings.supabase_url == "https://p.supabase.co"
