"""Plain words for a signed-in device (S-72, A-205).

The browser and operating system are read from the user agent saved at sign-in; the
phone app also reports its model name. Location is left out (A-188). This is a label
for the person, not a security check: user agents can be anything.
"""

from __future__ import annotations

import re
from typing import Literal

DeviceType = Literal["phone", "tablet", "computer", "unknown"]

_BROWSERS = (  # order matters: Edge and Opera also say "Chrome"
    ("Edg/", "Edge"),
    ("OPR/", "Opera"),
    ("SamsungBrowser/", "Samsung Internet"),
    ("Firefox/", "Firefox"),
    ("FxiOS/", "Firefox"),
    ("CriOS/", "Chrome"),
    ("Chrome/", "Chrome"),
    ("Safari/", "Safari"),
)
_SYSTEMS = (
    ("Windows", "Windows"),
    ("Android", "Android"),
    ("iPhone", "iPhone"),
    ("iPad", "iPad"),
    ("Mac OS X", "Mac"),
    ("CrOS", "Chromebook"),
    ("Linux", "Linux"),
)
_NAME_OK = re.compile(r"[^\w .,()'+-]", re.UNICODE)


def clean_device_name(raw: str | None) -> str | None:
    """The name the phone app sends, trimmed to something safe to show."""
    if not raw:
        return None
    name = " ".join(_NAME_OK.sub("", raw).split())[:100]
    return name or None


def describe(app: str, user_agent: str | None, device_name: str | None) -> dict[str, str]:
    agent = user_agent or ""
    system = next((label for token, label in _SYSTEMS if token in agent), None)
    if app == "mobile":
        client = "EduConnect app"
    else:
        browser = next((label for token, label in _BROWSERS if token in agent), None)
        client = f"{browser} browser" if browser else "Web browser"
    kind: DeviceType
    if system == "iPad" or (system == "Android" and "Mobile" not in agent and app != "mobile"):
        kind = "tablet"
    elif app == "mobile" or system in ("Android", "iPhone"):
        kind = "phone"
    elif system:
        kind = "computer"
    else:
        kind = "unknown"
    if device_name:
        name = device_name
    elif system:
        name = {"phone": f"{system} phone", "tablet": f"{system} tablet"}.get(
            kind, f"{system} computer" if system not in ("Mac", "Chromebook") else system
        )
    else:
        name = "Unknown device"
    return {"device_name": name, "device_type": kind, "client": client}
