"""Typed shapes returned by the health endpoints."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

CheckState = Literal["ok", "not_configured", "unavailable", "error"]


@dataclass(frozen=True)
class DependencyCheck:
    name: str
    status: CheckState
    details: dict[str, Any] = field(default_factory=dict)

    @property
    def healthy(self) -> bool:
        return self.status == "ok"


@dataclass(frozen=True)
class ReadinessReport:
    checks: list[DependencyCheck]

    @property
    def ready(self) -> bool:
        return all(check.healthy for check in self.checks)

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": "ready" if self.ready else "not_ready",
            "checks": {
                check.name: {"status": check.status, **check.details} for check in self.checks
            },
        }
