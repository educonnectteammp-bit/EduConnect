"""Write the API's route list for the frontend contract test (Phase 11).

    python -m tasks.export_routes

The file is packages/api-client/src/contract/backend-routes.json. The API client's
tests check that every request the client can make matches one of these routes, so a
renamed or removed endpoint fails the frontend tests instead of a screen at run time.
tests/test_api_contract.py fails when the file is out of date.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from flask import Flask

ROOT = Path(__file__).resolve().parents[2]
TARGET = ROOT / "packages" / "api-client" / "src" / "contract" / "backend-routes.json"
METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")


def routes(app: Flask) -> list[dict[str, str]]:
    prefix = app.extensions["settings"].api_prefix
    found = {
        (rule.rule, method)
        for rule in app.url_map.iter_rules()
        if rule.rule.startswith(prefix)
        for method in rule.methods or ()
        if method in METHODS
    }
    return [{"method": m, "path": p} for p, m in sorted(found)]


def render(app: Flask) -> str:
    return json.dumps(routes(app), indent=2) + "\n"


def main() -> int:
    from app import create_app
    from config import load_settings

    settings = load_settings({"APP_ENV": "testing", "LOG_LEVEL": "WARNING"})
    app = create_app(settings)
    try:
        TARGET.parent.mkdir(parents=True, exist_ok=True)
        TARGET.write_text(render(app), encoding="utf-8", newline="\n")
    finally:
        app.extensions["database"].close()
    print(f"Wrote {TARGET.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
