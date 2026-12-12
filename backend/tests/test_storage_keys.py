"""Supabase Storage request headers for legacy and new-format service keys."""

from services.storage import SupabaseStorage


def test_new_secret_key_goes_in_apikey_header_only() -> None:
    storage = SupabaseStorage("https://ref.supabase.co", "sb_secret_example", "bucket")
    assert storage._headers == {"apikey": "sb_secret_example"}


def test_legacy_jwt_service_key_is_also_a_bearer_token() -> None:
    storage = SupabaseStorage("https://ref.supabase.co", "eyJlegacy.jwt.key", "bucket")
    assert storage._headers == {
        "apikey": "eyJlegacy.jwt.key",
        "Authorization": "Bearer eyJlegacy.jwt.key",
    }
