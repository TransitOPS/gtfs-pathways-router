"""Unit tests for ``pathways_router._graph.build`` — the immutable station
graph builder (step 7).

Step 7 CHECKPOINT: the graph topology (vertices, edges, elevator decomposition,
boarding-area links, diagnostics preservation) is fully built; the canonical
common-edge-byte SORT is deferred because ``_ordering.edge_sort_bytes`` is
fail-closed pending the unpublished common grammar. Adjacency lists are
frozen tuples in deterministic construction order. No Python sort fallback
is used (CRIT-005 / INV-004 unmet for this checkpoint).

Covers: AC-11 (recoverable faults preserve unaffected routing), AC-16
(ordinary/reverse pathways, boarding-area links, elevators, accessibility,
levels, and geometry fallback reproduce the shared graph contract and the
documented divergences — exact four reverse-edge field differences, per-
direction ``direction_angle``, per-(element, pathway) elevator-hop identity,
D4 level resolution for all element kinds, fixed ``math.pi`` elevator-board
angle, three-valued hop accessibility hardcoded to ``possible`` for GTFS
input per C43), AC-30 (private graph projection fields are populated with
documented values). Establishes CRIT-008 (recoverable faults preserve
unaffected routing — graph-construction portion) and the builder portion of
CRIT-006 (``BuildResult`` is deeply immutable; ``Graph`` is opaque). Preserves
CRIT-003 (``_graph → _diagnostics, _feed, _geometry, _ordering`` only),
CRIT-004 (no shared artifact writes), CRIT-005 (no Python sort fallback),
CRIT-007 (no numeric work outside named narrowing sites). Risk lenses:
``cross-step-contract``. Live invariants: INV-001 (OTP construction
semantics), INV-002 (deeply immutable graph), INV-004 (currently UNMET —
canonical sort deferred; documented), INV-005 (recoverable diagnostics
preserve valid routing), INV-007 (``_graph.build`` does not modify feed).
"""

from __future__ import annotations

import dataclasses
import inspect
import math
import random
from collections.abc import Iterable
from typing import Any

import pytest

from pathways_router import _graph
from pathways_router._diagnostics import DiagnosticCode
from pathways_router._feed import Feed, _Accessibility, _PathwayMode, load
from pathways_router._geometry import direction_angle as _direction_angle
from pathways_router._geometry import distance as _distance
from pathways_router._graph import (
    BuildResult,
    Graph,
    _Edge,
    _EdgeKind,
    _ElevatorHopKey,
    _Vertex,
    _VertexKind,
)
from pathways_router._graph import build as graph_build
from pathways_router._ordering import OrderingGrammarNotPublishedError
from pathways_router._ordering import edge_sort_bytes as _edge_sort_bytes
from tests._feed_builder import level_row, pathway_row, stop_row

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _strip_docstrings(source: str) -> str:
    """Strip triple-quoted docstrings for source-inspection checks.

    Mirrors the docstring-aware inspection pattern in steps 5/6 tests so the
    forbidden-token prose in module/function docstrings does not trip
    behavioral source inspections.
    """
    lines: list[str] = []
    in_docstring = False
    for line in source.splitlines():
        stripped = line.strip()
        if '"""' in stripped:
            count = stripped.count('"""')
            if count == 1:
                in_docstring = not in_docstring
            continue
        if not in_docstring:
            lines.append(line)
    return "\n".join(lines)


def _make_feed(
    *,
    stops: Iterable[dict[str, Any]] | None = None,
    pathways: Iterable[dict[str, Any]] | None = None,
    levels: Iterable[dict[str, Any]] | None = None,
) -> Feed:
    """Load a feed from row factories; defaults to a tiny valid 2-stop graph."""
    if stops is None:
        stops = [
            stop_row(stop_id="S1", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="S2", stop_lat=39.9501, stop_lon=-75.1601),
        ]
    if pathways is None:
        pathways = [pathway_row()]
    if levels is None:
        levels = []
    return load(stops=list(stops), pathways=list(pathways), levels=list(levels)).feed


def _vertex_kind_for_location_type(location_type: int) -> _VertexKind:
    return {
        0: _VertexKind.STOP,
        2: _VertexKind.ENTRANCE,
        3: _VertexKind.PATHWAY_NODE,
        4: _VertexKind.BOARDING_AREA,
    }[location_type]


def _edge_projection(edge: _Edge) -> tuple[Any, ...]:
    """Project an edge into a stable, comparable form (private test contract).

    Mirrors the AC-30 projection shape: kind, endpoint identities, every
    semantic scalar (floats via ``float.hex``), and the load-bearing
    ``angle`` / ``accessibility`` fields.
    """
    return (
        edge.kind.value,
        _vertex_key_projection(edge.from_vertex),
        _vertex_key_projection(edge.to_vertex),
        edge.traversal_time,
        float.hex(edge.distance) if isinstance(edge.distance, float) else edge.distance,
        edge.steps,
        float.hex(edge.slope) if isinstance(edge.slope, float) else edge.slope,
        float.hex(edge.angle) if isinstance(edge.angle, float) else edge.angle,
        edge.wheelchair_accessible,
        edge.signposted_as,
        edge.pathway_id,
        edge.mode.value if edge.mode is not None else None,
        edge.travel_time,
        edge.levels,
        edge.accessibility.value if edge.accessibility is not None else None,
    )


def _vertex_key_projection(vk: _Vertex | _ElevatorHopKey) -> tuple[Any, ...]:
    if isinstance(vk, _ElevatorHopKey):
        return ("hop", vk.element.kind.value, vk.element.id, vk.pathway_id)
    return (vk.kind.value, vk.id)


def _all_edges(graph: Graph) -> frozenset[_Edge]:
    """Return all edges in the graph as a hashable frozenset.

    Used by permutation tests where adjacency ORDER may differ across input
    permutations (INV-004 checkpoint caveat) but the SET of edges and their
    semantic content must be identical.
    """
    seen: set[_Edge] = set()
    for edges in graph._out_edges.values():
        seen.update(edges)
    return frozenset(seen)


def _edges_out(graph: Graph, vk: _Vertex | _ElevatorHopKey) -> tuple[_Edge, ...]:
    return graph._out_edges.get(vk, ())


def _edges_in(graph: Graph, vk: _Vertex | _ElevatorHopKey) -> tuple[_Edge, ...]:
    return graph._in_edges.get(vk, ())


def _find_edge(
    graph: Graph,
    *,
    kind: _EdgeKind,
    from_id: str | None = None,
    to_id: str | None = None,
) -> _Edge:
    """Find the first edge matching the criteria; raise if not found."""
    for edge in _all_edges(graph):
        if edge.kind is not kind:
            continue
        if from_id is not None and not (
            isinstance(edge.from_vertex, _Vertex) and edge.from_vertex.id == from_id
        ):
            continue
        if to_id is not None and not (
            isinstance(edge.to_vertex, _Vertex) and edge.to_vertex.id == to_id
        ):
            continue
        return edge
    raise AssertionError(
        f"no {kind.value} edge found from={from_id!r} to={to_id!r}"
    )


# ---------------------------------------------------------------------------
# Public surface and opaque shell
# ---------------------------------------------------------------------------


def test_build_returns_build_result_with_opaque_graph() -> None:
    """Production seam: ``_graph.build(feed) -> BuildResult``."""
    feed = _make_feed()
    result = graph_build(feed)
    assert isinstance(result, BuildResult)
    assert isinstance(result.graph, Graph)
    assert isinstance(result.diagnostics, tuple)


def test_build_does_not_modify_input_feed() -> None:
    """INV-007: ``_graph.build`` reads the feed without mutation."""
    feed = _make_feed()
    snapshot_stops = dict(feed._stops)
    snapshot_pathways = dict(feed._pathways)
    snapshot_levels = dict(feed._levels)
    graph_build(feed)
    assert dict(feed._stops) == snapshot_stops
    assert dict(feed._pathways) == snapshot_pathways
    assert dict(feed._levels) == snapshot_levels


def test_build_result_is_deeply_frozen() -> None:
    feed = _make_feed()
    result = graph_build(feed)
    with pytest.raises(dataclasses.FrozenInstanceError):
        result.graph = result.graph  # type: ignore[misc]
    with pytest.raises(dataclasses.FrozenInstanceError):
        result.diagnostics = ()  # type: ignore[misc]


def test_build_emits_no_extra_diagnostics_for_clean_feed() -> None:
    """All 8 loader diagnostics are emitted at LOAD time (step 2 learning).
    A clean feed produces an empty builder diagnostics tuple."""
    feed = _make_feed()
    result = graph_build(feed)
    assert result.diagnostics == ()


# ---------------------------------------------------------------------------
# Vertex indexing (D1: any station element is addressable)
# ---------------------------------------------------------------------------


def test_vertices_created_for_each_supported_location_type_with_coords() -> None:
    """D1: stop / entrance / pathway_node / boarding_area are all addressable
    when they have resolved coordinates. Vertices are NOT created for stations
    (location_type=1) or elements with unresolved coordinates."""
    feed = _make_feed(
        stops=[
            stop_row(
                stop_id="S1", location_type=0, stop_lat=39.95, stop_lon=-75.16
            ),
            stop_row(
                stop_id="E1", location_type=2, stop_lat=39.9501, stop_lon=-75.1601
            ),
            stop_row(
                stop_id="N1", location_type=3, stop_lat=39.9502, stop_lon=-75.1602
            ),
            stop_row(
                stop_id="B1",
                location_type=4,
                stop_lat=39.9503,
                stop_lon=-75.1603,
                parent_station="S1",
            ),
            # Missing coordinates → no vertex.
            stop_row(stop_id="Z", location_type=0, stop_lat=None, stop_lon=None),
        ],
        pathways=[],
    )
    result = graph_build(feed)
    keys = {
        (vk.kind.value, vk.id)
        for vk in result.graph._vertices
        if isinstance(vk, _Vertex)
    }
    assert keys == {
        ("stop", "S1"),
        ("entrance", "E1"),
        ("pathway_node", "N1"),
        ("boarding_area", "B1"),
    }


def test_vertex_map_includes_elevator_hop_keys_after_build() -> None:
    """Elevator pathways contribute per-(element, pathway) hop vertices."""
    feed = _make_feed(
        stops=[
            stop_row(
                stop_id="A",
                location_type=0,
                stop_lat=39.95,
                stop_lon=-75.16,
                level_id="L1",
            ),
            stop_row(
                stop_id="B",
                location_type=0,
                stop_lat=39.95,
                stop_lon=-75.16,
                level_id="L2",
            ),
        ],
        pathways=[
            pathway_row(
                pathway_id="ELEV1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
            )
        ],
        levels=[
            level_row(level_id="L1", level_index=0.0),
            level_row(level_id="L2", level_index=2.0),
        ],
    )
    result = graph_build(feed)
    hop_keys = [vk for vk in result.graph._vertices if isinstance(vk, _ElevatorHopKey)]
    assert len(hop_keys) == 2
    pathway_ids = {hk.pathway_id for hk in hop_keys}
    assert pathway_ids == {"ELEV1"}


# ---------------------------------------------------------------------------
# Ordinary pathway edges (AC-16, four-field reverse difference)
# ---------------------------------------------------------------------------


def test_ordinary_pathway_builds_forward_and_reverse_edges() -> None:
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="B", stop_lat=39.9601, stop_lon=-75.1701),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW1",
                pathway_mode=1,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
                traversal_time=42,
                length=12.5,
                stair_count=4,
                max_slope=0.08,
                signposted_as="Exit",
                reversed_signposted_as="Entry",
            )
        ],
    )
    result = graph_build(feed)
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    out_a = _edges_out(result.graph, a)
    out_b = _edges_out(result.graph, b)
    assert len(out_a) == 1
    assert len(out_b) == 1
    assert out_a[0].kind is _EdgeKind.PATHWAY
    assert out_b[0].kind is _EdgeKind.PATHWAY


def test_forward_and_reverse_pathway_share_one_computed_distance() -> None:
    """Per AC-16 / OTP ``createPathwayEdgesAndAddThemToGraph``: ONE
    ``distance`` computation per forward/reverse pair (the value is reused
    for both directions). Verified by exact equality of the binary64 bits."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="B", stop_lat=39.9601, stop_lon=-75.1701),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW1",
                pathway_mode=1,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
                length=0.0,  # geometry fallback
            )
        ],
    )
    result = graph_build(feed)
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    fwd = _edges_out(result.graph, a)[0]
    rev = _edges_out(result.graph, b)[0]
    # Bit-exact equality: the same single computed value is reused.
    assert float.hex(fwd.distance) == float.hex(rev.distance)
    assert fwd.distance > 0.0


def test_distance_call_count_is_one_per_forward_reverse_pair(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """cross-step-contract: ``_geometry.distance`` is called EXACTLY once per
    forward/reverse edge pair (the value is reused), even when both edges are
    built. Spies on the imported alias in ``_graph``."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="B", stop_lat=39.9601, stop_lon=-75.1701),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW1",
                pathway_mode=1,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
                length=0.0,  # forces geometry fallback
            )
        ],
    )

    calls: list[tuple[float, float, float, float]] = []
    real = _distance

    def spy(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        calls.append((lat1, lon1, lat2, lon2))
        return real(lat1, lon1, lat2, lon2)

    monkeypatch.setattr(_graph, "_distance", spy)
    graph_build(feed)
    assert len(calls) == 1, (
        f"expected exactly one _geometry.distance call per pair, got {len(calls)}"
    )


def test_reverse_edge_differs_in_exactly_four_fields() -> None:
    """AC-16: reverse edge differs from forward in EXACTLY four fields:
    (1) endpoints (from_vertex/to_vertex swapped), (2) signposted_as vs
    reversed_signposted_as, (3) signed steps (negated), (4) signed slope
    (negated). Every other field is identical."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="B", stop_lat=39.9601, stop_lon=-75.1701),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW1",
                pathway_mode=2,  # stairs
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
                traversal_time=20,
                length=5.0,
                stair_count=10,
                max_slope=0.12,
                signposted_as="Up",
                reversed_signposted_as="Down",
            )
        ],
    )
    result = graph_build(feed)
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    fwd = _edges_out(result.graph, a)[0]
    rev = _edges_out(result.graph, b)[0]

    # Field (1): endpoints swapped.
    assert fwd.from_vertex == a
    assert fwd.to_vertex == b
    assert rev.from_vertex == b
    assert rev.to_vertex == a
    # Field (2): reverse signage.
    assert fwd.signposted_as == "Up"
    assert rev.signposted_as == "Down"
    # Field (3): signed steps negated.
    assert fwd.steps == 10
    assert rev.steps == -10
    # Field (4): signed slope negated.
    assert float.hex(fwd.slope) == float.hex(0.12)
    assert float.hex(rev.slope) == float.hex(-0.12)

    # Every OTHER field must be identical between forward and reverse.
    assert fwd.kind is rev.kind
    assert fwd.traversal_time == rev.traversal_time
    assert float.hex(fwd.distance) == float.hex(rev.distance)
    assert fwd.wheelchair_accessible == rev.wheelchair_accessible
    assert fwd.pathway_id == rev.pathway_id
    assert fwd.mode is rev.mode
    # elevator-only fields are default on pathway edges
    assert fwd.travel_time == rev.travel_time == 0
    assert fwd.levels == rev.levels == 0
    assert fwd.accessibility is rev.accessibility is None


def test_each_direction_angle_is_independently_computed_not_negated() -> None:
    """AC-16 / step 5 learning: ``direction_angle`` is NOT bit-symmetric.
    Each direction's angle is computed from its OWN endpoint order, NOT
    negated from the forward angle."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="B", stop_lat=39.9601, stop_lon=-75.1701),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW1",
                pathway_mode=1,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
                length=10.0,
            )
        ],
    )
    result = graph_build(feed)
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    fwd = _edges_out(result.graph, a)[0]
    rev = _edges_out(result.graph, b)[0]

    # Cross-check against direct independent computation.
    assert float.hex(fwd.angle) == float.hex(
        _direction_angle(39.95, -75.16, 39.9601, -75.1701)
    )
    assert float.hex(rev.angle) == float.hex(
        _direction_angle(39.9601, -75.1701, 39.95, -75.16)
    )
    # And confirm it is NOT just the negation of the forward angle.
    assert float.hex(rev.angle) != float.hex(-fwd.angle)


def test_ordinary_pathway_uses_declared_length_when_positive() -> None:
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="B", stop_lat=39.9601, stop_lon=-75.1701),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW1",
                pathway_mode=1,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=0,
                length=42.5,
            )
        ],
    )
    result = graph_build(feed)
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    fwd = _edges_out(result.graph, a)[0]
    assert fwd.distance == 42.5


def test_pathway_wheelchair_accessible_follows_mode() -> None:
    """OTP ``Pathway.isPathwayModeWheelchairAccessible``: True iff mode is NOT
    stairs (2) and NOT escalator (4)."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="B", stop_lat=39.951, stop_lon=-75.161),
            stop_row(stop_id="C", stop_lat=39.952, stop_lon=-75.162),
            stop_row(stop_id="D", stop_lat=39.953, stop_lon=-75.163),
            stop_row(stop_id="E", stop_lat=39.954, stop_lon=-75.164),
        ],
        pathways=[
            pathway_row(
                pathway_id="WALK", pathway_mode=1, from_stop_id="A", to_stop_id="B"
            ),
            pathway_row(
                pathway_id="STAIR", pathway_mode=2, from_stop_id="B", to_stop_id="C"
            ),
            pathway_row(
                pathway_id="MOVE", pathway_mode=3, from_stop_id="C", to_stop_id="D"
            ),
            pathway_row(
                pathway_id="ESC", pathway_mode=4, from_stop_id="D", to_stop_id="E"
            ),
        ],
    )
    result = graph_build(feed)
    walk = _find_edge(result.graph, kind=_EdgeKind.PATHWAY, from_id="A", to_id="B")
    stair = _find_edge(result.graph, kind=_EdgeKind.PATHWAY, from_id="B", to_id="C")
    move = _find_edge(result.graph, kind=_EdgeKind.PATHWAY, from_id="C", to_id="D")
    esc = _find_edge(result.graph, kind=_EdgeKind.PATHWAY, from_id="D", to_id="E")
    assert walk.wheelchair_accessible is True
    assert stair.wheelchair_accessible is False
    assert move.wheelchair_accessible is True
    assert esc.wheelchair_accessible is False


def test_unidirectional_pathway_does_not_produce_reverse_edge() -> None:
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="B", stop_lat=39.951, stop_lon=-75.161),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW1",
                pathway_mode=1,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=0,
                length=10.0,
            )
        ],
    )
    result = graph_build(feed)
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    assert len(_edges_out(result.graph, a)) == 1
    assert len(_edges_out(result.graph, b)) == 0


# ---------------------------------------------------------------------------
# Boarding-area implicit edges (C15, strict POSSIBLE accessibility)
# ---------------------------------------------------------------------------


def test_boarding_area_builds_implicit_bidirectional_edges_to_parent_stop() -> None:
    feed = _make_feed(
        stops=[
            stop_row(stop_id="P", location_type=0, stop_lat=39.95, stop_lon=-75.16),
            stop_row(
                stop_id="BA",
                location_type=4,
                stop_lat=39.9501,
                stop_lon=-75.1601,
                parent_station="P",
                wheelchair_boarding=1,
            ),
        ],
        pathways=[],
    )
    result = graph_build(feed)
    ba = _Vertex(kind=_VertexKind.BOARDING_AREA, id="BA")
    p = _Vertex(kind=_VertexKind.STOP, id="P")
    out_ba = _edges_out(result.graph, ba)
    out_p = _edges_out(result.graph, p)
    assert len(out_ba) == 1
    assert len(out_p) == 1
    assert out_ba[0].kind is _EdgeKind.PATHWAY
    assert out_p[0].kind is _EdgeKind.PATHWAY
    # Both directions share the same wheelchair_accessible flag (OTP pattern).
    assert out_ba[0].wheelchair_accessible is True
    assert out_p[0].wheelchair_accessible is True


def test_boarding_area_wheelchair_accessible_is_strict_possible() -> None:
    """Boarding-area edge wheelchair_accessible is True iff
    wheelchair_boarding == POSSIBLE (strict equality, not "POSSIBLE or
    NO_INFORMATION")."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="P", location_type=0, stop_lat=39.95, stop_lon=-75.16),
            stop_row(
                stop_id="B_POSS",
                location_type=4,
                stop_lat=39.9501,
                stop_lon=-75.1601,
                parent_station="P",
                wheelchair_boarding=1,
            ),
            stop_row(
                stop_id="B_NO_INFO",
                location_type=4,
                stop_lat=39.9502,
                stop_lon=-75.1602,
                parent_station="P",
                wheelchair_boarding=0,
            ),
            stop_row(
                stop_id="B_NOT",
                location_type=4,
                stop_lat=39.9503,
                stop_lon=-75.1603,
                parent_station="P",
                wheelchair_boarding=2,
            ),
        ],
        pathways=[],
    )
    result = graph_build(feed)
    edge_poss = _find_edge(result.graph, kind=_EdgeKind.PATHWAY, from_id="B_POSS")
    edge_no_info = _find_edge(result.graph, kind=_EdgeKind.PATHWAY, from_id="B_NO_INFO")
    edge_not = _find_edge(result.graph, kind=_EdgeKind.PATHWAY, from_id="B_NOT")
    assert edge_poss.wheelchair_accessible is True
    assert edge_no_info.wheelchair_accessible is False
    assert edge_not.wheelchair_accessible is False


def test_boarding_area_with_missing_parent_vertex_is_skipped() -> None:
    """If the boarding area's parent has no resolved coordinates, the implicit
    edge is skipped silently (ORPHAN_BOARDING_AREA / MISSING_COORDINATE was
    already emitted at LOAD time). The boarding area itself still has a
    vertex (it has resolved coordinates); only the implicit edge is absent."""
    feed = _make_feed(
        stops=[
            stop_row(
                stop_id="P", location_type=0, stop_lat=None, stop_lon=None
            ),  # missing coord
            stop_row(
                stop_id="BA",
                location_type=4,
                stop_lat=39.95,
                stop_lon=-75.16,
                parent_station="P",
            ),
        ],
        pathways=[],
    )
    result = graph_build(feed)
    # BA has resolved coordinates → it has a vertex.
    ba = _Vertex(kind=_VertexKind.BOARDING_AREA, id="BA")
    assert ba in result.graph._vertices
    # But no implicit edge links BA to P (P had no vertex).
    assert _edges_out(result.graph, ba) == ()
    assert _edges_in(result.graph, ba) == ()


# ---------------------------------------------------------------------------
# Elevator decomposition (D4 level resolution, C43 accessibility, math.pi)
# ---------------------------------------------------------------------------


def test_bidirectional_elevator_produces_six_edges() -> None:
    """A bidirectional elevator pathway decomposes into 3 forward + 3 reverse
    edges (board, hop, alight) using two per-(element, pathway) hop vertices."""
    feed = _make_feed(
        stops=[
            stop_row(
                stop_id="A",
                location_type=0,
                stop_lat=39.95,
                stop_lon=-75.16,
                level_id="L1",
            ),
            stop_row(
                stop_id="B",
                location_type=0,
                stop_lat=39.95,
                stop_lon=-75.16,
                level_id="L2",
            ),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
                traversal_time=20,
            )
        ],
        levels=[
            level_row(level_id="L1", level_index=0.0),
            level_row(level_id="L2", level_index=2.0),
        ],
    )
    result = graph_build(feed)
    edges = _all_edges(result.graph)
    boards = [e for e in edges if e.kind is _EdgeKind.ELEVATOR_BOARD]
    hops = [e for e in edges if e.kind is _EdgeKind.ELEVATOR_HOP]
    alights = [e for e in edges if e.kind is _EdgeKind.ELEVATOR_ALIGHT]
    assert len(boards) == 2
    assert len(hops) == 2
    assert len(alights) == 2


def test_unidirectional_elevator_produces_three_edges() -> None:
    feed = _make_feed(
        stops=[
            stop_row(
                stop_id="A",
                location_type=0,
                stop_lat=39.95,
                stop_lon=-75.16,
                level_id="L1",
            ),
            stop_row(
                stop_id="B",
                location_type=0,
                stop_lat=39.95,
                stop_lon=-75.16,
                level_id="L2",
            ),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=0,
                traversal_time=20,
            )
        ],
        levels=[
            level_row(level_id="L1", level_index=0.0),
            level_row(level_id="L2", level_index=2.0),
        ],
    )
    result = graph_build(feed)
    edges = _all_edges(result.graph)
    boards = [e for e in edges if e.kind is _EdgeKind.ELEVATOR_BOARD]
    hops = [e for e in edges if e.kind is _EdgeKind.ELEVATOR_HOP]
    alights = [e for e in edges if e.kind is _EdgeKind.ELEVATOR_ALIGHT]
    assert len(boards) == 1
    assert len(hops) == 1
    assert len(alights) == 1


def test_elevator_board_edge_carries_fixed_pi_angle() -> None:
    """§4: every elevator-board edge stores the fixed angle ``math.pi``."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16, level_id="L1"),
            stop_row(stop_id="B", stop_lat=39.95, stop_lon=-75.16, level_id="L2"),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
            )
        ],
        levels=[
            level_row(level_id="L1"),
            level_row(level_id="L2", level_index=2.0),
        ],
    )
    result = graph_build(feed)
    for edge in _all_edges(result.graph):
        if edge.kind is _EdgeKind.ELEVATOR_BOARD:
            assert float.hex(edge.angle) == float.hex(math.pi)


def test_elevator_hop_edge_accessibility_always_possible_for_gtfs() -> None:
    """C43: a GTFS-sourced elevator hop is always ``possible``. C82's gate is
    dead through the public API but the field carries the value."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16, level_id="L1"),
            stop_row(stop_id="B", stop_lat=39.95, stop_lon=-75.16, level_id="L2"),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
            )
        ],
        levels=[
            level_row(level_id="L1"),
            level_row(level_id="L2", level_index=2.0),
        ],
    )
    result = graph_build(feed)
    for edge in _all_edges(result.graph):
        if edge.kind is _EdgeKind.ELEVATOR_HOP:
            assert edge.accessibility is _Accessibility.POSSIBLE


def test_elevator_levels_resolve_via_d4_all_element_lookup() -> None:
    """D4: levels resolve for ALL element kinds (not just regular stops like
    OTP). When both endpoints have levels and they differ, levels is the
    absolute index difference; equal or missing levels fall back to one."""
    feed = _make_feed(
        stops=[
            stop_row(
                stop_id="A",
                location_type=2,  # entrance — D4 expands beyond stops
                stop_lat=39.95,
                stop_lon=-75.16,
                level_id="L1",
            ),
            stop_row(
                stop_id="B",
                location_type=3,  # pathway_node
                stop_lat=39.95,
                stop_lon=-75.16,
                level_id="L3",
            ),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
            )
        ],
        levels=[
            level_row(level_id="L1", level_index=0.0),
            level_row(level_id="L3", level_index=3.0),
        ],
    )
    result = graph_build(feed)
    hop_edges = [
        e for e in _all_edges(result.graph) if e.kind is _EdgeKind.ELEVATOR_HOP
    ]
    # Bidirectional: 2 hop edges (forward + reverse), both with levels=3.
    assert len(hop_edges) == 2
    assert all(e.levels == 3 for e in hop_edges)


def test_elevator_equal_levels_falls_back_to_one() -> None:
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16, level_id="L1"),
            stop_row(stop_id="B", stop_lat=39.95, stop_lon=-75.16, level_id="L1"),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
            )
        ],
        levels=[level_row(level_id="L1", level_index=2.0)],
    )
    result = graph_build(feed)
    hop_edges = [
        e for e in _all_edges(result.graph) if e.kind is _EdgeKind.ELEVATOR_HOP
    ]
    assert len(hop_edges) == 2
    assert all(e.levels == 1 for e in hop_edges)


def test_elevator_missing_levels_falls_back_to_one() -> None:
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16, level_id="L1"),
            stop_row(stop_id="B", stop_lat=39.95, stop_lon=-75.16),  # no level_id
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
            )
        ],
        levels=[level_row(level_id="L1", level_index=0.0)],
    )
    result = graph_build(feed)
    hop_edges = [
        e for e in _all_edges(result.graph) if e.kind is _EdgeKind.ELEVATOR_HOP
    ]
    assert len(hop_edges) == 2
    assert all(e.levels == 1 for e in hop_edges)


def test_elevator_travel_time_carries_pathway_traversal_time() -> None:
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16, level_id="L1"),
            stop_row(stop_id="B", stop_lat=39.95, stop_lon=-75.16, level_id="L2"),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
                traversal_time=23,
            )
        ],
        levels=[
            level_row(level_id="L1"),
            level_row(level_id="L2", level_index=2.0),
        ],
    )
    result = graph_build(feed)
    for edge in _all_edges(result.graph):
        if edge.kind is _EdgeKind.ELEVATOR_HOP:
            assert edge.travel_time == 23


def test_two_elevator_pathways_on_same_element_produce_distinct_hop_keys() -> None:
    """C39/C40: two elevator pathways touching the same element produce
    distinct hop vertices (per-(element, pathway) identity)."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16, level_id="L1"),
            stop_row(stop_id="B", stop_lat=39.95, stop_lon=-75.16, level_id="L2"),
            stop_row(stop_id="C", stop_lat=39.95, stop_lon=-75.16, level_id="L3"),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
            ),
            pathway_row(
                pathway_id="EL2",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="C",
            ),
        ],
        levels=[
            level_row(level_id="L1", level_index=0.0),
            level_row(level_id="L2", level_index=1.0),
            level_row(level_id="L3", level_index=2.0),
        ],
    )
    result = graph_build(feed)
    hop_keys_for_a = [
        vk
        for vk in result.graph._vertices
        if isinstance(vk, _ElevatorHopKey) and vk.element.id == "A"
    ]
    assert len(hop_keys_for_a) == 2
    pathway_ids = {hk.pathway_id for hk in hop_keys_for_a}
    assert pathway_ids == {"EL1", "EL2"}


def test_elevator_alight_edge_minimal_field_set() -> None:
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16, level_id="L1"),
            stop_row(stop_id="B", stop_lat=39.95, stop_lon=-75.16, level_id="L2"),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
            )
        ],
        levels=[
            level_row(level_id="L1"),
            level_row(level_id="L2", level_index=2.0),
        ],
    )
    result = graph_build(feed)
    for edge in _all_edges(result.graph):
        if edge.kind is _EdgeKind.ELEVATOR_ALIGHT:
            assert edge.traversal_time == 0
            assert edge.distance == 0.0
            assert edge.steps == 0
            assert edge.slope == 0.0
            assert edge.accessibility is None
            assert edge.mode is None
            assert edge.travel_time == 0
            assert edge.levels == 0


# ---------------------------------------------------------------------------
# Recoverable diagnostics preserve unaffected routing (CRIT-008, INV-005)
# ---------------------------------------------------------------------------


def test_simultaneous_fault_graph_preserves_unaffected_routing() -> None:
    """AC-11 / CRIT-008 / INV-005: a feed carrying simultaneous documented
    faults still builds a graph that routes through unaffected elements
    while every applicable diagnostic is reported by the loader."""
    stops = [
        stop_row(stop_id="GOOD_A", stop_lat=39.95, stop_lon=-75.16),
        stop_row(stop_id="GOOD_B", stop_lat=39.9501, stop_lon=-75.1601),
        # Missing coordinate (already emits MISSING_COORDINATE at load).
        stop_row(stop_id="NO_COORD", stop_lat=None, stop_lon=None),
        # Boarding area with orphan parent (ORPHAN_BOARDING_AREA at load).
        stop_row(
            stop_id="ORPHAN_BA",
            location_type=4,
            stop_lat=39.95,
            stop_lon=-75.16,
            parent_station="MISSING",
        ),
    ]
    pathways = [
        # Good pathway (unaffected).
        pathway_row(
            pathway_id="GOOD_PW",
            pathway_mode=1,
            from_stop_id="GOOD_A",
            to_stop_id="GOOD_B",
            length=10.0,
        ),
        # Pathway referencing the missing-coordinate stop is silently skipped
        # at build time (the missing-coordinate diagnostic was emitted at load).
        pathway_row(
            pathway_id="BAD_PW",
            pathway_mode=1,
            from_stop_id="GOOD_A",
            to_stop_id="NO_COORD",
            length=10.0,
        ),
    ]
    load_result = load(stops=stops, pathways=pathways)
    build_result = graph_build(load_result.feed)

    # The unaffected pathway built an edge.
    good_a = _Vertex(kind=_VertexKind.STOP, id="GOOD_A")
    good_b = _Vertex(kind=_VertexKind.STOP, id="GOOD_B")
    out_a = _edges_out(build_result.graph, good_a)
    assert any(
        e.to_vertex == good_b for e in out_a if e.kind is _EdgeKind.PATHWAY
    ), "unaffected pathway must remain routable"
    # No edge to NO_COORD was built.
    assert not any(
        isinstance(e.to_vertex, _Vertex) and e.to_vertex.id == "NO_COORD"
        for e in out_a
    )

    # The applicable diagnostics were reported by the loader (not re-emitted
    # by the builder, per step 2 learning).
    codes = {d.code for d in load_result.diagnostics}
    assert DiagnosticCode.MISSING_COORDINATE in codes
    assert DiagnosticCode.ORPHAN_BOARDING_AREA in codes
    # Builder does not double-count.
    assert build_result.diagnostics == ()


def test_unknown_pathway_mode_still_builds_edge() -> None:
    """An unknown pathway mode (already emitted UNKNOWN_PATHWAY_MODE at load)
    still produces a pathway edge — it is treated as a generic walk for
    topology purposes; the wheelchair_accessible flag follows OTP's rule
    (unknown is NOT stairs/escalator, so accessible)."""
    load_result = load(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="B", stop_lat=39.951, stop_lon=-75.161),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW_UNK",
                pathway_mode=99,
                from_stop_id="A",
                to_stop_id="B",
                length=10.0,
            )
        ],
    )
    assert any(
        d.code is DiagnosticCode.UNKNOWN_PATHWAY_MODE for d in load_result.diagnostics
    )
    build_result = graph_build(load_result.feed)
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    out = _edges_out(build_result.graph, a)
    assert len(out) == 1
    assert out[0].mode is _PathwayMode.UNKNOWN
    assert out[0].wheelchair_accessible is True


# ---------------------------------------------------------------------------
# Permutation invariance (INV-004 checkpoint caveat: SETS, not order)
# ---------------------------------------------------------------------------


def test_one_hundred_input_permutations_produce_identical_edge_sets() -> None:
    """100 input permutations produce identical graph edge SETS.

    INV-004 CHECKPOINT CAVEAT: because ``_ordering.edge_sort_bytes`` is fail-
    closed, adjacency ORDER within a vertex may differ across permutations
    (deterministic construction order tracks input order). The SET of edges
    and each edge's semantic content must be identical, proving the topology
    is row-order independent."""
    base_stops = [
        stop_row(
            stop_id=f"S{i}",
            stop_lat=39.95 + i * 0.001,
            stop_lon=-75.16 - i * 0.001,
        )
        for i in range(10)
    ]
    base_pathways = [
        pathway_row(
            pathway_id=f"PW{i}",
            pathway_mode=1,
            from_stop_id=f"S{i}",
            to_stop_id=f"S{(i + 1) % 10}",
            is_bidirectional=1,
            length=float(i + 1),
        )
        for i in range(10)
    ]

    baseline = graph_build(_make_feed(stops=base_stops, pathways=base_pathways))
    baseline_projection = frozenset(
        _edge_projection(e) for e in _all_edges(baseline.graph)
    )

    rng = random.Random(0xC0FFEE)
    for i in range(100):
        stops = list(base_stops)
        pathways = list(base_pathways)
        rng.shuffle(stops)
        rng.shuffle(pathways)
        result = graph_build(_make_feed(stops=stops, pathways=pathways))
        projection = frozenset(_edge_projection(e) for e in _all_edges(result.graph))
        assert projection == baseline_projection, (
            f"permutation {i}: edge SET diverged from baseline"
        )


def test_adjacency_order_within_vertex_is_construction_order_pre_grammar() -> None:
    """INV-004 CHECKPOINT: with the common ordering grammar unpublished,
    adjacency lists are in deterministic CONSTRUCTION ORDER (the order edges
    were appended during build), NOT common-canonical order. Two pathways on
    the same vertex appear in pathway-record iteration order."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="HUB", stop_lat=39.95, stop_lon=-75.16),
            stop_row(stop_id="A", stop_lat=39.951, stop_lon=-75.161),
            stop_row(stop_id="B", stop_lat=39.952, stop_lon=-75.162),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW_A",
                pathway_mode=1,
                from_stop_id="HUB",
                to_stop_id="A",
                is_bidirectional=0,
                length=1.0,
            ),
            pathway_row(
                pathway_id="PW_B",
                pathway_mode=1,
                from_stop_id="HUB",
                to_stop_id="B",
                is_bidirectional=0,
                length=2.0,
            ),
        ],
    )
    result = graph_build(feed)
    hub = _Vertex(kind=_VertexKind.STOP, id="HUB")
    out = _edges_out(result.graph, hub)
    assert len(out) == 2
    # Construction order: PW_A appended first, then PW_B.
    assert out[0].pathway_id == "PW_A"
    assert out[1].pathway_id == "PW_B"


def test_ordering_edge_sort_bytes_currently_fails_closed() -> None:
    """Documents the INV-004 checkpoint boundary: ``_ordering.edge_sort_bytes``
    raises until the common grammar is published. The builder does NOT bypass
    this by substituting a Python fallback sort."""
    with pytest.raises(OrderingGrammarNotPublishedError):
        _edge_sort_bytes(object())


# ---------------------------------------------------------------------------
# Deep immutability (INV-002)
# ---------------------------------------------------------------------------


def test_graph_is_isolated_from_post_build_feed_mutation() -> None:
    """INV-002: mutating the input feed after build cannot change the graph.

    The feed is itself opaque and immutable, but this test defensive-checks
    that no caller-mutable collection is reachable from the graph by
    attempting (and failing) to mutate through the internal mappings.
    """
    feed = _make_feed()
    result = graph_build(feed)
    # Internal mappings are MappingProxyType (read-only view).
    from types import MappingProxyType

    assert isinstance(result.graph._out_edges, MappingProxyType)
    assert isinstance(result.graph._in_edges, MappingProxyType)
    assert isinstance(result.graph._vertices, MappingProxyType)
    # Adjacency values are tuples (immutable).
    for edges in result.graph._out_edges.values():
        assert isinstance(edges, tuple)
    # Edges themselves are frozen+slotted records.
    for edges in result.graph._out_edges.values():
        for edge in edges:
            with pytest.raises(dataclasses.FrozenInstanceError):
                edge.distance = 999.0


def test_graph_out_edges_and_in_edges_are_consistent() -> None:
    """Every outgoing edge at vertex V is an incoming edge at its target."""
    feed = _make_feed(
        stops=[
            stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16, level_id="L1"),
            stop_row(stop_id="B", stop_lat=39.951, stop_lon=-75.161, level_id="L2"),
        ],
        pathways=[
            pathway_row(
                pathway_id="PW1",
                pathway_mode=1,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
                length=10.0,
            ),
            pathway_row(
                pathway_id="EL1",
                pathway_mode=5,
                from_stop_id="A",
                to_stop_id="B",
                is_bidirectional=1,
            ),
        ],
        levels=[
            level_row(level_id="L1"),
            level_row(level_id="L2", level_index=2.0),
        ],
    )
    result = graph_build(feed)
    for vk, out_tuple in result.graph._out_edges.items():
        for edge in out_tuple:
            assert edge in result.graph._in_edges[edge.to_vertex], (
                f"out-edge at {vk!r} missing from in-edges at {edge.to_vertex!r}"
            )


# ---------------------------------------------------------------------------
# Source inspection (CRIT-005: no Python sort fallback)
# ---------------------------------------------------------------------------


def test_graph_source_has_no_python_sort_on_edges() -> None:
    """CRIT-005 checkpoint: ``_graph`` source contains no ``sorted(`` call,
    no ``key=lambda`` fallback, and no tuple-order rich-comparison methods.
    The canonical common-edge-byte sort is deferred until the grammar is
    published."""
    source = _strip_docstrings(inspect.getsource(_graph))
    assert "sorted(" not in source, (
        "_graph must not call sorted() on edges: the canonical common sort is "
        "deferred until the ordering grammar is published; no Python fallback."
    )
    assert "key=lambda" not in source
    assert "def __lt__" not in source
    assert "def __gt__" not in source
    assert "def __le__" not in source
    assert "def __ge__" not in source


def test_graph_source_has_no_json_or_insertion_counter_or_object_identity() -> None:
    """CRIT-005: no JSON-based key, no insertion counter, no object-identity
    based ordering. ``json.dumps`` and ``import json`` are forbidden."""
    source = _strip_docstrings(inspect.getsource(_graph))
    assert "import json" not in source
    assert "json.dumps" not in source
    assert "json.loads" not in source
    assert "itertools.count" not in source
    assert " id(" not in source
    assert "(id(" not in source


def test_graph_internal_dependency_graph_acyclic_extended() -> None:
    """CRIT-003: ``_graph`` imports only the four modules named in the
    Architecture §4 acyclic graph. Step 7 must not introduce a
    ``_preferences`` import to use ``java_double_to_int`` (the level narrowing
    happens via ``int(abs(...))`` for in-range non-negative values)."""
    source = inspect.getsource(_graph)
    assert "from ._diagnostics import" in source
    assert "from ._feed import" in source
    assert "from ._geometry import" in source
    assert "from ._ordering import" in source
    for forbidden in (
        "from . import",
        "from ._api",
        "from ._errors",
        "from ._preferences",
        "from ._csv",
        "from ._traversal",
        "from ._search",
        "from ._itinerary",
        "import pathways_router",
    ):
        assert forbidden not in source, (
            f"_graph references forbidden import: {forbidden!r}"
        )


def test_graph_does_not_resolve_repository_paths() -> None:
    """INV-007 / CRIT-004: ``_graph.build`` does not read ``PORTING.md``,
    ``corpus/vectors/**``, or any filesystem path at runtime."""
    source = _strip_docstrings(inspect.getsource(_graph))
    forbidden = [
        "__file__",
        "os.path",
        "import os",
        "from os ",
        "import pathlib",
        "from pathlib",
        "Path(",
        "getcwd",
        "resolve(",
        "open(",
        "read_text",
        "read_bytes",
    ]
    for token in forbidden:
        assert token not in source, (
            f"_graph references forbidden path/IO token {token!r}"
        )


# ---------------------------------------------------------------------------
# Build over an empty feed (degenerate but valid)
# ---------------------------------------------------------------------------


def test_build_over_empty_feed_yields_empty_graph() -> None:
    """A feed with zero stops and zero pathways yields an empty graph; no
    edge cases trip the builder."""
    feed = _make_feed(stops=[], pathways=[])
    result = graph_build(feed)
    assert isinstance(result, BuildResult)
    assert len(result.graph._vertices) == 0
    assert len(result.graph._out_edges) == 0
    assert len(result.graph._in_edges) == 0
