"""External-corpus safety guard and opt-in SEPTA execution seam."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from tests.conftest import SharedPaths, load_query

from pathways_router import build, load_files, plan

_PUBLISHER_SUFFIXES = {".csv", ".txt", ".zip", ".gz", ".osm", ".pbf"}


def test_external_directory_contains_no_publisher_bytes(
    repository_paths: SharedPaths,
) -> None:
    external = repository_paths.cases / "external"
    offenders = [
        path.relative_to(external)
        for path in external.rglob("*")
        if path.is_file() and path.suffix.lower() in _PUBLISHER_SUFFIXES
    ]
    assert offenders == []


def test_septa_olney_cases_are_opt_in(repository_paths: SharedPaths) -> None:
    configured = os.environ.get("PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR")
    if configured is None:
        pytest.skip("set PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR to run SEPTA Olney cases")
    case_root = Path(configured)
    feed = case_root / "feed"
    loaded = load_files(feed)
    graph = build(loaded.feed).graph
    queries = repository_paths.cases / "external" / "olney" / "queries"
    for query_path in sorted(queries.glob("*.json")):
        query = load_query(query_path)
        if query["execution"] != "library":
            continue
        itinerary = plan(
            graph,
            origin_id=query["request"]["from"],
            destination_id=query["request"]["to"],
            wheelchair=query["request"]["wheelchair"],
        )
        assert (
            itinerary.duration_seconds
            == query["expected"]["itinerary"]["duration_seconds"]
        )
