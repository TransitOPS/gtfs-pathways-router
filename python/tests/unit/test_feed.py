"""Unit tests for ``_feed`` row normalization, immutable records, and ``Feed``.

Covers AC-3, AC-4, AC-7, AC-8, AC-9, INV-002, INV-005, CRIT-002, CRIT-003,
CRIT-006, CRIT-007, CRIT-008, CRIT-012.
"""

from __future__ import annotations

import dataclasses
import sqlite3
from collections.abc import Iterable, Iterator
from types import MappingProxyType
from typing import Any

import pytest

from pathways_router import Diagnostic, DiagnosticCode, DiagnosticSeverity, _feed
from pathways_router._feed import Feed, LoadResult, Row, load
from tests._feed_builder import level_row, pathway_row, stop_row

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _by_code(
    diagnostics: Iterable[Diagnostic],
) -> dict[DiagnosticCode, list[Diagnostic]]:
    grouped: dict[DiagnosticCode, list[Diagnostic]] = {}
    for diag in diagnostics:
        grouped.setdefault(diag.code, []).append(diag)
    return grouped


def _feed_stop_ids(feed: Feed) -> list[str]:
    return list(feed._stops.keys())


def _feed_pathway_ids(feed: Feed) -> list[str]:
    return list(feed._pathways.keys())


def _feed_level_ids(feed: Feed) -> list[str]:
    return list(feed._levels.keys())


# ---------------------------------------------------------------------------
# Public surface
# ---------------------------------------------------------------------------


def test_row_alias_is_mapping_of_str_to_object() -> None:
    # Row is intentionally a typing alias; verify it accepts mappings.
    row: Row = {"stop_id": "S1"}
    assert isinstance(row, dict)
    assert row["stop_id"] == "S1"


def test_init_re_exports_public_facade_functions() -> None:
    """cross-step-contract: _api.load is the public seam (step 10)."""
    import pathways_router

    for name in ("load", "load_files", "build", "plan", "route"):
        assert name in pathways_router.__all__
        assert callable(getattr(pathways_router, name))


def test_init_re_exports_step_2_concrete_names() -> None:
    import pathways_router

    for name in ("Row", "Feed", "LoadResult"):
        assert name in pathways_router.__all__
        assert hasattr(pathways_router, name)
    # Step 1 names remain re-exported.
    for name in (
        "Diagnostic",
        "DiagnosticCode",
        "DiagnosticSeverity",
        "PathwaysRouterError",
        "RoutingError",
        "NoPathError",
        "SameOriginAndDestinationError",
        "UnknownElementError",
        "FeedFileError",
    ):
        assert name in pathways_router.__all__


def test_feed_module_only_imports_diagnostics() -> None:
    """CRIT-003: _feed imports ``_diagnostics`` only (no _api, no __init__)."""
    import inspect

    source = inspect.getsource(_feed)
    # The runtime import graph in Architecture §4 mandates: _feed -> _diagnostics
    assert "from ._diagnostics import" in source
    for forbidden in (
        "from . import",
        "from ._api",
        "from ._csv",
        "from ._preferences",
        "from ._geometry",
        "from ._ordering",
        "from ._graph",
        "from ._traversal",
        "from ._search",
        "from ._itinerary",
        "import pathways_router",
    ):
        assert (
            forbidden not in source
        ), f"_feed references forbidden import: {forbidden!r}"


# ---------------------------------------------------------------------------
# Empty feed, basic shape
# ---------------------------------------------------------------------------


def test_load_with_empty_inputs_returns_empty_feed_no_diagnostics() -> None:
    result = load(stops=[], pathways=[])
    assert isinstance(result, LoadResult)
    assert isinstance(result.feed, Feed)
    assert result.diagnostics == ()
    assert _feed_stop_ids(result.feed) == []
    assert _feed_pathway_ids(result.feed) == []
    assert _feed_level_ids(result.feed) == []


def test_load_result_is_frozen_slotted_dataclass() -> None:
    fields = {f.name for f in dataclasses.fields(LoadResult)}
    assert fields == {"feed", "diagnostics"}
    result = load(stops=[], pathways=[])
    with pytest.raises(dataclasses.FrozenInstanceError):
        result.feed = result.feed  # type: ignore[misc]
    with pytest.raises(dataclasses.FrozenInstanceError):
        result.diagnostics = ()  # type: ignore[misc]
    assert hasattr(LoadResult, "__slots__")


# ---------------------------------------------------------------------------
# Row admissibility: TypeError cases (AC-7, AC-9)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad_row_factory",
    [
        lambda: None,
        lambda: ["stop_id", "S1"],
        lambda: ("stop_id", "S1"),
        lambda: "stop_id=S1",
        lambda: 42,
        lambda: _sqlite_row(),
    ],
)
def test_load_rejects_non_mapping_row_with_type_error(
    bad_row_factory: Any,
) -> None:
    """sqlite3.Row is intentionally not a Mapping; callers convert with dict(row)."""
    with pytest.raises(TypeError):
        load(stops=[bad_row_factory()], pathways=[])


def _sqlite_row() -> sqlite3.Row:
    import typing

    conn = sqlite3.connect(":memory:")
    cur = conn.execute("CREATE TABLE t(c TEXT)")
    cur.execute("INSERT INTO t VALUES ('x')")
    row = cur.execute("SELECT c FROM t").fetchone()
    assert row is not None
    return typing.cast(sqlite3.Row, row)


def test_load_rejects_non_string_key_with_type_error() -> None:
    bad: dict[Any, Any] = {1: "x", "stop_id": "S1"}
    with pytest.raises(TypeError):
        load(stops=[bad], pathways=[])


def test_load_rejects_non_string_key_in_pathways() -> None:
    bad: dict[Any, Any] = {1: "x", "pathway_id": "PW1"}
    with pytest.raises(TypeError):
        load(stops=[stop_row()], pathways=[bad])


def test_load_rejects_non_string_key_in_levels() -> None:
    bad: dict[Any, Any] = {1: "x", "level_id": "L1"}
    with pytest.raises(TypeError):
        load(stops=[], pathways=[], levels=[bad])


# ---------------------------------------------------------------------------
# Unknown keys ignored
# ---------------------------------------------------------------------------


def test_load_ignores_unknown_string_keys() -> None:
    row = stop_row(extra_column="ignored", note="anything")
    result = load(stops=[row], pathways=[])
    stop = result.feed._stops["S1"]
    assert stop.stop_id == "S1"
    assert not hasattr(stop, "extra_column")


# ---------------------------------------------------------------------------
# One-pass iterable consumption (AC-7, cross-step-contract)
# ---------------------------------------------------------------------------


class _OnceIterator:
    """Iterator that records whether it was consumed more than once."""

    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self._rows = rows
        self._iter: Iterator[dict[str, Any]] | None = None
        self.consumed_count = 0

    def __iter__(self) -> Iterator[dict[str, Any]]:
        if self._iter is None:
            self._iter = iter(self._rows)
            self.consumed_count += 1
            return self._iter
        raise RuntimeError("one-pass iterable consumed twice")


def test_load_consumes_stops_iterator_exactly_once() -> None:
    rows = [stop_row()]
    once = _OnceIterator(rows)
    load(stops=once, pathways=[])
    assert once.consumed_count == 1


def test_load_consumes_pathways_iterator_exactly_once() -> None:
    rows = [pathway_row()]
    once = _OnceIterator(rows)
    load(stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")], pathways=once)
    assert once.consumed_count == 1


def test_load_consumes_levels_iterator_exactly_once() -> None:
    rows = [level_row()]
    once = _OnceIterator(rows)
    load(
        stops=[stop_row(level_id="L1")],
        pathways=[],
        levels=once,
    )
    assert once.consumed_count == 1


# ---------------------------------------------------------------------------
# Source mutation isolation (INV-002, cross-step-contract)
# ---------------------------------------------------------------------------


def test_load_does_not_retain_caller_collections() -> None:
    row = stop_row()
    result = load(stops=[row], pathways=[])
    stop = result.feed._stops["S1"]
    # Mutating the caller dict cannot change the stored record.
    row["stop_id"] = "MUT"
    row["stop_name"] = "Mut"
    row["stop_lat"] = 0.0
    assert stop.stop_id == "S1"
    assert stop.name == "Stop One"
    assert stop.lat == 39.95


def test_load_does_not_retain_caller_pathway_collections() -> None:
    row = pathway_row()
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[row],
    )
    pw = result.feed._pathways["PW1"]
    row["pathway_id"] = "MUT"
    row["pathway_mode"] = 99
    assert pw.pathway_id == "PW1"
    assert pw.mode == _feed._PathwayMode.WALKWAY


def test_load_does_not_retain_caller_level_collections() -> None:
    row = level_row()
    result = load(
        stops=[stop_row(level_id="L1")],
        pathways=[],
        levels=[row],
    )
    lvl = result.feed._levels["L1"]
    row["level_id"] = "MUT"
    row["level_name"] = "Mut"
    assert lvl.level_id == "L1"
    assert lvl.name == "Street"


def test_load_with_mapping_proxy_input_does_not_mutate_caller() -> None:
    """Frozen read-only Mapping input is accepted unchanged."""
    row = MappingProxyType(stop_row())
    result = load(stops=[row], pathways=[])
    assert _feed_stop_ids(result.feed) == ["S1"]


def test_load_result_diagnostics_tuple_is_always_a_tuple() -> None:
    """LoadResult's diagnostics is a tuple even when empty or populated."""
    empty = load(stops=[], pathways=[])
    assert isinstance(empty.diagnostics, tuple)
    assert empty.diagnostics == ()
    populated = load(
        stops=[stop_row()],
        pathways=[pathway_row(pathway_id=None)],
    )
    assert isinstance(populated.diagnostics, tuple)
    assert len(populated.diagnostics) >= 1


# ---------------------------------------------------------------------------
# Pathway mode mapping (C1, C6)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw_mode,expected",
    [
        (1, _feed._PathwayMode.WALKWAY),
        (2, _feed._PathwayMode.STAIRS),
        (3, _feed._PathwayMode.MOVING_SIDEWALK),
        (4, _feed._PathwayMode.ESCALATOR),
        (5, _feed._PathwayMode.ELEVATOR),
        (6, _feed._PathwayMode.FARE_GATE),
        (7, _feed._PathwayMode.EXIT_GATE),
    ],
)
@pytest.mark.contract("C1")
def test_pathway_mode_maps_to_known_enum(
    raw_mode: int, expected: _feed._PathwayMode
) -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[pathway_row(pathway_mode=raw_mode)],
    )
    pw = result.feed._pathways["PW1"]
    assert pw.mode == expected
    assert result.diagnostics == ()


@pytest.mark.parametrize(
    "raw_mode",
    [0, 8, 99, -1, None, "", "garbage", "1.5", 1.5, True, False],
)
@pytest.mark.contract("C6")
def test_unknown_pathway_mode_emits_diagnostic_and_unknown_mode(
    raw_mode: object,
) -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[pathway_row(pathway_mode=raw_mode)],
    )
    pw = result.feed._pathways["PW1"]
    assert pw.mode == _feed._PathwayMode.UNKNOWN
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.UNKNOWN_PATHWAY_MODE in by_code
    diag = by_code[DiagnosticCode.UNKNOWN_PATHWAY_MODE][0]
    assert diag.severity is DiagnosticSeverity.WARNING
    assert diag.entity_type == "pathway"
    assert diag.entity_id == "PW1"
    assert diag.detail is not None
    assert "raw_mode" in diag.detail


def test_pathway_mode_string_integer_is_accepted() -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[pathway_row(pathway_mode="2")],
    )
    assert result.feed._pathways["PW1"].mode == _feed._PathwayMode.STAIRS
    assert result.diagnostics == ()


# ---------------------------------------------------------------------------
# Bidirectional (C3) including bool exception
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw,expected",
    [
        (1, True),
        ("1", True),
        (1.0, True),
        (0, False),
        ("0", False),
        (2, False),
        (-1, False),
        (None, False),
        ("", False),
        ("garbage", False),
    ],
)
@pytest.mark.contract("C3")
def test_is_bidirectional_is_true_iff_value_exactly_one(
    raw: object, expected: bool
) -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[pathway_row(is_bidirectional=raw)],
    )
    assert result.feed._pathways["PW1"].is_bidirectional is expected


@pytest.mark.parametrize("raw,expected", [(True, True), (False, False)])
def test_is_bidirectional_bool_exception_true_one_false_zero(
    raw: bool, expected: bool
) -> None:
    """§4 admissibility: bool True → canonical 1, False → 0 in is_bidirectional."""
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[pathway_row(is_bidirectional=raw)],
    )
    assert result.feed._pathways["PW1"].is_bidirectional is expected
    # Bool in is_bidirectional produces no diagnostic.
    assert result.diagnostics == ()


# ---------------------------------------------------------------------------
# Numeric admissibility: absent vs zero (C4)
# ---------------------------------------------------------------------------


@pytest.mark.contract("C4")
def test_unset_pathway_numeric_fields_match_zero_defaults() -> None:
    """C4: absent and zero are indistinguishable after mapping."""
    rows_minimal = [
        pathway_row(pathway_id="A"),
    ]
    rows_zero = [
        pathway_row(
            pathway_id="B",
            traversal_time=0,
            length=0.0,
            stair_count=0,
            max_slope=0.0,
        ),
    ]
    stops = [stop_row(stop_id="S1"), stop_row(stop_id="S2")]
    res_min = load(stops=stops, pathways=rows_minimal)
    res_zero = load(stops=stops, pathways=rows_zero)
    a = res_min.feed._pathways["A"]
    b = res_zero.feed._pathways["B"]
    assert a.traversal_time == b.traversal_time == 0
    assert a.length == b.length == 0.0
    assert a.stair_count == b.stair_count == 0
    assert a.max_slope == b.max_slope == 0.0


@pytest.mark.parametrize(
    "field,value",
    [
        ("traversal_time", True),
        ("traversal_time", False),
        ("length", True),
        ("length", False),
        ("stair_count", True),
        ("stair_count", False),
        ("max_slope", True),
        ("max_slope", False),
    ],
)
def test_bool_in_numeric_pathway_field_falls_back_to_default(
    field: str, value: bool
) -> None:
    """§4: bool in any numeric field other than is_bidirectional is malformed/unset."""
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[pathway_row(pathway_id="PW1", **{field: value})],
    )
    pw = result.feed._pathways["PW1"]
    if field == "traversal_time":
        assert pw.traversal_time == 0
    elif field == "length":
        assert pw.length == 0.0
    elif field == "stair_count":
        assert pw.stair_count == 0
    elif field == "max_slope":
        assert pw.max_slope == 0.0


def test_non_finite_length_falls_back_to_zero() -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[
            pathway_row(length=float("nan")),
            pathway_row(pathway_id="PW2", length=float("inf")),
        ],
    )
    assert result.feed._pathways["PW1"].length == 0.0
    assert result.feed._pathways["PW2"].length == 0.0


def test_string_numeric_pathway_fields_are_parsed() -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[
            pathway_row(
                traversal_time="12",
                length="3.5",
                stair_count="4",
                max_slope="0.10",
            )
        ],
    )
    pw = result.feed._pathways["PW1"]
    assert pw.traversal_time == 12
    assert pw.length == 3.5
    assert pw.stair_count == 4
    assert pw.max_slope == 0.10


def test_float_with_fraction_in_integer_field_falls_back_to_default() -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[pathway_row(traversal_time=1.5, stair_count=2.5)],
    )
    pw = result.feed._pathways["PW1"]
    assert pw.traversal_time == 0
    assert pw.stair_count == 0


def test_decimal_pathway_fields_are_accepted() -> None:
    from decimal import Decimal

    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[
            pathway_row(
                traversal_time=Decimal("7"),
                length=Decimal("2.25"),
                stair_count=Decimal("3"),
                max_slope=Decimal("0.08"),
            )
        ],
    )
    pw = result.feed._pathways["PW1"]
    assert pw.traversal_time == 7
    assert pw.length == 2.25
    assert pw.stair_count == 3
    assert pw.max_slope == 0.08


# ---------------------------------------------------------------------------
# Blank pathway_id (C5/D5)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("raw_id", [None, "", "   ", "\t\n"])
def test_blank_pathway_id_emits_diagnostic_and_skips_row(raw_id: object) -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[
            pathway_row(pathway_id=raw_id),
            pathway_row(pathway_id="real"),
        ],
    )
    assert "PW1" not in result.feed._pathways
    assert "real" in result.feed._pathways
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.BLANK_PATHWAY_ID in by_code
    diag = by_code[DiagnosticCode.BLANK_PATHWAY_ID][0]
    assert diag.severity is DiagnosticSeverity.WARNING
    assert diag.entity_type == "pathway"
    assert diag.entity_id is None


# ---------------------------------------------------------------------------
# Invalid endpoint location_type (C7, C8/D5)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("location_type", [1, 5, 6, 99])
def test_invalid_endpoint_location_type_emits_diagnostic_and_skips_pathway(
    location_type: int,
) -> None:
    """C8/D5: endpoint location_type 1 (station) or >=5 yields diagnostic."""
    result = load(
        stops=[
            stop_row(stop_id="S1", location_type=location_type),
            stop_row(stop_id="S2"),
        ],
        pathways=[pathway_row()],
    )
    assert "PW1" not in result.feed._pathways
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.INVALID_ENDPOINT_LOCATION_TYPE in by_code
    diag = by_code[DiagnosticCode.INVALID_ENDPOINT_LOCATION_TYPE][0]
    assert diag.severity is DiagnosticSeverity.WARNING
    assert diag.entity_type == "pathway"
    assert diag.entity_id == "PW1"


@pytest.mark.contract("C8", "C11")
def test_invalid_endpoint_and_missing_endpoint_both_emit_diagnostics() -> None:
    """A dropped pathway reports every independently applicable endpoint fault."""
    result = load(
        stops=[stop_row(stop_id="S1", location_type=1)],
        pathways=[pathway_row(from_stop_id="S1", to_stop_id="MISSING")],
    )
    assert "PW1" not in result.feed._pathways
    assert [diagnostic.code for diagnostic in result.diagnostics] == [
        DiagnosticCode.INVALID_ENDPOINT_LOCATION_TYPE,
        DiagnosticCode.MISSING_ENDPOINT,
    ]


@pytest.mark.contract("C7")
def test_valid_endpoint_location_types_are_accepted() -> None:
    """C7: 0 stop, 2 entrance, 3 pathway node, 4 boarding area — all valid."""
    result = load(
        stops=[
            stop_row(stop_id="A", location_type=0),
            stop_row(stop_id="B", location_type=2),
            stop_row(stop_id="C", location_type=3),
            stop_row(
                stop_id="D",
                stop_name=None,
                location_type=4,
                parent_station="A",
            ),
        ],
        pathways=[
            pathway_row(pathway_id="P1", from_stop_id="A", to_stop_id="B"),
            pathway_row(pathway_id="P2", from_stop_id="C", to_stop_id="D"),
        ],
    )
    assert _feed_pathway_ids(result.feed) == ["P1", "P2"]
    by_code = _by_code(result.diagnostics)
    # No endpoint or mode diagnostics; the boarding area's parent is a stop so
    # no orphan diagnostic, and D inherits coordinates from A.
    for code in (
        DiagnosticCode.MISSING_ENDPOINT,
        DiagnosticCode.INVALID_ENDPOINT_LOCATION_TYPE,
        DiagnosticCode.UNKNOWN_PATHWAY_MODE,
        DiagnosticCode.MISSING_COORDINATE,
        DiagnosticCode.ORPHAN_BOARDING_AREA,
    ):
        assert code not in by_code, f"unexpected diagnostic {code}"


# ---------------------------------------------------------------------------
# Wheelchair boarding (C10, C11)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw,expected",
    [
        (None, _feed._Accessibility.NO_INFORMATION),
        (0, _feed._Accessibility.NO_INFORMATION),
        (1, _feed._Accessibility.POSSIBLE),
        (2, _feed._Accessibility.NOT_POSSIBLE),
        ("0", _feed._Accessibility.NO_INFORMATION),
        ("1", _feed._Accessibility.POSSIBLE),
        ("2", _feed._Accessibility.NOT_POSSIBLE),
        ("", _feed._Accessibility.NO_INFORMATION),
    ],
)
@pytest.mark.contract("C10", "C11")
def test_wheelchair_boarding_maps_per_c10_c11(
    raw: object, expected: _feed._Accessibility
) -> None:
    result = load(
        stops=[stop_row(wheelchair_boarding=raw)],
        pathways=[],
    )
    stop = result.feed._stops["S1"]
    assert stop.wheelchair_boarding == expected
    # Valid 0/1/2/absent/blank produce no diagnostic.
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.INVALID_WHEELCHAIR_BOARDING not in by_code


@pytest.mark.parametrize("raw", [3, -1, 99, "3", "x", 1.5, True, False])
def test_invalid_wheelchair_boarding_emits_diagnostic_and_falls_back(
    raw: object,
) -> None:
    result = load(
        stops=[stop_row(wheelchair_boarding=raw)],
        pathways=[],
    )
    stop = result.feed._stops["S1"]
    assert stop.wheelchair_boarding == _feed._Accessibility.NO_INFORMATION
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.INVALID_WHEELCHAIR_BOARDING in by_code
    diag = by_code[DiagnosticCode.INVALID_WHEELCHAIR_BOARDING][0]
    assert diag.severity is DiagnosticSeverity.WARNING
    assert diag.entity_type == "stop"
    assert diag.entity_id == "S1"
    assert diag.detail is not None
    assert "raw_value" in diag.detail


# ---------------------------------------------------------------------------
# Default stop names (C14)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "location_type,expected_name",
    [
        (3, "Pathway node"),
        (4, "Boarding area"),
    ],
)
@pytest.mark.contract("C14")
def test_default_names_for_pathway_node_and_boarding_area(
    location_type: int, expected_name: str
) -> None:
    row = stop_row(stop_name=None, location_type=location_type)
    result = load(stops=[row], pathways=[])
    assert result.feed._stops["S1"].name == expected_name


def test_stops_and_entrances_get_no_default_name() -> None:
    """C14: stops (location_type=0) and entrances (2) keep name=None when absent."""
    result = load(
        stops=[
            stop_row(stop_id="A", stop_name=None, location_type=0),
            stop_row(stop_id="B", stop_name=None, location_type=2),
            stop_row(stop_id="C", stop_name=None, location_type=1),
        ],
        pathways=[],
    )
    assert result.feed._stops["A"].name is None
    assert result.feed._stops["B"].name is None
    assert result.feed._stops["C"].name is None


def test_explicit_name_overrides_default() -> None:
    result = load(
        stops=[stop_row(stop_name="Custom", location_type=3)],
        pathways=[],
    )
    assert result.feed._stops["S1"].name == "Custom"


def test_blank_stop_name_is_treated_as_absent() -> None:
    result = load(
        stops=[stop_row(stop_name="   ", location_type=4)],
        pathways=[],
    )
    assert result.feed._stops["S1"].name == "Boarding area"


# ---------------------------------------------------------------------------
# Coordinate inheritance (C16) and missing coordinate diagnostic
# ---------------------------------------------------------------------------


def test_stop_with_explicit_coordinates_keeps_them() -> None:
    result = load(stops=[stop_row(stop_lat=40.0, stop_lon=-75.0)], pathways=[])
    stop = result.feed._stops["S1"]
    assert stop.lat == 40.0
    assert stop.lon == -75.0


@pytest.mark.contract("C12", "C16")
def test_stop_inherits_both_coordinates_from_parent_station() -> None:
    result = load(
        stops=[
            stop_row(
                stop_id="A",
                stop_name="Station",
                stop_lat=40.0,
                stop_lon=-75.0,
                location_type=1,
            ),
            stop_row(
                stop_id="A-ent",
                stop_name="Entry",
                stop_lat=None,
                stop_lon=None,
                location_type=2,
                parent_station="A",
            ),
        ],
        pathways=[],
    )
    ent = result.feed._stops["A-ent"]
    assert ent.lat == 40.0
    assert ent.lon == -75.0
    # No missing-coordinate diagnostic for the entrance.
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.MISSING_COORDINATE not in by_code


def test_stop_inherits_only_missing_coordinate_from_parent() -> None:
    result = load(
        stops=[
            stop_row(
                stop_id="A",
                stop_name="Station",
                stop_lat=40.0,
                stop_lon=-75.0,
                location_type=1,
            ),
            stop_row(
                stop_id="A-ent",
                stop_name="Entry",
                stop_lat=41.0,
                stop_lon=None,
                location_type=2,
                parent_station="A",
            ),
        ],
        pathways=[],
    )
    ent = result.feed._stops["A-ent"]
    assert ent.lat == 41.0
    assert ent.lon == -75.0


def test_missing_coordinate_when_no_parent_emits_diagnostic() -> None:
    result = load(
        stops=[
            stop_row(
                stop_id="A",
                stop_name="Stop",
                stop_lat=None,
                stop_lon=None,
                location_type=0,
            ),
        ],
        pathways=[],
    )
    stop = result.feed._stops["A"]
    assert stop.lat is None
    assert stop.lon is None
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.MISSING_COORDINATE in by_code
    diag = by_code[DiagnosticCode.MISSING_COORDINATE][0]
    assert diag.severity is DiagnosticSeverity.WARNING
    assert diag.entity_type == "stop"
    assert diag.entity_id == "A"


def test_missing_coordinate_when_parent_does_not_exist_emits_diagnostic() -> None:
    result = load(
        stops=[
            stop_row(
                stop_id="A",
                stop_name="Stop",
                stop_lat=None,
                stop_lon=None,
                location_type=2,
                parent_station="NOPE",
            ),
        ],
        pathways=[],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.MISSING_COORDINATE in by_code


def test_missing_coordinate_when_parent_also_has_no_coord_emits_diagnostic() -> None:
    result = load(
        stops=[
            stop_row(
                stop_id="A",
                stop_name="Station",
                stop_lat=None,
                stop_lon=None,
                location_type=1,
            ),
            stop_row(
                stop_id="A-ent",
                stop_name="Entry",
                stop_lat=None,
                stop_lon=None,
                location_type=2,
                parent_station="A",
            ),
        ],
        pathways=[],
    )
    by_code = _by_code(result.diagnostics)
    diags = by_code.get(DiagnosticCode.MISSING_COORDINATE, [])
    ids = {d.entity_id for d in diags}
    # Parent station and entrance both end up with no coord.
    assert "A" in ids
    assert "A-ent" in ids


def test_stop_with_one_coord_and_no_parent_emits_missing_coordinate() -> None:
    result = load(
        stops=[
            stop_row(stop_lat=40.0, stop_lon=None, location_type=0),
        ],
        pathways=[],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.MISSING_COORDINATE in by_code


def test_bool_in_latitude_is_treated_as_unset() -> None:
    result = load(
        stops=[stop_row(stop_lat=True, stop_lon=False)],
        pathways=[],
    )
    stop = result.feed._stops["S1"]
    assert stop.lat is None
    assert stop.lon is None
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.MISSING_COORDINATE in by_code


# ---------------------------------------------------------------------------
# Levels (C17)
# ---------------------------------------------------------------------------


def test_referenced_level_is_retained() -> None:
    result = load(
        stops=[stop_row(level_id="L1")],
        pathways=[],
        levels=[level_row()],
    )
    assert _feed_level_ids(result.feed) == ["L1"]
    lvl = result.feed._levels["L1"]
    assert lvl.index == 0.0
    assert lvl.name == "Street"


@pytest.mark.contract("C17")
def test_unreferenced_level_is_invisible() -> None:
    """C17: an unreferenced level is invisible (not retained)."""
    result = load(
        stops=[stop_row(level_id="L1")],
        pathways=[],
        levels=[
            level_row(level_id="L1"),
            level_row(level_id="L2", level_index=1.0, level_name="Mezz"),
        ],
    )
    assert _feed_level_ids(result.feed) == ["L1"]


def test_missing_levels_iterable_yields_empty_level_set() -> None:
    result = load(
        stops=[stop_row(level_id="L1")],
        pathways=[],
        levels=[],
    )
    assert _feed_level_ids(result.feed) == []


def test_level_defaults_index_zero_when_absent() -> None:
    result = load(
        stops=[stop_row(level_id="L1")],
        pathways=[],
        levels=[{"level_id": "L1"}],
    )
    lvl = result.feed._levels["L1"]
    assert lvl.index == 0.0
    assert lvl.name is None


def test_unresolvable_level_when_stop_references_missing_level() -> None:
    result = load(
        stops=[stop_row(level_id="L-missing")],
        pathways=[],
        levels=[level_row(level_id="L1")],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.UNRESOLVABLE_LEVEL in by_code
    diag = by_code[DiagnosticCode.UNRESOLVABLE_LEVEL][0]
    assert diag.severity is DiagnosticSeverity.WARNING
    assert diag.entity_type == "stop"
    assert diag.entity_id == "S1"


def test_resolved_level_does_not_emit_diagnostic() -> None:
    result = load(
        stops=[stop_row(level_id="L1")],
        pathways=[],
        levels=[level_row()],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.UNRESOLVABLE_LEVEL not in by_code


# ---------------------------------------------------------------------------
# Orphan boarding area (location_type=4 parent must be a stop)
# ---------------------------------------------------------------------------


def test_orphan_boarding_area_with_nonexistent_parent_emits_diagnostic() -> None:
    result = load(
        stops=[
            stop_row(
                stop_id="BA1",
                stop_name=None,
                stop_lat=None,
                stop_lon=None,
                location_type=4,
                parent_station="NOPE",
            ),
        ],
        pathways=[],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.ORPHAN_BOARDING_AREA in by_code
    diag = by_code[DiagnosticCode.ORPHAN_BOARDING_AREA][0]
    assert diag.severity is DiagnosticSeverity.WARNING
    assert diag.entity_type == "boarding_area"
    assert diag.entity_id == "BA1"


def test_orphan_boarding_area_with_non_stop_parent_emits_diagnostic() -> None:
    """Parent must be a stop (location_type=0); entrance/station/etc don't qualify."""
    result = load(
        stops=[
            stop_row(
                stop_id="ENT1",
                stop_name="Entry",
                stop_lat=40.0,
                stop_lon=-75.0,
                location_type=2,
            ),
            stop_row(
                stop_id="BA1",
                stop_name=None,
                stop_lat=None,
                stop_lon=None,
                location_type=4,
                parent_station="ENT1",
            ),
        ],
        pathways=[],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.ORPHAN_BOARDING_AREA in by_code


def test_boarding_area_with_stop_parent_does_not_emit_orphan_diagnostic() -> None:
    result = load(
        stops=[
            stop_row(
                stop_id="S",
                stop_name="Stop",
                stop_lat=40.0,
                stop_lon=-75.0,
                location_type=0,
            ),
            stop_row(
                stop_id="BA",
                stop_name=None,
                stop_lat=None,
                stop_lon=None,
                location_type=4,
                parent_station="S",
            ),
        ],
        pathways=[],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.ORPHAN_BOARDING_AREA not in by_code


# ---------------------------------------------------------------------------
# Missing endpoint (pathway references unknown stop_id)
# ---------------------------------------------------------------------------


def test_missing_endpoint_emits_diagnostic_when_from_stop_unknown() -> None:
    result = load(
        stops=[stop_row(stop_id="S2")],
        pathways=[pathway_row(from_stop_id="NOPE")],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.MISSING_ENDPOINT in by_code
    diag = by_code[DiagnosticCode.MISSING_ENDPOINT][0]
    assert diag.severity is DiagnosticSeverity.WARNING
    assert diag.entity_type == "pathway"
    assert diag.entity_id == "PW1"
    assert "PW1" not in result.feed._pathways


def test_missing_endpoint_emits_diagnostic_when_to_stop_unknown() -> None:
    result = load(
        stops=[stop_row(stop_id="S1")],
        pathways=[pathway_row(to_stop_id="NOPE")],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.MISSING_ENDPOINT in by_code


def test_missing_endpoint_takes_precedence_over_invalid_mode() -> None:
    """When both endpoint and mode are bad, both diagnostics fire and row is dropped."""
    result = load(
        stops=[stop_row(stop_id="S2")],
        pathways=[pathway_row(pathway_mode=99, from_stop_id="NOPE")],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.MISSING_ENDPOINT in by_code
    assert DiagnosticCode.UNKNOWN_PATHWAY_MODE in by_code


# ---------------------------------------------------------------------------
# Exact duplicate deduplication (AC-9)
# ---------------------------------------------------------------------------


@pytest.mark.contract("C9")
def test_exact_duplicate_stops_deduplicate() -> None:
    row1 = stop_row()
    row2 = stop_row()
    result = load(stops=[row1, row2], pathways=[])
    assert _feed_stop_ids(result.feed) == ["S1"]
    assert result.diagnostics == ()


def test_exact_duplicate_pathways_deduplicate() -> None:
    stops = [stop_row(stop_id="S1"), stop_row(stop_id="S2")]
    row1 = pathway_row()
    row2 = pathway_row()
    result = load(stops=stops, pathways=[row1, row2])
    assert _feed_pathway_ids(result.feed) == ["PW1"]
    assert result.diagnostics == ()


def test_exact_duplicate_levels_deduplicate() -> None:
    result = load(
        stops=[stop_row(level_id="L1")],
        pathways=[],
        levels=[level_row(), level_row()],
    )
    assert _feed_level_ids(result.feed) == ["L1"]


# ---------------------------------------------------------------------------
# Conflicting duplicates raise ValueError (AC-9)
# ---------------------------------------------------------------------------


def test_conflicting_duplicate_stop_id_raises_value_error() -> None:
    with pytest.raises(ValueError):
        load(
            stops=[
                stop_row(stop_name="A"),
                stop_row(stop_name="B"),
            ],
            pathways=[],
        )


def test_conflicting_duplicate_pathway_id_raises_value_error() -> None:
    stops = [stop_row(stop_id="S1"), stop_row(stop_id="S2")]
    with pytest.raises(ValueError):
        load(
            stops=stops,
            pathways=[
                pathway_row(pathway_mode=1),
                pathway_row(pathway_mode=2),
            ],
        )


def test_conflicting_duplicate_level_id_raises_value_error() -> None:
    with pytest.raises(ValueError):
        load(
            stops=[stop_row(level_id="L1")],
            pathways=[],
            levels=[
                level_row(level_name="Street"),
                level_row(level_name="Mezz"),
            ],
        )


# ---------------------------------------------------------------------------
# Order-independent conflict detection (cross-step-contract)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("permutation", [(0, 1), (1, 0)])
def test_conflicting_duplicate_detection_is_order_independent(
    permutation: tuple[int, int],
) -> None:
    """Canonicalize-before-compare: outcome is the same regardless of row order."""
    rows = [
        stop_row(stop_id="X", stop_name="A"),
        stop_row(stop_id="X", stop_name="B"),
    ]
    ordered = [rows[i] for i in permutation]
    with pytest.raises(ValueError):
        load(stops=ordered, pathways=[])


@pytest.mark.parametrize("permutation", [(0, 1, 2), (2, 0, 1), (1, 2, 0), (2, 1, 0)])
def test_exact_duplicate_set_deduplicates_under_any_permutation(
    permutation: tuple[int, int, int],
) -> None:
    rows = [stop_row(), stop_row(), stop_row()]
    ordered = [rows[i] for i in permutation]
    result = load(stops=ordered, pathways=[])
    assert _feed_stop_ids(result.feed) == ["S1"]
    assert result.diagnostics == ()


# ---------------------------------------------------------------------------
# Feed direct construction rejection (AC-3)
# ---------------------------------------------------------------------------


def test_feed_rejects_direct_construction() -> None:
    with pytest.raises(TypeError):
        Feed()  # type: ignore[call-arg]
    with pytest.raises(TypeError):
        Feed(object(), {}, {}, {})


def test_feed_internal_mappings_are_immutable() -> None:
    result = load(stops=[stop_row()], pathways=[])
    stops = result.feed._stops
    with pytest.raises(TypeError):
        stops["new"] = stop_row(stop_id="new")  # type: ignore[index]
    with pytest.raises(TypeError):
        del stops["S1"]  # type: ignore[attr-defined]


def test_feed_records_are_frozen() -> None:
    result = load(stops=[stop_row()], pathways=[])
    stop = result.feed._stops["S1"]
    with pytest.raises(dataclasses.FrozenInstanceError):
        stop.stop_id = "MUT"  # type: ignore[misc]


def test_feed_does_not_share_state_across_loads() -> None:
    """Each load returns an independent Feed; mutating input cannot cross."""
    row = stop_row()
    res1 = load(stops=[row], pathways=[])
    res2 = load(stops=[row], pathways=[])
    assert res1.feed is not res2.feed
    assert res1.feed._stops is not res2.feed._stops
    assert res1.feed._stops["S1"] is not res2.feed._stops["S1"]


# ---------------------------------------------------------------------------
# Simultaneous faults still produce a usable feed (INV-005)
# ---------------------------------------------------------------------------


def test_simultaneous_faults_produce_all_applicable_diagnostics() -> None:
    """A feed with several independent recoverable faults accumulates every
    applicable diagnostic while keeping unaffected entities routable."""
    result = load(
        stops=[
            stop_row(
                stop_id="S1",
                stop_name="Stop",
                stop_lat=40.0,
                stop_lon=-75.0,
                location_type=0,
            ),
            stop_row(
                stop_id="S2",
                stop_name="Stop",
                stop_lat=40.0,
                stop_lon=-75.0,
                location_type=0,
            ),
            stop_row(
                stop_id="BA-orphan",
                stop_name=None,
                stop_lat=None,
                stop_lon=None,
                location_type=4,
                parent_station="NOPE",
            ),
            stop_row(
                stop_id="No-coord",
                stop_name=None,
                stop_lat=None,
                stop_lon=None,
                location_type=0,
            ),
            stop_row(
                stop_id="Bad-wb",
                stop_name=None,
                stop_lat=40.0,
                stop_lon=-75.0,
                location_type=0,
                wheelchair_boarding=9,
            ),
        ],
        pathways=[
            pathway_row(pathway_id=None),  # blank id
            pathway_row(pathway_id="P-unknown-mode", pathway_mode=99),
            pathway_row(pathway_id="P-missing-endpoint", from_stop_id="NOPE"),
        ],
        levels=[],
    )
    by_code = _by_code(result.diagnostics)
    assert DiagnosticCode.ORPHAN_BOARDING_AREA in by_code
    assert DiagnosticCode.MISSING_COORDINATE in by_code
    assert DiagnosticCode.INVALID_WHEELCHAIR_BOARDING in by_code
    assert DiagnosticCode.BLANK_PATHWAY_ID in by_code
    assert DiagnosticCode.UNKNOWN_PATHWAY_MODE in by_code
    assert DiagnosticCode.MISSING_ENDPOINT in by_code
    # The unaffected stops are still in the feed.
    assert "S1" in result.feed._stops
    assert "S2" in result.feed._stops
    # Unknown-mode pathway (no other fault) is still in the feed.
    assert "P-unknown-mode" in result.feed._pathways


# ---------------------------------------------------------------------------
# Pathway text fields (C1)
# ---------------------------------------------------------------------------


def test_signposted_as_and_reversed_signposted_as_round_trip() -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[
            pathway_row(
                signposted_as="Main sign",
                reversed_signposted_as="Reverse sign",
            )
        ],
    )
    pw = result.feed._pathways["PW1"]
    assert pw.signposted_as == "Main sign"
    assert pw.reversed_signposted_as == "Reverse sign"


def test_blank_signposted_as_becomes_none() -> None:
    result = load(
        stops=[stop_row(stop_id="S1"), stop_row(stop_id="S2")],
        pathways=[pathway_row(signposted_as="   ")],
    )
    assert result.feed._pathways["PW1"].signposted_as is None


# ---------------------------------------------------------------------------
# Ill-formed entity IDs (ordering-v1 feed boundary / D5)
# ---------------------------------------------------------------------------


_LONE_HIGH_SURROGATE = "\ud800"


def test_ill_formed_stop_id_emits_warning_and_drops_entity() -> None:
    """A lone-surrogate stop_id loads without raising, yields one warning, and
    is absent from the feed so ordering never sees a precondition violation."""
    result = load(
        stops=[
            stop_row(stop_id=_LONE_HIGH_SURROGATE),
            stop_row(stop_id="S1", stop_lat=40.0, stop_lon=-75.0),
            stop_row(stop_id="S2", stop_lat=40.001, stop_lon=-75.0),
        ],
        pathways=[pathway_row(pathway_id="PW1", from_stop_id="S1", to_stop_id="S2")],
    )
    ill = _by_code(result.diagnostics).get(DiagnosticCode.ILL_FORMED_ID, [])
    assert len(ill) == 1
    assert ill[0].severity is DiagnosticSeverity.WARNING
    assert ill[0].entity_type == "stop"
    assert ill[0].entity_id == _LONE_HIGH_SURROGATE
    assert ill[0].message == "Entity id is not valid UTF-8"
    assert _LONE_HIGH_SURROGATE not in result.feed._stops
    assert "S1" in result.feed._stops
    assert "S2" in result.feed._stops
    assert "PW1" in result.feed._pathways


def test_ill_formed_pathway_id_emits_warning_and_drops_entity() -> None:
    result = load(
        stops=[
            stop_row(stop_id="S1", stop_lat=40.0, stop_lon=-75.0),
            stop_row(stop_id="S2", stop_lat=40.001, stop_lon=-75.0),
        ],
        pathways=[
            pathway_row(
                pathway_id=_LONE_HIGH_SURROGATE,
                from_stop_id="S1",
                to_stop_id="S2",
            ),
            pathway_row(pathway_id="PW1", from_stop_id="S1", to_stop_id="S2"),
        ],
    )
    ill = _by_code(result.diagnostics).get(DiagnosticCode.ILL_FORMED_ID, [])
    assert len(ill) == 1
    assert ill[0].entity_type == "pathway"
    assert ill[0].entity_id == _LONE_HIGH_SURROGATE
    assert ill[0].message == "Entity id is not valid UTF-8"
    assert _LONE_HIGH_SURROGATE not in result.feed._pathways
    assert "PW1" in result.feed._pathways


def test_ill_formed_level_id_emits_warning_and_drops_entity() -> None:
    result = load(
        stops=[
            stop_row(
                stop_id="S1",
                stop_lat=40.0,
                stop_lon=-75.0,
                level_id="L1",
            ),
            stop_row(stop_id="S2", stop_lat=40.001, stop_lon=-75.0),
        ],
        pathways=[pathway_row(pathway_id="PW1", from_stop_id="S1", to_stop_id="S2")],
        levels=[
            level_row(level_id=_LONE_HIGH_SURROGATE, level_index=1.0),
            level_row(level_id="L1", level_index=0.0),
        ],
    )
    ill = _by_code(result.diagnostics).get(DiagnosticCode.ILL_FORMED_ID, [])
    assert len(ill) == 1
    assert ill[0].entity_type == "level"
    assert ill[0].entity_id == _LONE_HIGH_SURROGATE
    assert ill[0].message == "Entity id is not valid UTF-8"
    assert _LONE_HIGH_SURROGATE not in result.feed._levels
    assert "L1" in result.feed._levels


def test_well_formed_entities_remain_routable_after_ill_formed_drops() -> None:
    """Dropping ill-formed IDs does not abort the load; remaining entities form
    a usable feed for later graph/search steps (D5 degradation)."""
    from pathways_router._graph import build

    result = load(
        stops=[
            stop_row(stop_id=_LONE_HIGH_SURROGATE),
            stop_row(stop_id="S1", stop_lat=40.0, stop_lon=-75.0),
            stop_row(stop_id="S2", stop_lat=40.001, stop_lon=-75.0),
        ],
        pathways=[
            pathway_row(
                pathway_id=_LONE_HIGH_SURROGATE,
                from_stop_id="S1",
                to_stop_id="S2",
            ),
            pathway_row(
                pathway_id="PW1",
                from_stop_id="S1",
                to_stop_id="S2",
                length=10.0,
                traversal_time=10,
            ),
        ],
        levels=[level_row(level_id=_LONE_HIGH_SURROGATE)],
    )
    ill = _by_code(result.diagnostics).get(DiagnosticCode.ILL_FORMED_ID, [])
    assert len(ill) == 3
    assert set(_feed_stop_ids(result.feed)) == {"S1", "S2"}
    assert set(_feed_pathway_ids(result.feed)) == {"PW1"}
    assert _feed_level_ids(result.feed) == []
    built = build(result.feed)
    assert built.graph is not None
    vertex_ids = {getattr(vertex, "id", None) for vertex in built.graph._vertices}
    assert "S1" in vertex_ids
    assert "S2" in vertex_ids
