"""Bounded independent Dijkstra checks and local-reproducer tests."""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from pathways_router import build, load
from pathways_router._graph import Graph, _Vertex
from pathways_router._search import shortest_path
from tests._feed_builder import pathway_row, stop_row
from tests.property import _repro
from tests.property._repro import write_property_reproducer


def _three_vertex_graph(
    *,
    direct: int,
    first_leg: int,
    second_leg: int,
    order: tuple[int, int, int] = (0, 1, 2),
) -> Graph:
    stops = [
        stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
        stop_row(stop_id="B", stop_lat=39.951, stop_lon=-75.161),
        stop_row(stop_id="C", stop_lat=39.952, stop_lon=-75.162),
    ]
    pathways = [
        pathway_row(
            pathway_id="AB", from_stop_id="A", to_stop_id="B", traversal_time=direct
        ),
        pathway_row(
            pathway_id="AC",
            from_stop_id="A",
            to_stop_id="C",
            traversal_time=first_leg,
        ),
        pathway_row(
            pathway_id="CB",
            from_stop_id="C",
            to_stop_id="B",
            traversal_time=second_leg,
        ),
    ]
    loaded = load(
        stops=[stops[index] for index in order],
        pathways=[pathways[index] for index in order],
    )
    return build(loaded.feed).graph


def _vertex(graph: Graph, identifier: str) -> _Vertex:
    return next(
        vertex
        for vertex in graph._vertices
        if isinstance(vertex, _Vertex) and vertex.id == identifier
    )


@settings(max_examples=30, deadline=None)
@given(
    direct=st.integers(min_value=1, max_value=20),
    first_leg=st.integers(min_value=1, max_value=10),
    second_leg=st.integers(min_value=1, max_value=10),
)
def test_concrete_search_matches_independent_small_graph_oracle(
    direct: int, first_leg: int, second_leg: int
) -> None:
    graph = _three_vertex_graph(
        direct=direct, first_leg=first_leg, second_leg=second_leg
    )
    outcome = shortest_path(
        graph, origin=_vertex(graph, "A"), destination=_vertex(graph, "B")
    )
    assert outcome.state is not None
    # Default walkway reluctance is exactly two.  The generated topology has
    # only a direct edge and a two-edge alternative, so this is an independent
    # arithmetic oracle rather than a second implementation of _search.
    assert outcome.state.weight == min(direct, first_leg + second_leg) * 2.0


def test_equal_cost_concrete_search_is_row_order_independent() -> None:
    first = _three_vertex_graph(
        direct=4, first_leg=2, second_leg=2, order=(0, 1, 2)
    )
    second = _three_vertex_graph(
        direct=4, first_leg=2, second_leg=2, order=(2, 0, 1)
    )
    first_result = shortest_path(
        first, origin=_vertex(first, "A"), destination=_vertex(first, "B")
    )
    second_result = shortest_path(
        second, origin=_vertex(second, "A"), destination=_vertex(second, "B")
    )
    assert first_result.state is not None
    assert second_result.state is not None
    first_path: list[str | None] = []
    second_path: list[str | None] = []
    for result, path in ((first_result, first_path), (second_result, second_path)):
        state = result.state
        assert state is not None
        while state.back_edge is not None:
            path.append(state.back_edge.pathway_id)
            assert state.back_state is not None
            state = state.back_state
    assert (
        first_result.state.weight,
        first_result.state.elapsed_ms,
        tuple(reversed(first_path)),
        first_result.ties,
    ) == (
        second_result.state.weight,
        second_result.state.elapsed_ms,
        tuple(reversed(second_path)),
        second_result.ties,
    ) == (8.0, 4_000, ("AB",), 1)


def test_final_reproducer_is_complete_and_python_local(tmp_path: Path) -> None:
    destination = write_property_reproducer(
        nodeid="tests/property/test_search_properties.py::test_final",
        drawn_input={"direct": 4},
        expected={"weight": 8.0},
        reproduce="@reproduce_failure('6.0.0', b'example')",
        artifact_directory=tmp_path,
    )
    payload = json.loads(destination.read_text(encoding="utf-8"))
    assert payload == {
        "drawn_input": {"direct": 4},
        "expected": {"weight": 8.0},
        "hypothesis_reproduce": "@reproduce_failure('6.0.0', b'example')",
        "package_version": "0.1.0",
        "test_nodeid": "tests/property/test_search_properties.py::test_final",
    }
    assert ".artifacts" not in str(destination) or destination.parent == tmp_path
    source = Path(_repro.__file__).read_text(encoding="utf-8")
    assert "subprocess" not in source
    assert "corpus/" not in source


def test_failed_replace_preserves_previous_complete_artifact(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    nodeid = "tests/property/test_search_properties.py::test_atomic"
    destination = write_property_reproducer(
        nodeid=nodeid,
        drawn_input={"case": "old"},
        expected={"result": "old"},
        reproduce="old",
        artifact_directory=tmp_path,
    )
    before = destination.read_bytes()

    def fail_replace(source: Path, target: Path) -> None:
        raise OSError("simulated replace failure")

    monkeypatch.setattr(os, "replace", fail_replace)
    with pytest.raises(OSError, match="simulated replace failure"):
        write_property_reproducer(
            nodeid=nodeid,
            drawn_input={"case": "new"},
            expected={"result": "new"},
            reproduce="new",
            artifact_directory=tmp_path,
        )
    assert destination.read_bytes() == before
    assert list(tmp_path.glob("*.tmp")) == []
