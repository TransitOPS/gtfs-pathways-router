"""Diagnostic enums and the deeply immutable :class:`Diagnostic` value."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from enum import StrEnum
from types import MappingProxyType
from typing import Any

__all__ = ["Diagnostic", "DiagnosticCode", "DiagnosticSeverity"]


class DiagnosticSeverity(StrEnum):
    ERROR = "error"
    WARNING = "warning"


class DiagnosticCode(StrEnum):
    BLANK_PATHWAY_ID = "blank_pathway_id"
    INVALID_ENDPOINT_LOCATION_TYPE = "invalid_endpoint_location_type"
    MISSING_ENDPOINT = "missing_endpoint"
    UNKNOWN_PATHWAY_MODE = "unknown_pathway_mode"
    INVALID_WHEELCHAIR_BOARDING = "invalid_wheelchair_boarding"
    MISSING_COORDINATE = "missing_coordinate"
    UNRESOLVABLE_LEVEL = "unresolvable_level"
    ORPHAN_BOARDING_AREA = "orphan_boarding_area"
    ILL_FORMED_ID = "ill_formed_id"


def _freeze_detail(value: Any) -> Any:
    """Recursively copy ``value`` into immutable tuples, scalars, and mappings.

    Unsupported mutable or custom detail values raise :class:`TypeError`.
    """
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, Mapping):
        frozen: dict[str, Any] = {}
        for key, item in value.items():
            if not isinstance(key, str):
                raise TypeError(
                    "Diagnostic detail mapping keys must be strings; got "
                    f"{type(key).__name__}: {key!r}"
                )
            frozen[key] = _freeze_detail(item)
        return MappingProxyType(frozen)
    if isinstance(value, tuple):
        return tuple(_freeze_detail(item) for item in value)
    raise TypeError(
        "Diagnostic detail values must be strings, integers, floats, booleans, "
        f"tuples, or string-keyed mappings; got {type(value).__name__}"
    )


@dataclass(frozen=True, slots=True)
class Diagnostic:
    severity: DiagnosticSeverity
    code: DiagnosticCode
    entity_type: str
    entity_id: str | None
    message: str
    detail: Mapping[str, object] | None = field(default=None)

    def __post_init__(self) -> None:
        if self.detail is None:
            return
        if not isinstance(self.detail, Mapping):
            raise TypeError(
                "Diagnostic.detail must be a string-keyed mapping or None; got "
                f"{type(self.detail).__name__}"
            )
        # Replace the caller-owned mapping with a recursively frozen copy so
        # no mutable collection remains reachable.
        object.__setattr__(self, "detail", _freeze_detail(self.detail))
