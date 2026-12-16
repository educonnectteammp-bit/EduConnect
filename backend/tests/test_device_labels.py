"""Plain words for signed-in devices (S-72, A-205)."""

from __future__ import annotations

import pytest

from services.device_labels import clean_device_name, describe

IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
)
ANDROID_CHROME = (
    "Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0 Mobile Safari/537.36"
)
ANDROID_TABLET = (
    "Mozilla/5.0 (Linux; Android 14; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0 Safari/537.36"
)
MAC_FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.1; rv:133.0) Gecko/20100101 Firefox/133.0"


@pytest.mark.parametrize(
    ("app", "agent", "name", "kind", "client"),
    [
        ("portal", IPHONE, "iPhone phone", "phone", "Safari browser"),
        ("portal", ANDROID_CHROME, "Android phone", "phone", "Chrome browser"),
        ("portal", ANDROID_TABLET, "Android tablet", "tablet", "Chrome browser"),
        ("staff", MAC_FIREFOX, "Mac", "computer", "Firefox browser"),
        ("mobile", "okhttp/4.12.0", "Unknown device", "phone", "EduConnect app"),
        ("portal", None, "Unknown device", "unknown", "Web browser"),
    ],
)
def test_describe(app: str, agent: str | None, name: str, kind: str, client: str) -> None:
    assert describe(app, agent, None) == {
        "device_name": name,
        "device_type": kind,
        "client": client,
    }


def test_the_app_reported_name_wins() -> None:
    assert describe("mobile", "okhttp/4.12.0", "Pixel 8")["device_name"] == "Pixel 8"


def test_clean_device_name() -> None:
    assert clean_device_name(None) is None
    assert clean_device_name("   ") is None
    assert clean_device_name("<script>Pixel</script>") == "scriptPixelscript"
    assert clean_device_name("Galaxy  A54 (5G)") == "Galaxy A54 (5G)"
    assert len(clean_device_name("x" * 300) or "") == 100
