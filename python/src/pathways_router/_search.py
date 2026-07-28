"""Deterministic minimum-weight Dijkstra search (step 9).

Implements Dijkstra over the immutable station graph using ``heapq``, immutable
state chains, strictly-lower dominance, stale-entry rejection, a finite/non-
negative queue guard, and a private no-path sentinel.

Architecture §4 "Graph, search, and itinerary":
    Dijkstra queue entries use the single common byte key
    ``queue_key(weight, vertex_sort_bytes(vertex))``. The entry's vertex is a
    non-comparable payload, so Python object identity and insertion counters
    never decide a route. A strictly lower weight replaces the incumbent; an
    exactly equal second arrival increments a private tie counter and loses to
    the first canonical arrival.

Acyclic import graph (CRIT-003):
    _search -> _graph, _preferences, _traversal
"""

from __future__ import annotations

import heapq
import math
from dataclasses import dataclass, field
from typing import Any

from ._graph import Graph, _VertexKey
from ._ordering import queue_key, vertex_sort_bytes
from ._preferences import Preferences
from ._traversal import _initial_state, _State, _traverse_edge

__all__ = ["_NO_PATH", "_SearchOutcome", "shortest_path"]

# ---------------------------------------------------------------------------
# Private no-path sentinel
# ---------------------------------------------------------------------------


class _NoPath:
    """Module-private sentinel signalling that no path exists.

    Step 10's public ``plan`` / ``route`` facade maps this to
    :class:`pathways_router.NoPathError`. The sentinel is intentionally not a
    ``State`` and not ``None`` so callers cannot confuse an unreachable
    destination with a bug.
    """

    __slots__ = ("origin", "destination")

    origin: _VertexKey
    destination: _VertexKey

    def __init__(self, origin: _VertexKey, destination: _VertexKey) -> None:
        object.__setattr__(self, "origin", origin)
        object.__setattr__(self, "destination", destination)

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError("_NoPath is immutable")

    def __delattr__(self, name: str) -> None:
        raise AttributeError("_NoPath is immutable")

    def __repr__(self) -> str:
        return f"_NO_PATH(origin={self.origin!r}, destination={self.destination!r})"


#: Public sentinel class handle. Step 10 maps instances to ``NoPathError``.
_NO_PATH: type[_NoPath] = _NoPath


# ---------------------------------------------------------------------------
# Private tie metric
# ---------------------------------------------------------------------------


class _TieCounter:
    """Private accumulator for equal-weight tie events.

    Counts discarded equal-weight arrivals for diagnostics/observability. The
    count is PRIVATE — no public API exposes it. ``_SearchOutcome`` carries it
    for step 10's optional internal logging only.
    """

    __slots__ = ("count",)

    count: int

    def __init__(self) -> None:
        object.__setattr__(self, "count", 0)

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError("_TieCounter is immutable; use _bump")

    def _bump(self) -> None:
        object.__setattr__(self, "count", self.count + 1)


# ---------------------------------------------------------------------------
# Search outcome
# ---------------------------------------------------------------------------


class _SearchOutcome:
    """Module-private outcome of a Dijkstra run.

    Carries either the winning ``state`` (an immutable state chain whose head
    is the destination) or the ``no_path`` sentinel, plus the private tie
    count for diagnostics.
    """

    __slots__ = ("state", "no_path", "ties")

    state: _State | None
    no_path: _NoPath | None
    ties: int

    def __init__(
        self,
        *,
        state: _State | None,
        no_path: _NoPath | None,
        ties: int,
    ) -> None:
        object.__setattr__(self, "state", state)
        object.__setattr__(self, "no_path", no_path)
        object.__setattr__(self, "ties", ties)

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError("_SearchOutcome is immutable")


# ---------------------------------------------------------------------------
# Queue entry
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True, order=True)
class _QueueEntry:
    """A heap entry ordered solely by the published byte queue key.

    ``vertex`` is intentionally excluded from comparison. ``queue_key`` is
    injective for the finite accumulated weight and canonical vertex bytes, so
    neither a heterogeneous tuple nor a runtime object comparison can decide
    heap order.
    """

    key: bytes
    weight: float = field(compare=False)
    vertex: _VertexKey = field(compare=False)


def _queue_entry(weight: float, vertex: _VertexKey) -> _QueueEntry:
    """Build one homogeneous heap entry from the common ordering contract."""
    return _QueueEntry(queue_key(weight, vertex_sort_bytes(vertex)), weight, vertex)


def _is_finite_non_negative(value: float) -> bool:
    """Finite/non-negative guard (defense in depth).

    ``_traversal._finalize`` already blocks negative/NaN/infinite increments
    before a state is produced; this redundant guard ensures no defective
    weight can ever reach a ``heapq`` key even if a future traversal change
    relaxes the finalization contract.
    """
    if math.isnan(value) or math.isinf(value):
        return False
    return value >= 0.0


# ---------------------------------------------------------------------------
# Dijkstra
# ---------------------------------------------------------------------------


def shortest_path(
    graph: Graph,
    *,
    origin: _VertexKey,
    destination: _VertexKey,
    wheelchair: bool = False,
    preferences: Preferences | None = None,
) -> _SearchOutcome:
    """Run deterministic minimum-weight Dijkstra from ``origin`` to
    ``destination``.

    Returns a :class:`_SearchOutcome` whose ``state`` is the immutable winning
    state chain (head at ``destination``) or whose ``no_path`` is the private
    sentinel.

    The private ``ties`` counter records discarded equal-weight arrivals.

    """
    if preferences is None:
        preferences = Preferences.default()

    # Origin must be present in the graph.
    if origin not in graph._vertices:
        return _SearchOutcome(
            state=None,
            no_path=_NoPath(origin, destination),
            ties=0,
        )
    if destination not in graph._vertices:
        return _SearchOutcome(
            state=None,
            no_path=_NoPath(origin, destination),
            ties=0,
        )

    tie_counter = _TieCounter()

    # Best-known weight per reached vertex.
    best_weight: dict[_VertexKey, float] = {origin: 0.0}
    # Best-known state per reached vertex.
    best_state: dict[_VertexKey, _State] = {origin: _initial_state(origin)}
    # Visited set (vertices whose best state has been popped and finalized).
    visited: set[_VertexKey] = set()

    # Heap entries are ordered only by one published byte key. The payload is
    # non-comparable, which keeps Python's runtime values out of tie-breaking.
    heap: list[_QueueEntry] = [_queue_entry(0.0, origin)]

    while heap:
        entry = heapq.heappop(heap)
        vertex = entry.vertex
        weight = entry.weight

        # Stale-entry rejection: a popped entry whose weight no longer equals
        # the best-known weight was superseded after it was queued; ignore it.
        if weight != best_weight.get(vertex):
            continue

        # Finalization: this vertex's best state is now settled.
        if vertex in visited:
            continue
        visited.add(vertex)

        # Early termination when we pop the destination.
        if vertex == destination:
            return _SearchOutcome(
                state=best_state[destination],
                no_path=None,
                ties=tie_counter.count,
            )

        # Relax outgoing edges.
        out_edges = graph._out_edges.get(vertex, ())
        for edge in out_edges:
            parent_state = best_state[vertex]
            child_state = _traverse_edge(
                edge,
                parent_state,
                preferences,
                wheelchair_enabled=wheelchair,
            )
            if child_state is None:
                # Blocked traversal (defective increment or C82 hard block).
                continue

            child_vertex = child_state.vertex
            child_weight = child_state.weight
            increment = child_weight - parent_state.weight

            # Finite/non-negative queue guard (defense in depth).
            if not (
                _is_finite_non_negative(increment)
                and _is_finite_non_negative(child_weight)
            ):
                continue

            prior = best_weight.get(child_vertex, math.inf)
            if child_weight < prior:
                # Strictly lower: replace the incumbent.
                best_weight[child_vertex] = child_weight
                best_state[child_vertex] = child_state
                heapq.heappush(heap, _queue_entry(child_weight, child_vertex))
            elif child_weight == prior:
                # Exactly equal arrival. The spec mandates first-canonical
                # retention via common vertex bytes. The already-sorted
                # adjacency and byte-key heap make this first arrival
                # canonical without a Python fallback.
                tie_counter._bump()

    # Destination unreachable.
    return _SearchOutcome(
        state=None,
        no_path=_NoPath(origin, destination),
        ties=tie_counter.count,
    )
