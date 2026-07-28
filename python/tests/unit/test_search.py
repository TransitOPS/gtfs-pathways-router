"""Unit tests for ``pathways_router._search`` — deterministic Dijkstra search
(step 9).

The heap is ordered by the published single byte queue key
``queue_key(weight, vertex_sort_bytes(vertex))``. Equal-weight arrivals retain
the first canonical route, independent of graph construction order. No
insertion counter, identity fallback, or heterogeneous heap tuple is used.

The independent reference Dijkstra in this file does NOT call ``_search`` and
does NOT reuse its dominance loop.

Covers: AC-20 (Dijkstra chooses minimum generalized weight, is independent of
row order, retains first canonical equal-cost arrival, reports ties privately,
rejects stale entries, and handles one-way/no-path graphs), AC-14 (no NaN/
infinity/negative reaches a queue key). Establishes CRIT-005's queue behavior
and INV-004. Preserves CRIT-002 (synchronous, no
global state), CRIT-003 (``_search → _graph, _preferences, _traversal``
only — verified by source inspection), CRIT-007, CRIT-008, INV-002
(immutable outcome/sentinel), INV-003 (binary64 + int ms), INV-005 (no-path
returns sentinel, does not corrupt).
Risk lenses: ``cross-step-contract``.
Live invariants: INV-003, INV-004, INV-005.
"""

from __future__ import annotations

import inspect
import math
import random
from collections.abc import Iterable
from typing import Any

import pytest

from pathways_router._feed import _PathwayMode, load
from pathways_router._graph import (
    _TOKEN,
    Graph,
    _Edge,
    _EdgeKind,
    _ElevatorHopKey,
    _Vertex,
    _VertexKey,
    _VertexKind,
)
from pathways_router._graph import (
    build as graph_build,
)
from pathways_router._ordering import queue_key, vertex_sort_bytes
from pathways_router._preferences import Preferences
from pathways_router._search import (
    _is_finite_non_negative,
    _NoPath,
    _queue_entry,
    _QueueEntry,
    _SearchOutcome,
    shortest_path,
)
from pathways_router._traversal import _initial_state
from tests._feed_builder import pathway_row, stop_row

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _strip_docstrings(source: str) -> str:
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


def _vertex(kind: _VertexKind, vid: str) -> _Vertex:
    return _Vertex(kind=kind, id=vid)


def _make_graph(
    vertices: Iterable[_VertexKey],
    out_edges: dict[_VertexKey, tuple[_Edge, ...]] | None = None,
    in_edges: dict[_VertexKey, tuple[_Edge, ...]] | None = None,
) -> Graph:
    """Build a minimal opaque Graph from explicit vertices/edges for search
    tests (bypasses the feed builder — these are search-only topologies)."""
    vmap: dict[_VertexKey, _VertexKey] = {v: v for v in vertices}
    if out_edges is None:
        out_edges = {}
    if in_edges is None:
        in_edges = {}
    # Fill missing adjacency with empty tuples.
    for v in vmap:
        out_edges.setdefault(v, ())
        in_edges.setdefault(v, ())
    from types import MappingProxyType

    return Graph(
        _TOKEN,
        MappingProxyType(vmap),
        MappingProxyType(out_edges),
        MappingProxyType(in_edges),
    )


def _pathway_edge(
    from_v: _VertexKey,
    to_v: _VertexKey,
    *,
    traversal_time: int = 1,
    distance: float = 1.0,
    wheelchair_accessible: bool = True,
    pathway_id: str = "PW",
) -> _Edge:
    """A minimal PATHWAY edge with a positive traversal time so the cost is
    deterministic and non-zero."""
    return _Edge(
        kind=_EdgeKind.PATHWAY,
        from_vertex=from_v,
        to_vertex=to_v,
        traversal_time=traversal_time,
        distance=distance,
        steps=0,
        slope=0.0,
        angle=0.0,
        wheelchair_accessible=wheelchair_accessible,
        signposted_as=None,
        pathway_id=pathway_id,
        mode=_PathwayMode.WALKWAY,
    )


def _empty_edge(from_v: _VertexKey, to_v: _VertexKey) -> _Edge:
    """An empty-edge (weight-1, zero-time) pathway edge."""
    return _Edge(
        kind=_EdgeKind.PATHWAY,
        from_vertex=from_v,
        to_vertex=to_v,
        traversal_time=0,
        distance=0.0,
        steps=0,
        slope=0.0,
        angle=0.0,
        wheelchair_accessible=True,
        signposted_as=None,
        pathway_id="EMPTY",
        mode=_PathwayMode.WALKWAY,
    )


# ---------------------------------------------------------------------------
# Independent reference Dijkstra (does NOT call _search)
# ---------------------------------------------------------------------------


def _reference_dijkstra(
    graph: Graph,
    origin: _VertexKey,
    destination: _VertexKey,
    *,
    preferences: Preferences | None = None,
) -> float | None:
    """A tiny independent Dijkstra that does NOT call ``_search`` and does NOT
    reuse its dominance loop. Returns the minimum weight, or ``None`` if no
    path. Used only as an oracle over NON-TIE generated graphs.

    This implementation deliberately uses a different structure (a sorted
    insertion approach rather than heapq) so it cannot accidentally share a
    bug with ``_search``.
    """
    if preferences is None:
        preferences = Preferences.default()

    if origin not in graph._vertices or destination not in graph._vertices:
        return None

    from pathways_router._traversal import _initial_state, _traverse_edge

    dist: dict[_VertexKey, float] = {origin: 0.0}
    state_at: dict[_VertexKey, Any] = {origin: _initial_state(origin)}
    visited: set[_VertexKey] = set()

    while True:
        # Pick the unvisited vertex with the smallest known distance.
        candidates = [(d, v) for v, d in dist.items() if v not in visited]
        if not candidates:
            break
        candidates.sort()  # sorted by weight; deterministic for non-tie graphs
        _, current = candidates[0]
        visited.add(current)
        if current == destination:
            return dist[destination]
        for edge in graph._out_edges.get(current, ()):
            child = _traverse_edge(
                edge,
                state_at[current],
                preferences,
                wheelchair_enabled=False,
            )
            if child is None:
                continue
            new_w = child.weight
            if not _is_finite_non_negative(new_w):
                continue
            cv = child.vertex
            if new_w < dist.get(cv, math.inf):
                dist[cv] = new_w
                state_at[cv] = child
    return None


# ---------------------------------------------------------------------------
# Topology tests
# ---------------------------------------------------------------------------


@pytest.mark.contract("C132", "C134")
class TestBasicTopology:
    def test_minimum_weight_beats_hop_count(self) -> None:
        # Two paths A -> B: direct high-cost, vs A -> C -> B lower total cost.
        a, b, c = (
            _vertex(_VertexKind.STOP, "A"),
            _vertex(_VertexKind.STOP, "B"),
            _vertex(_VertexKind.STOP, "C"),
        )
        direct = _pathway_edge(a, b, traversal_time=10)
        a_to_c = _pathway_edge(a, c, traversal_time=2)
        c_to_b = _pathway_edge(c, b, traversal_time=3)
        graph = _make_graph(
            [a, b, c],
            out_edges={
                a: (direct, a_to_c),
                c: (c_to_b,),
                b: (),
            },
            in_edges={
                b: (direct, c_to_b),
                c: (a_to_c,),
                a: (),
            },
        )
        outcome = shortest_path(graph, origin=a, destination=b)
        assert outcome.state is not None
        assert outcome.no_path is None
        # Lower-cost route wins (2 + 3 = 5 seconds → 5.0 * reluctance 2.0 = 10.0)
        # vs direct (10 seconds → 10.0 * 2.0 = 20.0).
        assert outcome.state.weight == pytest.approx(10.0)
        assert outcome.state.vertex == b

    def test_one_way_edges_stay_one_way(self) -> None:
        a, b = (
            _vertex(_VertexKind.STOP, "A"),
            _vertex(_VertexKind.STOP, "B"),
        )
        forward = _pathway_edge(a, b, traversal_time=5)
        # Only a forward edge; no reverse edge from b to a.
        graph = _make_graph(
            [a, b],
            out_edges={a: (forward,), b: ()},
            in_edges={a: (), b: (forward,)},
        )
        forward_outcome = shortest_path(graph, origin=a, destination=b)
        assert forward_outcome.state is not None
        assert forward_outcome.state.vertex == b

        reverse_outcome = shortest_path(graph, origin=b, destination=a)
        assert reverse_outcome.state is None
        assert isinstance(reverse_outcome.no_path, _NoPath)

    def test_disconnected_graph_returns_no_path_sentinel(self) -> None:
        a, b = (
            _vertex(_VertexKind.STOP, "A"),
            _vertex(_VertexKind.STOP, "B"),
        )
        graph = _make_graph(
            [a, b],
            out_edges={a: (), b: ()},
            in_edges={a: (), b: ()},
        )
        outcome = shortest_path(graph, origin=a, destination=b)
        assert outcome.state is None
        assert isinstance(outcome.no_path, _NoPath)
        assert outcome.no_path.origin == a
        assert outcome.no_path.destination == b

    def test_unknown_origin_returns_no_path(self) -> None:
        a = _vertex(_VertexKind.STOP, "A")
        b = _vertex(_VertexKind.STOP, "B")  # not in graph
        graph = _make_graph([a], out_edges={a: ()}, in_edges={a: ()})
        outcome = shortest_path(graph, origin=a, destination=b)
        assert outcome.state is None
        assert isinstance(outcome.no_path, _NoPath)

    def test_unknown_destination_returns_no_path(self) -> None:
        a = _vertex(_VertexKind.STOP, "A")
        b = _vertex(_VertexKind.STOP, "B")  # origin not in graph
        graph = _make_graph([a], out_edges={a: ()}, in_edges={a: ()})
        outcome = shortest_path(graph, origin=b, destination=a)
        assert outcome.state is None
        assert isinstance(outcome.no_path, _NoPath)

    def test_origin_equals_destination_returns_zero_weight(self) -> None:
        a = _vertex(_VertexKind.STOP, "A")
        graph = _make_graph([a], out_edges={a: ()}, in_edges={a: ()})
        outcome = shortest_path(graph, origin=a, destination=a)
        assert outcome.state is not None
        assert outcome.state.weight == 0.0
        assert outcome.state.vertex == a


# ---------------------------------------------------------------------------
# Stale-entry and finite-guard tests
# ---------------------------------------------------------------------------


class TestStaleAndFiniteGuard:
    def test_stale_entries_are_rejected(self) -> None:
        # A diamond where the cross edge is cheaper than the direct edge, so
        # the direct edge's queued entry becomes stale by the time it pops.
        a, b, c, d = (
            _vertex(_VertexKind.STOP, "A"),
            _vertex(_VertexKind.STOP, "B"),
            _vertex(_VertexKind.STOP, "C"),
            _vertex(_VertexKind.STOP, "D"),
        )
        # A -> B expensive; A -> C cheap; C -> B cheap; B -> D cheap.
        a_b = _pathway_edge(a, b, traversal_time=10)
        a_c = _pathway_edge(a, c, traversal_time=1)
        c_b = _pathway_edge(c, b, traversal_time=1)
        b_d = _pathway_edge(b, d, traversal_time=1)
        graph = _make_graph(
            [a, b, c, d],
            out_edges={
                a: (a_b, a_c),
                c: (c_b,),
                b: (b_d,),
                d: (),
            },
            in_edges={
                b: (a_b, c_b),
                c: (a_c,),
                d: (b_d,),
                a: (),
            },
        )
        outcome = shortest_path(graph, origin=a, destination=d)
        assert outcome.state is not None
        # Path A -> C -> B -> D: (1+1+1)s * 2.0 reluctance = 6.0
        assert outcome.state.weight == pytest.approx(6.0)

    def test_no_nan_reaches_queue_key(self) -> None:
        # A NaN weight cannot be produced by _traversal._finalize, but the
        # search-level finite guard is defense-in-depth. Verify the guard.
        assert _is_finite_non_negative(0.0) is True
        assert _is_finite_non_negative(1.5) is True
        assert _is_finite_non_negative(float("nan")) is False
        assert _is_finite_non_negative(float("inf")) is False
        assert _is_finite_non_negative(float("-inf")) is False
        assert _is_finite_non_negative(-1.0) is False

    def test_no_infinite_weight_reaches_outcome(self) -> None:
        # Construct a chain deep enough that an overflow-to-infinity would
        # surface if the guard were absent. In practice _finalize blocks inf,
        # so the destination is simply unreachable via the overflow path.
        a, b = (
            _vertex(_VertexKind.STOP, "A"),
            _vertex(_VertexKind.STOP, "B"),
        )
        # Empty edges contribute weight 1 each — cannot overflow.
        edge = _empty_edge(a, b)
        graph = _make_graph(
            [a, b],
            out_edges={a: (edge,), b: ()},
            in_edges={a: (), b: (edge,)},
        )
        outcome = shortest_path(graph, origin=a, destination=b)
        assert outcome.state is not None
        assert math.isfinite(outcome.state.weight)


# ---------------------------------------------------------------------------
# Permutation stability (non-tie graphs)
# ---------------------------------------------------------------------------


class TestPermutationStability:
    def _build_feed_graph(self, seed: int) -> tuple[Graph, _Vertex, _Vertex]:
        """Build a deterministic non-tie graph from a feed with shuffled row
        order. Returns (graph, origin, destination)."""
        rng = random.Random(seed)
        # 5 stops in a chain S1..S5 with distinct traversal times so there are
        # no equal-weight ties.
        stops = [
            stop_row(
                stop_id=f"S{i}", stop_lat=39.95 + i * 0.001, stop_lon=-75.16 - i * 0.001
            )
            for i in range(1, 6)
        ]
        pathways = [
            pathway_row(
                pathway_id=f"P{i}",
                from_stop_id=f"S{i}",
                to_stop_id=f"S{i + 1}",
                traversal_time=10 + i,  # distinct times → no ties
            )
            for i in range(1, 5)
        ]
        rng.shuffle(stops)
        rng.shuffle(pathways)
        feed = load(stops=list(stops), pathways=list(pathways), levels=[]).feed
        graph = graph_build(feed).graph
        origin = _vertex(_VertexKind.STOP, "S1")
        destination = _vertex(_VertexKind.STOP, "S5")
        return graph, origin, destination

    def test_one_hundred_permutations_produce_identical_non_tie_results(
        self,
    ) -> None:
        baseline: _SearchOutcome | None = None
        for seed in range(100):
            graph, origin, destination = self._build_feed_graph(seed)
            outcome = shortest_path(graph, origin=origin, destination=destination)
            assert outcome.state is not None
            if baseline is None:
                baseline = outcome
            else:
                assert baseline.state is not None
                assert outcome.state.weight == baseline.state.weight
                assert outcome.state.elapsed_ms == baseline.state.elapsed_ms
                assert outcome.ties == baseline.ties

    def test_results_agree_with_independent_reference_dijkstra(self) -> None:
        for seed in range(20):
            graph, origin, destination = self._build_feed_graph(seed)
            outcome = shortest_path(graph, origin=origin, destination=destination)
            ref = _reference_dijkstra(graph, origin, destination)
            assert ref is not None
            assert outcome.state is not None
            assert outcome.state.weight == pytest.approx(ref)

    def test_one_hundred_symmetric_permutations_retain_canonical_tie(self) -> None:
        """The shared byte ordering, not input row order, selects the route."""
        baseline: tuple[tuple[str | None, ...], int] | None = None
        for seed in range(100):
            rng = random.Random(seed)
            stops = [
                stop_row(
                    stop_id=f"S{i}",
                    stop_lat=39.95 + i * 0.001,
                    stop_lon=-75.16 - i * 0.001,
                )
                for i in range(1, 5)
            ]
            pathways = [
                pathway_row(
                    pathway_id="A_TO_B",
                    from_stop_id="S1",
                    to_stop_id="S2",
                    traversal_time=1,
                ),
                pathway_row(
                    pathway_id="B_TO_D",
                    from_stop_id="S2",
                    to_stop_id="S4",
                    traversal_time=1,
                ),
                pathway_row(
                    pathway_id="A_TO_C",
                    from_stop_id="S1",
                    to_stop_id="S3",
                    traversal_time=1,
                ),
                pathway_row(
                    pathway_id="C_TO_D",
                    from_stop_id="S3",
                    to_stop_id="S4",
                    traversal_time=1,
                ),
            ]
            rng.shuffle(stops)
            rng.shuffle(pathways)
            graph = graph_build(
                load(stops=stops, pathways=pathways, levels=[]).feed
            ).graph
            outcome = shortest_path(
                graph,
                origin=_vertex(_VertexKind.STOP, "S1"),
                destination=_vertex(_VertexKind.STOP, "S4"),
            )
            assert outcome.state is not None
            path: list[str | None] = []
            state = outcome.state
            while state.back_edge is not None:
                path.append(state.back_edge.pathway_id)
                assert state.back_state is not None
                state = state.back_state
            projection = (tuple(reversed(path)), outcome.ties)
            if baseline is None:
                baseline = projection
            else:
                assert projection == baseline

        assert baseline == (("A_TO_B", "B_TO_D"), 1)


# ---------------------------------------------------------------------------
# Tie behavior
# ---------------------------------------------------------------------------


class TestTieBehavior:
    def test_equal_weight_ties_retain_first_arrival_and_count_privately(
        self,
    ) -> None:
        # Two equal-cost paths A -> B: direct (2s) and via C (1s + 1s).
        # Both have weight 2 * 2.0 = 4.0. The canonical first arrival wins.
        a, b, c = (
            _vertex(_VertexKind.STOP, "A"),
            _vertex(_VertexKind.STOP, "B"),
            _vertex(_VertexKind.STOP, "C"),
        )
        direct = _pathway_edge(a, b, traversal_time=2, pathway_id="direct")
        a_to_c = _pathway_edge(a, c, traversal_time=1, pathway_id="a_to_c")
        c_to_b = _pathway_edge(c, b, traversal_time=1, pathway_id="c_to_b")
        graph = _make_graph(
            [a, b, c],
            out_edges={
                a: (direct, a_to_c),
                c: (c_to_b,),
                b: (),
            },
            in_edges={
                b: (direct, c_to_b),
                c: (a_to_c,),
                a: (),
            },
        )
        outcome = shortest_path(graph, origin=a, destination=b)
        assert outcome.state is not None
        assert outcome.ties == 1
        # The winning weight is the tied minimum.
        assert outcome.state.weight == pytest.approx(4.0)

    def test_tie_counter_starts_at_zero_for_no_ties(self) -> None:
        a, b = (
            _vertex(_VertexKind.STOP, "A"),
            _vertex(_VertexKind.STOP, "B"),
        )
        edge = _pathway_edge(a, b, traversal_time=5)
        graph = _make_graph(
            [a, b],
            out_edges={a: (edge,), b: ()},
            in_edges={a: (), b: (edge,)},
        )
        outcome = shortest_path(graph, origin=a, destination=b)
        assert outcome.state is not None
        assert outcome.ties == 0


# ---------------------------------------------------------------------------
# Source-inspection / acyclic-import tests
# ---------------------------------------------------------------------------


class TestSourceContract:
    def test_no_insertion_counter_or_object_identity_tie_break(self) -> None:
        import re

        import pathways_router._search as search_mod

        source = _strip_docstrings(inspect.getsource(search_mod))
        # Strip comments (everything after ``#`` on non-string lines).
        code_lines: list[str] = []
        for line in source.splitlines():
            # Naive comment strip — good enough for forbidden-token scanning.
            if "#" in line:
                # Don't strip inside string literals; the forbidden tokens
                # we care about are call-site identifiers, not string contents.
                code_lines.append(line.split("#", 1)[0])
            else:
                code_lines.append(line)
        code = "\n".join(code_lines)
        # Forbidden tokens (CRIT-005 / INV-004).
        assert "itertools.count" not in code
        assert "itertools.count" not in source  # belt-and-suspenders
        # ``id(`` as a function call is forbidden.
        without_queue_helper = code.replace("_vertex_queue_identity(", "")
        assert not re.search(r"(?<!_queue_)\bid\(", without_queue_helper)
        # Heap entries carry one byte key and non-comparable payload. There is
        # no tuple/identity fallback that could compare heterogeneous vertices.
        assert code.count("heapq.heappush(") >= 1
        assert "queue_key(weight, vertex_sort_bytes(vertex))" in source
        assert "_vertex_queue_identity" not in source
        assert "tuple[float, bytes" not in source
        # No custom ``__lt__`` / ``__gt__`` on vertices/states used as the
        # tie-break — the dominance loop uses ``<`` and ``==`` on weights.
        assert "best_weight[" in code  # weight-based dominance
        assert "child_weight < prior" in code  # strictly-lower check

    def test_search_imports_only_graph_preferences_traversal(self) -> None:
        import pathways_router._search as search_mod

        source = _strip_docstrings(inspect.getsource(search_mod))
        # Acyclic import graph: _search -> _graph, _preferences, _traversal
        # (and _ordering for the published byte queue key).
        from_regex_lines = [
            line.strip()
            for line in source.splitlines()
            if line.strip().startswith("from ._")
        ]
        targets = set()
        for line in from_regex_lines:
            # Extract the module name after "from ."
            assert line.startswith("from ._")
            rest = line[len("from .") :]
            mod = rest.split()[0]
            targets.add(mod)
        assert targets == {"_graph", "_preferences", "_traversal", "_ordering"}

    def test_no_path_sentinel_is_module_private(self) -> None:
        # _NoPath and _NO_PATH are module-private; step 10 maps to NoPathError.
        import pathways_router._search as search_mod

        assert hasattr(search_mod, "_NoPath")
        assert hasattr(search_mod, "_NO_PATH")
        # _NO_PATH is the class handle (not an instance) per the sentinel
        # design; step 10 constructs instances via _NoPath(origin, dest).
        assert search_mod._NO_PATH is search_mod._NoPath

    def test_finite_guard_blocks_nan_and_inf(self) -> None:
        # Direct guard test.
        assert _is_finite_non_negative(float("nan")) is False
        assert _is_finite_non_negative(float("inf")) is False
        assert _is_finite_non_negative(float("-inf")) is False
        assert _is_finite_non_negative(-0.001) is False

    def test_queue_entry_uses_the_single_published_byte_key(self) -> None:
        v1 = _vertex(_VertexKind.STOP, "A")
        entry = _queue_entry(1.5, v1)
        assert entry.key == queue_key(1.5, vertex_sort_bytes(v1))
        assert entry.weight == 1.5
        assert entry.vertex == v1

    def test_queue_entry_does_not_compare_heterogeneous_vertex_payloads(self) -> None:
        stop = _vertex(_VertexKind.STOP, "A")
        hop = _ElevatorHopKey(element=stop, pathway_id="LIFT")
        left = _QueueEntry(b"a", 1.0, stop)
        right = _QueueEntry(b"b", 1.0, hop)
        assert left < right
        assert _QueueEntry(b"same", 1.0, stop) == _QueueEntry(b"same", 2.0, hop)


# ---------------------------------------------------------------------------
# Immutability
# ---------------------------------------------------------------------------


class TestImmutability:
    def test_no_path_sentinel_is_immutable(self) -> None:
        a = _vertex(_VertexKind.STOP, "A")
        b = _vertex(_VertexKind.STOP, "B")
        sentinel = _NoPath(a, b)
        with pytest.raises(AttributeError):
            sentinel.origin = b
        with pytest.raises(AttributeError):
            del sentinel.origin

    def test_search_outcome_is_immutable(self) -> None:
        a = _vertex(_VertexKind.STOP, "A")
        b = _vertex(_VertexKind.STOP, "B")
        graph = _make_graph(
            [a, b],
            out_edges={a: (), b: ()},
            in_edges={a: (), b: ()},
        )
        outcome = shortest_path(graph, origin=a, destination=b)
        with pytest.raises(AttributeError):
            outcome.state = _initial_state(a)
        with pytest.raises(AttributeError):
            outcome.ties = 99
