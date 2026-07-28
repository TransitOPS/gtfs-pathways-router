"""Parsed-row normalization boundary, immutable feed records, opaque ``Feed``.

The single ``load`` seam consumes string-keyed row mappings and produces an
immutable :class:`LoadResult`. Step 10's ``_api.load`` composes this function
unchanged. Architecture §4 "Public API", "Public values and deep immutability",
"Row and CSV admissibility", and the C1–C18 mappings are the authority.
"""

from __future__ import annotations

import math
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from enum import StrEnum
from types import MappingProxyType
from typing import Any, TypeAlias, TypeVar

from ._diagnostics import Diagnostic, DiagnosticCode, DiagnosticSeverity

__all__ = ["Feed", "LoadResult", "Row"]

# Public row contract: string keys only. ``sqlite3.Row`` is intentionally not a
# ``Mapping`` and is rejected here; callers convert it with ``dict(row)``.
Row: TypeAlias = Mapping[str, object]

# Module-private construction token. ``Feed.__init__`` rejects callers that do
# not hold this exact object, so direct public construction raises TypeError.
_TOKEN: Any = object()


_T = TypeVar("_T")


class _PathwayMode(StrEnum):
    """C6 pathway_mode mapping. Unknown values collapse to ``UNKNOWN``."""

    WALKWAY = "walkway"
    STAIRS = "stairs"
    MOVING_SIDEWALK = "moving_sidewalk"
    ESCALATOR = "escalator"
    ELEVATOR = "elevator"
    FARE_GATE = "fare_gate"
    EXIT_GATE = "exit_gate"
    UNKNOWN = "unknown"


_PATHWAY_MODE_MAP: Mapping[int, _PathwayMode] = {
    1: _PathwayMode.WALKWAY,
    2: _PathwayMode.STAIRS,
    3: _PathwayMode.MOVING_SIDEWALK,
    4: _PathwayMode.ESCALATOR,
    5: _PathwayMode.ELEVATOR,
    6: _PathwayMode.FARE_GATE,
    7: _PathwayMode.EXIT_GATE,
}


class _Accessibility(StrEnum):
    """C10/C11 wheelchair_boarding mapping."""

    NO_INFORMATION = "no_information"
    POSSIBLE = "possible"
    NOT_POSSIBLE = "not_possible"


@dataclass(frozen=True, slots=True)
class _StopRecord:
    stop_id: str
    name: str | None
    code: str | None
    desc: str | None
    lat: float | None
    lon: float | None
    location_type: int
    wheelchair_boarding: _Accessibility
    level_id: str | None
    parent_station: str | None


@dataclass(frozen=True, slots=True)
class _PathwayRecord:
    pathway_id: str
    mode: _PathwayMode
    from_stop_id: str
    to_stop_id: str
    signposted_as: str | None
    reversed_signposted_as: str | None
    is_bidirectional: bool
    traversal_time: int
    length: float
    stair_count: int
    max_slope: float


@dataclass(frozen=True, slots=True)
class _LevelRecord:
    level_id: str
    index: float
    name: str | None


@dataclass(frozen=True, slots=True)
class LoadResult:
    feed: Feed
    diagnostics: tuple[Diagnostic, ...]


class Feed:
    """Opaque, immutable feed of normalized GTFS rows.

    The constructor requires a private module token; direct public construction
    raises :class:`TypeError`. Obtain instances from :func:`load`. The internal
    records, mappings, and tuples exposed via single-underscore attributes are
    private contracts used by the graph builder (step 7) and tests; no public
    attribute is part of the consumer contract beyond ``isinstance``.
    """

    __slots__ = ("_stops", "_pathways", "_levels")

    _stops: Mapping[str, _StopRecord]
    _pathways: Mapping[str, _PathwayRecord]
    _levels: Mapping[str, _LevelRecord]

    def __init__(
        self,
        token: Any,
        stops: Mapping[str, _StopRecord],
        pathways: Mapping[str, _PathwayRecord],
        levels: Mapping[str, _LevelRecord],
    ) -> None:
        if token is not _TOKEN:
            raise TypeError(
                "Feed cannot be constructed directly; use pathways_router.load()."
            )
        object.__setattr__(self, "_stops", stops)
        object.__setattr__(self, "_pathways", pathways)
        object.__setattr__(self, "_levels", levels)

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError(f"Feed is immutable; cannot set attribute {name!r}")

    def __delattr__(self, name: str) -> None:
        raise AttributeError(f"Feed is immutable; cannot delete attribute {name!r}")


# ---------------------------------------------------------------------------
# Row validation
# ---------------------------------------------------------------------------


def _validate_row(row: object) -> Mapping[str, object]:
    """Validate that ``row`` is a string-keyed ``Mapping``.

    Raises :class:`TypeError` for non-Mapping rows (including ``sqlite3.Row``,
    which is intentionally not a Mapping) and for any non-string key.
    """
    if not isinstance(row, Mapping):
        raise TypeError(
            "Row must be a collections.abc.Mapping[str, object]; got "
            f"{type(row).__name__}"
        )
    for key in row:
        if not isinstance(key, str):
            raise TypeError(
                "Row keys must be strings; got "
                f"{type(key).__name__}: {key!r}"
            )
    return row


# ---------------------------------------------------------------------------
# Scalar coercion helpers
#
# §4 "Row and CSV admissibility": blank/malformed/non-finite optional numerics
# become unset; ``bool`` is malformed in every numeric field except
# ``is_bidirectional`` (handled separately).
# ---------------------------------------------------------------------------


def _blank_to_nil(value: object) -> object:
    """Trim whitespace from string values; collapse blank strings to ``None``."""
    if isinstance(value, str):
        trimmed = value.strip()
        return trimmed or None
    return value


def _to_optional_float(value: object) -> float | None:
    """Coerce ``value`` to a finite float, or return ``None`` when malformed."""
    if value is None:
        return None
    # bool is rejected before int: §4 admissibility.
    if isinstance(value, bool):
        return None
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, int):
        return float(value)
    if isinstance(value, Decimal):
        if not value.is_finite():
            return None
        result = float(value)
        return result if math.isfinite(result) else None
    if isinstance(value, str):
        trimmed = value.strip()
        if not trimmed:
            return None
        try:
            result = float(trimmed)
        except ValueError:
            return None
        return result if math.isfinite(result) else None
    return None


def _to_optional_int(value: object) -> int | None:
    """Coerce ``value`` to an int, or return ``None`` when malformed.

    Float/Decimal inputs must be integer-valued; pure-integer strings are
    parsed; any remainder after the integer portion makes the value malformed.
    """
    if value is None:
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if not math.isfinite(value) or value != math.trunc(value):
            return None
        return int(value)
    if isinstance(value, Decimal):
        if not value.is_finite():
            return None
        truncated = value.to_integral_value()
        if truncated != value:
            return None
        try:
            return int(truncated)
        except (ValueError, InvalidOperation):
            return None
    if isinstance(value, str):
        trimmed = value.strip()
        if not trimmed:
            return None
        try:
            return int(trimmed)
        except ValueError:
            return None
    return None


def _to_optional_id(value: object) -> str | None:
    """Return the trimmed non-blank string form of ``value``, or ``None``."""
    blanked = _blank_to_nil(value)
    if not isinstance(blanked, str) or not blanked:
        return None
    return blanked


def _to_required_id(value: object, kind: str) -> str:
    """Return the trimmed non-blank string form of ``value`` or raise."""
    blanked = _blank_to_nil(value)
    if not isinstance(blanked, str) or not blanked:
        raise ValueError(f"{kind} row has blank or missing id")
    return blanked


def _is_well_formed_utf8(value: str) -> bool:
    """Return True iff ``value`` is a well-formed Unicode scalar sequence.

    A Python ``str`` may hold a lone surrogate (for example ``"\\ud800"`` via
    ``surrogateescape`` or a literal). Such a string is not a well-formed
    scalar sequence and ``.encode("utf-8")`` raises :class:`UnicodeEncodeError`.
    Ordering treats well-formed UTF-8 as a precondition; the feed boundary
    therefore drops the entity with an ``ill_formed_id`` diagnostic rather than
    letting the fault reach ``_ordering`` as a build abort (D5).

    Never uses ``errors="replace"``, ``errors="ignore"``, or ``surrogatepass``:
    replacement would make the encoder non-injective.
    """
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True


def _ill_formed_id_diagnostic(*, entity_type: str, entity_id: str) -> Diagnostic:
    return Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.ILL_FORMED_ID,
        entity_type=entity_type,
        entity_id=entity_id,
        message="Entity id is not valid UTF-8",
    )


def _detail_value(value: object) -> Any:
    """Coerce a raw row value into a Diagnostic-detail-safe form."""
    if isinstance(value, (str, int, float, bool)):
        return value
    return repr(value)


# ---------------------------------------------------------------------------
# Stop normalization
# ---------------------------------------------------------------------------


def _normalize_wheelchair_boarding(
    raw: object, stop_id: str
) -> tuple[_Accessibility, list[Diagnostic]]:
    blanked = _blank_to_nil(raw)
    if blanked is None:
        return _Accessibility.NO_INFORMATION, []
    n = _to_optional_int(blanked)
    if n == 0:
        return _Accessibility.NO_INFORMATION, []
    if n == 1:
        return _Accessibility.POSSIBLE, []
    if n == 2:
        return _Accessibility.NOT_POSSIBLE, []
    return _Accessibility.NO_INFORMATION, [
        Diagnostic(
            severity=DiagnosticSeverity.WARNING,
            code=DiagnosticCode.INVALID_WHEELCHAIR_BOARDING,
            entity_type="stop",
            entity_id=stop_id,
            message="invalid wheelchair_boarding value",
            detail={"raw_value": _detail_value(raw)},
        )
    ]


def _default_stop_name(location_type: int, name: str | None) -> str | None:
    """C14: pathway nodes and boarding areas get default names when absent."""
    if name is not None:
        return name
    if location_type == 3:
        return "Pathway node"
    if location_type == 4:
        return "Boarding area"
    return None


def _parse_stop_row(
    row: Mapping[str, object], diagnostics: list[Diagnostic]
) -> _StopRecord | None:
    stop_id = _to_required_id(row.get("stop_id"), "stop")
    if not _is_well_formed_utf8(stop_id):
        diagnostics.append(
            _ill_formed_id_diagnostic(entity_type="stop", entity_id=stop_id)
        )
        return None
    location_type = _to_optional_int(row.get("location_type")) or 0
    accessibility, wb_diags = _normalize_wheelchair_boarding(
        row.get("wheelchair_boarding"), stop_id
    )
    diagnostics.extend(wb_diags)
    return _StopRecord(
        stop_id=stop_id,
        name=_to_optional_id(row.get("stop_name")),
        code=_to_optional_id(row.get("stop_code")),
        desc=_to_optional_id(row.get("stop_desc")),
        lat=_to_optional_float(row.get("stop_lat")),
        lon=_to_optional_float(row.get("stop_lon")),
        location_type=location_type,
        wheelchair_boarding=accessibility,
        level_id=_to_optional_id(row.get("level_id")),
        parent_station=_to_optional_id(row.get("parent_station")),
    )


def _resolve_coordinates(
    stop: _StopRecord, stops_by_id: Mapping[str, _StopRecord]
) -> tuple[float | None, float | None]:
    """C16: inherit missing coordinates from the parent station element."""
    if stop.lat is not None and stop.lon is not None:
        return stop.lat, stop.lon
    parent_id = stop.parent_station
    if parent_id is None:
        return stop.lat, stop.lon
    parent = stops_by_id.get(parent_id)
    if parent is None:
        return stop.lat, stop.lon
    lat = stop.lat if stop.lat is not None else parent.lat
    lon = stop.lon if stop.lon is not None else parent.lon
    return lat, lon


def _build_stop_records(
    rows: tuple[Mapping[str, object], ...],
    diagnostics: list[Diagnostic],
) -> Mapping[str, _StopRecord]:
    parsed: list[_StopRecord] = []
    for row in rows:
        record = _parse_stop_row(row, diagnostics)
        if record is not None:
            parsed.append(record)
    stops_by_id = _deduplicate(parsed, key=lambda r: r.stop_id, kind="stop")
    # Apply coordinate inheritance and name defaults on the deduplicated set.
    resolved: dict[str, _StopRecord] = {}
    for stop_id, stop in stops_by_id.items():
        lat, lon = _resolve_coordinates(stop, stops_by_id)
        name = _default_stop_name(stop.location_type, stop.name)
        if lat is stop.lat and lon is stop.lon and name is stop.name:
            resolved[stop_id] = stop
        else:
            resolved[stop_id] = _StopRecord(
                stop_id=stop.stop_id,
                name=name,
                code=stop.code,
                desc=stop.desc,
                lat=lat,
                lon=lon,
                location_type=stop.location_type,
                wheelchair_boarding=stop.wheelchair_boarding,
                level_id=stop.level_id,
                parent_station=stop.parent_station,
            )
        if lat is None or lon is None:
            diagnostics.append(
                Diagnostic(
                    severity=DiagnosticSeverity.WARNING,
                    code=DiagnosticCode.MISSING_COORDINATE,
                    entity_type="stop",
                    entity_id=stop_id,
                    message="stop has no resolvable coordinate",
                )
            )
    return MappingProxyType(resolved)


# ---------------------------------------------------------------------------
# Level normalization
# ---------------------------------------------------------------------------


def _parse_level_row(
    row: Mapping[str, object], diagnostics: list[Diagnostic]
) -> _LevelRecord | None:
    level_id = _to_required_id(row.get("level_id"), "level")
    if not _is_well_formed_utf8(level_id):
        diagnostics.append(
            _ill_formed_id_diagnostic(entity_type="level", entity_id=level_id)
        )
        return None
    index = _to_optional_float(row.get("level_index"))
    if index is None:
        index = 0.0
    return _LevelRecord(
        level_id=level_id,
        index=index,
        name=_to_optional_id(row.get("level_name")),
    )


def _build_level_records(
    rows: tuple[Mapping[str, object], ...],
    stops_by_id: Mapping[str, _StopRecord],
    diagnostics: list[Diagnostic],
) -> Mapping[str, _LevelRecord]:
    """C17: only levels referenced by ``stops.level_id`` are retained."""
    parsed: list[_LevelRecord] = []
    for row in rows:
        record = _parse_level_row(row, diagnostics)
        if record is not None:
            parsed.append(record)
    levels_by_id = _deduplicate(parsed, key=lambda r: r.level_id, kind="level")
    referenced: set[str] = {
        stop.level_id for stop in stops_by_id.values() if stop.level_id is not None
    }
    visible: dict[str, _LevelRecord] = {
        lid: lvl for lid, lvl in levels_by_id.items() if lid in referenced
    }
    return MappingProxyType(visible)


# ---------------------------------------------------------------------------
# Pathway normalization
# ---------------------------------------------------------------------------


def _normalize_pathway_mode(
    raw: object, pathway_id: str
) -> tuple[_PathwayMode, list[Diagnostic]]:
    n = _to_optional_int(raw)
    mode = _PATHWAY_MODE_MAP.get(n) if n is not None else None
    if mode is not None:
        return mode, []
    return _PathwayMode.UNKNOWN, [
        Diagnostic(
            severity=DiagnosticSeverity.WARNING,
            code=DiagnosticCode.UNKNOWN_PATHWAY_MODE,
            entity_type="pathway",
            entity_id=pathway_id,
            message="unknown pathway_mode",
            detail={"raw_mode": _detail_value(raw)},
        )
    ]


def _normalize_bidirectional(raw: object) -> bool:
    """C3: bidirectional iff value is exactly 1.

    §4 admissibility: ``True`` → canonical 1, ``False`` → canonical 0; both are
    accepted without diagnostic. ``bool`` is checked before ``int``.
    """
    if isinstance(raw, bool):
        return raw
    n = _to_optional_int(raw)
    return n == 1


def _invalid_endpoint_location_type(location_type: int | None) -> bool:
    """C8/D5: location_type 1 (station) or >=5 cannot be a pathway endpoint."""
    if location_type is None:
        return False
    return location_type == 1 or location_type >= 5


def _parse_pathway_row(
    row: Mapping[str, object],
    stops_by_id: Mapping[str, _StopRecord],
    diagnostics: list[Diagnostic],
) -> _PathwayRecord | None:
    """Normalize a pathway row, or return ``None`` if the row is dropped.

    Dropped rows still emit any applicable diagnostic that does not require a
    built record (blank id short-circuits because no entity id is available).
    """
    raw_id = row.get("pathway_id")
    pathway_id = _to_optional_id(raw_id)
    if pathway_id is None:
        diagnostics.append(
            Diagnostic(
                severity=DiagnosticSeverity.WARNING,
                code=DiagnosticCode.BLANK_PATHWAY_ID,
                entity_type="pathway",
                entity_id=None,
                message="blank or absent pathway_id",
            )
        )
        return None
    if not _is_well_formed_utf8(pathway_id):
        diagnostics.append(
            _ill_formed_id_diagnostic(entity_type="pathway", entity_id=pathway_id)
        )
        return None
    # Per-row mode check: emit the diagnostic even if endpoint checks drop
    # the record below, so callers see every applicable fault.
    mode, mode_diags = _normalize_pathway_mode(row.get("pathway_mode"), pathway_id)
    diagnostics.extend(mode_diags)

    from_id = _to_optional_id(row.get("from_stop_id"))
    to_id = _to_optional_id(row.get("to_stop_id"))
    from_stop = stops_by_id.get(from_id) if from_id is not None else None
    to_stop = stops_by_id.get(to_id) if to_id is not None else None
    dropped = False
    if _invalid_endpoint_location_type(
        from_stop.location_type if from_stop is not None else None
    ) or _invalid_endpoint_location_type(
        to_stop.location_type if to_stop is not None else None
    ):
        diagnostics.append(
            Diagnostic(
                severity=DiagnosticSeverity.WARNING,
                code=DiagnosticCode.INVALID_ENDPOINT_LOCATION_TYPE,
                entity_type="pathway",
                entity_id=pathway_id,
                message="pathway endpoint has invalid location_type",
            )
        )
        dropped = True
    if from_stop is None or to_stop is None or from_id is None or to_id is None:
        diagnostics.append(
            Diagnostic(
                severity=DiagnosticSeverity.WARNING,
                code=DiagnosticCode.MISSING_ENDPOINT,
                entity_type="pathway",
                entity_id=pathway_id,
                message="pathway endpoint does not reference a known stop",
            )
        )
        dropped = True
    if dropped:
        return None
    assert from_id is not None
    assert to_id is not None
    return _PathwayRecord(
        pathway_id=pathway_id,
        mode=mode,
        from_stop_id=from_id,
        to_stop_id=to_id,
        signposted_as=_to_optional_id(row.get("signposted_as")),
        reversed_signposted_as=_to_optional_id(row.get("reversed_signposted_as")),
        is_bidirectional=_normalize_bidirectional(row.get("is_bidirectional")),
        traversal_time=_to_optional_int(row.get("traversal_time")) or 0,
        length=_to_optional_float(row.get("length")) or 0.0,
        stair_count=_to_optional_int(row.get("stair_count")) or 0,
        max_slope=_to_optional_float(row.get("max_slope")) or 0.0,
    )


def _build_pathway_records(
    rows: tuple[Mapping[str, object], ...],
    stops_by_id: Mapping[str, _StopRecord],
    diagnostics: list[Diagnostic],
) -> Mapping[str, _PathwayRecord]:
    parsed: list[_PathwayRecord] = []
    for row in rows:
        record = _parse_pathway_row(row, stops_by_id, diagnostics)
        if record is not None:
            parsed.append(record)
    pathways_by_id = _deduplicate(parsed, key=lambda r: r.pathway_id, kind="pathway")
    return MappingProxyType(pathways_by_id)


# ---------------------------------------------------------------------------
# Cross-entity validation: unresolvable level, orphan boarding area
# ---------------------------------------------------------------------------


def _check_unresolvable_levels(
    stops_by_id: Mapping[str, _StopRecord],
    levels_by_id: Mapping[str, _LevelRecord],
    diagnostics: list[Diagnostic],
) -> None:
    for stop in stops_by_id.values():
        if stop.level_id is None:
            continue
        if stop.level_id not in levels_by_id:
            diagnostics.append(
                Diagnostic(
                    severity=DiagnosticSeverity.WARNING,
                    code=DiagnosticCode.UNRESOLVABLE_LEVEL,
                    entity_type="stop",
                    entity_id=stop.stop_id,
                    message="stop references an absent level_id",
                    detail={"level_id": stop.level_id},
                )
            )


def _check_orphan_boarding_areas(
    stops_by_id: Mapping[str, _StopRecord],
    diagnostics: list[Diagnostic],
) -> None:
    """C15: a boarding area's parent must be a stop (location_type=0)."""
    for stop in stops_by_id.values():
        if stop.location_type != 4:
            continue
        parent_id = stop.parent_station
        parent = stops_by_id.get(parent_id) if parent_id is not None else None
        if parent is None or parent.location_type != 0:
            diagnostics.append(
                Diagnostic(
                    severity=DiagnosticSeverity.WARNING,
                    code=DiagnosticCode.ORPHAN_BOARDING_AREA,
                    entity_type="boarding_area",
                    entity_id=stop.stop_id,
                    message="boarding area parent is not a stop",
                    detail={
                        "parent_station": parent_id if parent_id is not None else ""
                    },
                )
            )


# ---------------------------------------------------------------------------
# Order-independent duplicate detection
# ---------------------------------------------------------------------------


def _deduplicate(
    records: Iterable[_T],
    *,
    key: Any,
    kind: str,
) -> dict[str, _T]:
    """Canonicalize records by ``key`` and deduplicate or raise.

    Exact-equal records collapse to a single entry; any conflicting record
    (same key, different canonical content) raises :class:`ValueError`.
    Comparison uses the dataclass-defined equality of the records, so the
    outcome is independent of source row order.
    """
    keyed: dict[str, _T] = {}
    for record in records:
        record_id = key(record)
        existing = keyed.get(record_id)
        if existing is None:
            keyed[record_id] = record
            continue
        if existing != record:
            raise ValueError(
                f"Conflicting duplicate {kind} id {record_id!r}: "
                f"{existing!r} vs {record!r}"
            )
        # Exact duplicate: drop the later occurrence.
    return keyed


# ---------------------------------------------------------------------------
# Production seam
# ---------------------------------------------------------------------------


def load(
    *,
    stops: Iterable[Row],
    pathways: Iterable[Row],
    levels: Iterable[Row] = (),
) -> LoadResult:
    """Normalize caller-provided rows into an immutable :class:`LoadResult`.

    Each iterable is consumed exactly once. Rows must be string-keyed mappings;
    non-Mapping rows and rows with non-string keys raise :class:`TypeError`.
    Exact duplicate entities deduplicate; conflicting duplicate IDs raise
    :class:`ValueError` independent of source order. The returned ``Feed``
    holds only tuples, frozen records, and read-only mappings built from
    private copies — no caller-owned collection remains reachable.
    """
    diagnostics: list[Diagnostic] = []

    stop_rows = tuple(_validate_row(row) for row in stops)
    pathway_rows = tuple(_validate_row(row) for row in pathways)
    level_rows = tuple(_validate_row(row) for row in levels)

    stops_by_id = _build_stop_records(stop_rows, diagnostics)
    levels_by_id = _build_level_records(level_rows, stops_by_id, diagnostics)
    pathways_by_id = _build_pathway_records(pathway_rows, stops_by_id, diagnostics)

    _check_unresolvable_levels(stops_by_id, levels_by_id, diagnostics)
    _check_orphan_boarding_areas(stops_by_id, diagnostics)

    feed = Feed(_TOKEN, stops_by_id, pathways_by_id, levels_by_id)
    return LoadResult(feed=feed, diagnostics=tuple(diagnostics))
