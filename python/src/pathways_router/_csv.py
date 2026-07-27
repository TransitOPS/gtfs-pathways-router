"""Strict three-file CSV adapter for GTFS pathways feeds.

Reads ``stops.txt``, ``pathways.txt``, and the optional ``levels.txt`` from a
caller-supplied directory, validates required headers BEFORE row
normalization, and delegates all cell parsing to
:func:`pathways_router._feed.load`. The adapter implements no second value
parser; the filesystem is the only true external boundary.

This is the internal file-loading seam. Step 10 publishes the public
``load_files`` facade in :mod:`pathways_router._api`.
"""

from __future__ import annotations

import csv
from collections.abc import Sequence
from pathlib import Path

from ._errors import FeedFileError
from ._feed import LoadResult, Row, load

__all__ = ["load_files"]


_STOPS_FILE = "stops.txt"
_PATHWAYS_FILE = "pathways.txt"
_LEVELS_FILE = "levels.txt"

# Required-header tables per Architecture §4 "Row and CSV admissibility" and
# the canonical GTFS pathways spec: stops.txt needs at least ``stop_id``;
# pathways.txt needs its five identity/mode/bidirectional columns; levels.txt
# (optional) needs at least ``level_id`` when present.
_STOPS_REQUIRED: frozenset[str] = frozenset({"stop_id"})
_PATHWAYS_REQUIRED: frozenset[str] = frozenset(
    {
        "pathway_id",
        "from_stop_id",
        "to_stop_id",
        "pathway_mode",
        "is_bidirectional",
    }
)
_LEVELS_REQUIRED: frozenset[str] = frozenset({"level_id"})


def _validate_header(
    fieldnames: Sequence[str] | None,
    required: frozenset[str],
) -> None:
    """Reject a missing header, NUL in a header, or missing/duplicate required fields.

    Raises :class:`ValueError`; callers wrap it as :class:`FeedFileError`.
    """
    if fieldnames is None:
        raise ValueError("missing CSV header")
    seen: set[str] = set()
    for name in fieldnames:
        if "\x00" in name:
            raise ValueError("NUL in CSV header")
        if name in required and name in seen:
            raise ValueError(f"duplicate required header: {name!r}")
        seen.add(name)
    missing = required - seen
    if missing:
        raise ValueError(f"missing required headers: {sorted(missing)}")


def _reject_nul_in_value(value: object) -> None:
    """Recursively reject NUL bytes in any string reachable from ``value``."""
    if isinstance(value, str):
        if "\x00" in value:
            raise ValueError("NUL in CSV field")
    elif isinstance(value, list):
        for item in value:
            _reject_nul_in_value(item)


def _read_csv(path: Path, required: frozenset[str]) -> tuple[Row, ...]:
    """Open, parse, and validate a single CSV file as string-keyed row mappings.

    Header validation runs BEFORE any data row is consumed. Raises
    :class:`FeedFileError(path) from cause` for any filesystem, decoding,
    header, or CSV syntax failure; the original exception is preserved in
    ``__cause__``.
    """
    try:
        with path.open("r", encoding="utf-8-sig", newline="") as fp:
            # ``strict=True`` makes the parser raise csv.Error on bad input;
            # ``restkey`` parks extra-column values under a string key that
            # ``_feed.load`` ignores as an unknown row key.
            reader = csv.DictReader(fp, strict=True, restkey="__extras__")
            _validate_header(reader.fieldnames, required)
            rows: list[Row] = []
            for raw in reader:
                for value in raw.values():
                    _reject_nul_in_value(value)
                rows.append(raw)
            return tuple(rows)
    except (OSError, UnicodeError, csv.Error, ValueError) as exc:
        raise FeedFileError(path) from exc


def load_files(directory: str | Path) -> LoadResult:
    """Load a GTFS pathways feed from a directory of three CSV files.

    Reads the required ``stops.txt`` and ``pathways.txt`` and the optional
    ``levels.txt`` from ``directory``. Validates required headers BEFORE row
    normalization, then delegates all cell parsing to
    :func:`pathways_router._feed.load`. The adapter does not implement a
    second value parser.

    Raises :class:`FeedFileError` chained from the original
    :class:`OSError`, :class:`UnicodeError`, or :class:`csv.Error` for any
    filesystem, decoding, header, or CSV syntax failure. A missing
    ``levels.txt`` is treated as an empty level set, not an error. The
    failing :attr:`FeedFileError.path` is always the offending file path,
    never the directory.
    """
    root = Path(directory)
    stops_path = root / _STOPS_FILE
    pathways_path = root / _PATHWAYS_FILE
    levels_path = root / _LEVELS_FILE

    stop_rows = _read_csv(stops_path, _STOPS_REQUIRED)
    pathway_rows = _read_csv(pathways_path, _PATHWAYS_REQUIRED)

    levels_rows: tuple[Row, ...] = ()
    if levels_path.exists():
        levels_rows = _read_csv(levels_path, _LEVELS_REQUIRED)

    return load(
        stops=stop_rows,
        pathways=pathway_rows,
        levels=levels_rows,
    )
