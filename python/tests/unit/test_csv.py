"""Unit tests for ``_csv`` strict three-file filesystem adapter.

Covers Architecture §4 "Row and CSV admissibility", AC-10 (CSV adapter
contract), INV-002 (file-loaded ``LoadResult`` equals row-loaded
``LoadResult``), INV-005 (recoverable diagnostics preserve valid routing),
CRIT-002 (file-adapter portion: synchronous, no globals), CRIT-003
(``_csv → _errors, _feed`` only), CRIT-006 (opaque ``Feed`` unchanged),
CRIT-008 (recoverable faults still routable), CRIT-012 (tests assert
observable behavior and fake only the filesystem).
"""

from __future__ import annotations

import pathlib
from collections.abc import Mapping
from typing import Any

import pytest

from pathways_router import FeedFileError, _csv, _feed
from pathways_router._feed import LoadResult

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _write(directory: pathlib.Path, name: str, content: str) -> pathlib.Path:
    path = directory / name
    path.write_text(content, encoding="utf-8")
    return path


def _write_bytes(directory: pathlib.Path, name: str, content: bytes) -> pathlib.Path:
    path = directory / name
    path.write_bytes(content)
    return path


def _snapshot(result: LoadResult) -> tuple[Any, Any, Any, object]:
    """Capture observable ``LoadResult`` state for cross-source equality.

    ``Feed`` exposes no public equality; compare every normalized field of
    every record plus the diagnostics tuple.
    """
    stops = {
        sid: (
            s.stop_id,
            s.name,
            s.lat,
            s.lon,
            s.location_type,
            str(s.wheelchair_boarding),
            s.level_id,
            s.parent_station,
            s.code,
            s.desc,
        )
        for sid, s in result.feed._stops.items()
    }
    pathways = {
        pid: (
            p.pathway_id,
            str(p.mode),
            p.from_stop_id,
            p.to_stop_id,
            p.is_bidirectional,
            p.traversal_time,
            p.length,
            p.stair_count,
            p.max_slope,
            p.signposted_as,
            p.reversed_signposted_as,
        )
        for pid, p in result.feed._pathways.items()
    }
    levels = {
        lid: (lvl.level_id, lvl.index, lvl.name)
        for lid, lvl in result.feed._levels.items()
    }
    return (stops, pathways, levels, result.diagnostics)


def _write_minimal_feed(directory: pathlib.Path) -> None:
    _write(
        directory,
        "stops.txt",
        "stop_id,stop_name,stop_lat,stop_lon,location_type,wheelchair_boarding\n"
        "S1,Stop One,39.95,-75.16,0,0\n"
        "S2,Stop Two,39.96,-75.17,0,1\n",
    )
    _write(
        directory,
        "pathways.txt",
        "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional,"
        "traversal_time,length\n"
        "P1,S1,S2,1,1,30,12.5\n",
    )


# ---------------------------------------------------------------------------
# Module surface and acyclic dependency graph (CRIT-003)
# ---------------------------------------------------------------------------


def test_csv_module_exports_only_load_files() -> None:
    assert _csv.__all__ == ["load_files"]
    assert callable(_csv.load_files)


def test_load_files_is_not_re_exported_from_init() -> None:
    """cross-step-contract: step 10 owns the public ``load_files`` facade."""
    import pathways_router

    assert not hasattr(pathways_router, "load_files")
    assert "load_files" not in pathways_router.__all__


def test_csv_module_only_imports_errors_and_feed() -> None:
    """CRIT-003: ``_csv → _errors, _feed`` only — no ``_api`` or ``__init__``."""
    import inspect

    source = inspect.getsource(_csv)
    assert "from ._errors import" in source
    assert "from ._feed import" in source
    for forbidden in (
        "from . import",
        "from ._api",
        "from ._diagnostics",
        "from ._preferences",
        "from ._geometry",
        "from ._ordering",
        "from ._graph",
        "from ._traversal",
        "from ._search",
        "from ._itinerary",
        "import pathways_router",
    ):
        assert forbidden not in source, (
            f"_csv references forbidden import: {forbidden!r}"
        )


# ---------------------------------------------------------------------------
# Parity: CSV-loaded feed equals row-loaded feed (INV-002)
# ---------------------------------------------------------------------------


def test_csv_load_matches_row_load_with_no_levels(tmp_path: pathlib.Path) -> None:
    """INV-002: a temporary three-file feed and equivalent row mappings
    produce equal ``LoadResult`` values, with missing ``levels.txt`` treated
    as an empty level set."""
    _write_minimal_feed(tmp_path)
    csv_result = _csv.load_files(tmp_path)

    row_result = _feed.load(
        stops=[
            {
                "stop_id": "S1",
                "stop_name": "Stop One",
                "stop_lat": "39.95",
                "stop_lon": "-75.16",
                "location_type": "0",
                "wheelchair_boarding": "0",
            },
            {
                "stop_id": "S2",
                "stop_name": "Stop Two",
                "stop_lat": "39.96",
                "stop_lon": "-75.17",
                "location_type": "0",
                "wheelchair_boarding": "1",
            },
        ],
        pathways=[
            {
                "pathway_id": "P1",
                "from_stop_id": "S1",
                "to_stop_id": "S2",
                "pathway_mode": "1",
                "is_bidirectional": "1",
                "traversal_time": "30",
                "length": "12.5",
            },
        ],
    )
    assert _snapshot(csv_result) == _snapshot(row_result)


def test_csv_load_matches_row_load_with_levels(tmp_path: pathlib.Path) -> None:
    _write(tmp_path, "stops.txt", "stop_id,level_id\nS1,L1\n")
    _write(
        tmp_path,
        "pathways.txt",
        "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\n"
        "P1,S1,S1,1,1\n",
    )
    _write(
        tmp_path,
        "levels.txt",
        "level_id,level_index,level_name\nL1,0,Street\n",
    )

    csv_result = _csv.load_files(tmp_path)
    row_result = _feed.load(
        stops=[{"stop_id": "S1", "level_id": "L1"}],
        pathways=[
            {
                "pathway_id": "P1",
                "from_stop_id": "S1",
                "to_stop_id": "S1",
                "pathway_mode": "1",
                "is_bidirectional": "1",
            }
        ],
        levels=[{"level_id": "L1", "level_index": "0", "level_name": "Street"}],
    )
    assert _snapshot(csv_result) == _snapshot(row_result)


def test_missing_levels_treated_as_empty_level_set(
    tmp_path: pathlib.Path,
) -> None:
    _write_minimal_feed(tmp_path)
    result = _csv.load_files(tmp_path)
    assert isinstance(result, LoadResult)
    assert list(result.feed._levels.keys()) == []
    assert result.diagnostics == ()


def test_levels_file_loaded_when_present(tmp_path: pathlib.Path) -> None:
    _write(tmp_path, "stops.txt", "stop_id,level_id\nS1,L1\n")
    _write(
        tmp_path,
        "pathways.txt",
        "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\n"
        "P1,S1,S1,1,1\n",
    )
    _write(
        tmp_path,
        "levels.txt",
        "level_id,level_index,level_name\nL1,0,Street\n",
    )
    result = _csv.load_files(tmp_path)
    assert "L1" in result.feed._levels


# ---------------------------------------------------------------------------
# Missing required files
# ---------------------------------------------------------------------------


def test_missing_stops_file_raises_feed_file_error(tmp_path: pathlib.Path) -> None:
    _write(tmp_path, "pathways.txt", "pathway_id\nP1\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "stops.txt"
    assert isinstance(info.value.__cause__, OSError)
    assert isinstance(info.value.__cause__, FileNotFoundError)


def test_missing_pathways_file_raises_feed_file_error(
    tmp_path: pathlib.Path,
) -> None:
    _write(tmp_path, "stops.txt", "stop_id\nS1\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "pathways.txt"
    assert isinstance(info.value.__cause__, OSError)
    assert isinstance(info.value.__cause__, FileNotFoundError)


def test_missing_directory_raises_feed_file_error_for_first_required_file(
    tmp_path: pathlib.Path,
) -> None:
    """FeedFileError.path is the failing file path, not the missing directory."""
    missing_dir = tmp_path / "does-not-exist"
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(missing_dir)
    assert info.value.path == missing_dir / "stops.txt"
    assert info.value.path != missing_dir
    assert isinstance(info.value.__cause__, OSError)


# ---------------------------------------------------------------------------
# Invalid UTF-8
# ---------------------------------------------------------------------------


def test_invalid_utf8_in_stops_raises_feed_file_error(
    tmp_path: pathlib.Path,
) -> None:
    # \xc3\x28 is invalid UTF-8: continuation byte without proper start.
    _write_bytes(tmp_path, "stops.txt", b"stop_id\n\xc3\x28\n")
    _write(tmp_path, "pathways.txt", "pathway_id\nP1\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "stops.txt"
    assert isinstance(info.value.__cause__, UnicodeError)
    assert isinstance(info.value.__cause__, UnicodeDecodeError)


# ---------------------------------------------------------------------------
# NUL
# ---------------------------------------------------------------------------


def test_nul_in_header_raises_feed_file_error(tmp_path: pathlib.Path) -> None:
    _write_bytes(tmp_path, "stops.txt", b"stop_id\x00\nS1\n")
    _write(tmp_path, "pathways.txt", "pathway_id\nP1\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "stops.txt"
    assert isinstance(info.value.__cause__, ValueError)


def test_nul_in_field_raises_feed_file_error(tmp_path: pathlib.Path) -> None:
    _write_bytes(tmp_path, "stops.txt", b"stop_id\nS1\x00\n")
    _write(tmp_path, "pathways.txt", "pathway_id\nP1\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "stops.txt"
    assert isinstance(info.value.__cause__, ValueError)


# ---------------------------------------------------------------------------
# Malformed quoting
# ---------------------------------------------------------------------------


def test_malformed_quoting_raises_feed_file_error(tmp_path: pathlib.Path) -> None:
    """Unclosed quote: strict mode rejects with ``csv.Error``."""
    _write(tmp_path, "stops.txt", 'stop_id\n"S1\n')
    _write(tmp_path, "pathways.txt", "pathway_id\nP1\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "stops.txt"
    import csv as _csv_module

    assert isinstance(info.value.__cause__, _csv_module.Error)


# ---------------------------------------------------------------------------
# Missing or duplicate required headers (validated BEFORE row loading)
# ---------------------------------------------------------------------------


def test_missing_required_header_in_stops_raises_feed_file_error(
    tmp_path: pathlib.Path,
) -> None:
    _write(tmp_path, "stops.txt", "stop_name,stop_lat\nFoo,39.0\n")
    _write(tmp_path, "pathways.txt", "pathway_id\nP1\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "stops.txt"
    assert isinstance(info.value.__cause__, ValueError)


def test_missing_required_header_in_pathways_raises_feed_file_error(
    tmp_path: pathlib.Path,
) -> None:
    _write(tmp_path, "stops.txt", "stop_id\nS1\n")
    _write(
        tmp_path,
        "pathways.txt",
        "pathway_id,from_stop_id,to_stop_id,is_bidirectional\nP1,S1,S1,1\n",
    )
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "pathways.txt"
    assert isinstance(info.value.__cause__, ValueError)


def test_duplicate_required_header_raises_feed_file_error(
    tmp_path: pathlib.Path,
) -> None:
    _write(tmp_path, "stops.txt", "stop_id\nS1\n")
    _write(
        tmp_path,
        "pathways.txt",
        "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional,pathway_mode\n"
        "P1,S1,S1,1,1,2\n",
    )
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "pathways.txt"
    assert isinstance(info.value.__cause__, ValueError)


def test_header_validation_precedes_row_loading(tmp_path: pathlib.Path) -> None:
    """Header check runs before row normalization: a bad pathway header is
    reported even when ``stops.txt`` rows would otherwise trip a conflicting
    duplicate in ``_feed.load``."""
    _write(
        tmp_path,
        "stops.txt",
        "stop_id,stop_name\nS1,A\nS1,B\n",
    )
    _write(tmp_path, "pathways.txt", "no required header here\nv\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "pathways.txt"
    assert isinstance(info.value.__cause__, ValueError)


def test_empty_file_raises_feed_file_error(tmp_path: pathlib.Path) -> None:
    _write(tmp_path, "stops.txt", "")
    _write(tmp_path, "pathways.txt", "pathway_id\nP1\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "stops.txt"


def test_header_only_file_is_accepted(tmp_path: pathlib.Path) -> None:
    """A header row with zero data rows is valid (empty iterable)."""
    _write(tmp_path, "stops.txt", "stop_id\n")
    _write(
        tmp_path,
        "pathways.txt",
        "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\n",
    )
    result = _csv.load_files(tmp_path)
    assert list(result.feed._stops.keys()) == []
    assert list(result.feed._pathways.keys()) == []


# ---------------------------------------------------------------------------
# I/O failure
# ---------------------------------------------------------------------------


def test_io_failure_raises_feed_file_error(tmp_path: pathlib.Path) -> None:
    """``stops.txt`` exists but is a directory: open() raises IsADirectoryError."""
    (tmp_path / "stops.txt").mkdir()
    _write(tmp_path, "pathways.txt", "pathway_id\nP1\n")
    with pytest.raises(FeedFileError) as info:
        _csv.load_files(tmp_path)
    assert info.value.path == tmp_path / "stops.txt"
    assert isinstance(info.value.__cause__, OSError)


# ---------------------------------------------------------------------------
# Accepted edge cases: UTF-8 BOM, unknown extra headers/values, cwd
# ---------------------------------------------------------------------------


_PATHWAYS_HEADER_MIN = (
    "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\n"
)


def test_utf8_bom_is_accepted(tmp_path: pathlib.Path) -> None:
    _write_bytes(
        tmp_path,
        "stops.txt",
        b"\xef\xbb\xbfstop_id,stop_name,stop_lat,stop_lon\nS1,Stop,39.0,-75.0\n",
    )
    _write(tmp_path, "pathways.txt", _PATHWAYS_HEADER_MIN + "P1,S1,S1,1,1\n")
    result = _csv.load_files(tmp_path)
    assert "S1" in result.feed._stops
    assert result.feed._stops["S1"].name == "Stop"


def test_unknown_extra_headers_are_ignored(tmp_path: pathlib.Path) -> None:
    _write(
        tmp_path,
        "stops.txt",
        "stop_id,unknown_col,another_unknown\nS1,foo,bar\n",
    )
    _write(tmp_path, "pathways.txt", _PATHWAYS_HEADER_MIN + "P1,S1,S1,1,1\n")
    result = _csv.load_files(tmp_path)
    assert "S1" in result.feed._stops


def test_unknown_extra_row_values_are_ignored(tmp_path: pathlib.Path) -> None:
    """Extra cells beyond the header are parked under a private restkey and
    ignored by ``_feed.load`` as an unknown row key."""
    _write(tmp_path, "stops.txt", "stop_id\nS1,EXTRA\n")
    _write(tmp_path, "pathways.txt", _PATHWAYS_HEADER_MIN + "P1,S1,S1,1,1\n")
    result = _csv.load_files(tmp_path)
    assert "S1" in result.feed._stops


def test_directory_relative_loading_is_cwd_independent(
    tmp_path: pathlib.Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Changing the process cwd does not affect absolute-path loading."""
    _write_minimal_feed(tmp_path)
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    monkeypatch.chdir(elsewhere)
    result = _csv.load_files(tmp_path)
    assert "S1" in result.feed._stops


def test_directory_relative_loading_accepts_relative_path(
    tmp_path: pathlib.Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _write_minimal_feed(tmp_path)
    monkeypatch.chdir(tmp_path)
    result = _csv.load_files(".")
    assert "S1" in result.feed._stops


def test_load_files_accepts_string_path(tmp_path: pathlib.Path) -> None:
    _write_minimal_feed(tmp_path)
    result = _csv.load_files(str(tmp_path))
    assert "S1" in result.feed._stops


def test_load_files_accepts_path_object(tmp_path: pathlib.Path) -> None:
    _write_minimal_feed(tmp_path)
    result = _csv.load_files(tmp_path)
    assert "S1" in result.feed._stops


# ---------------------------------------------------------------------------
# No double-parsing: raw cell strings reach _feed.load
# ---------------------------------------------------------------------------


def test_csv_passes_raw_cell_strings_to_feed_load(
    tmp_path: pathlib.Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """filesystem-snapshot: ``_csv`` must not double-parse cells.

    Wraps the ``load`` name imported into ``_csv`` (which is the real
    ``_feed.load``) with a delegating spy that records inputs. The real
    ``_feed.load`` still performs every value normalization.
    """
    _write(tmp_path, "stops.txt", "stop_id,location_type\nS1,0\n")
    _write(
        tmp_path,
        "pathways.txt",
        "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional,"
        "traversal_time,length\n"
        "P1,S1,S1,1,1,42,12.5\n",
    )

    captured: dict[str, Any] = {}
    original = _csv.load  # type: ignore[attr-defined]

    def spy(**kwargs: Any) -> LoadResult:
        captured.update(kwargs)
        return original(**kwargs)

    monkeypatch.setattr(_csv, "load", spy)

    _csv.load_files(tmp_path)

    stops = captured["stops"]
    pathways = captured["pathways"]
    assert isinstance(stops, tuple)
    assert isinstance(pathways, tuple)
    stop_row: Mapping[str, object] = stops[0]
    pathway_row: Mapping[str, object] = pathways[0]
    # Raw CSV strings reach _feed.load unchanged (no pre-coercion).
    assert stop_row["stop_id"] == "S1"
    assert stop_row["location_type"] == "0"
    assert pathway_row["pathway_mode"] == "1"
    assert pathway_row["is_bidirectional"] == "1"
    assert pathway_row["traversal_time"] == "42"
    assert pathway_row["length"] == "12.5"
    # And the resulting feed reflects exactly one normalization pass.
    pw = _csv.load_files(tmp_path).feed._pathways["P1"]
    assert pw.traversal_time == 42
    assert pw.length == 12.5
    assert pw.mode == "walkway"


# ---------------------------------------------------------------------------
# Conflicting duplicate IDs from CSV propagate as ValueError (per §4 table)
# ---------------------------------------------------------------------------


def test_conflicting_duplicate_stop_id_in_csv_propagates_value_error(
    tmp_path: pathlib.Path,
) -> None:
    """§4: ``load_files`` surfaces ``load``'s conflicting-duplicate ValueError."""
    _write(
        tmp_path,
        "stops.txt",
        "stop_id,stop_name\nS1,A\nS1,B\n",
    )
    _write(tmp_path, "pathways.txt", _PATHWAYS_HEADER_MIN + "P1,S1,S1,1,1\n")
    with pytest.raises(ValueError):
        _csv.load_files(tmp_path)
