"""The route list the frontend contract test reads is current (Phase 11)."""

from __future__ import annotations

from flask import Flask

from tasks.export_routes import TARGET, render


def test_frontend_route_list_matches_the_api(app: Flask) -> None:
    assert TARGET.read_text(encoding="utf-8") == render(app), (
        "The API's routes changed: run `python -m tasks.export_routes` and commit the file."
    )
