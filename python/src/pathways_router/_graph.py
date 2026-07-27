"""Private vertex/edge records and opaque ``Graph`` / ``BuildResult`` shells.

The graph primitives defined here are consumed by step 7's builder and step 9's
Dijkstra search. Every vertex and edge sort key is delegated to ``_ordering``
(currently fail-closed pending the common byte grammar).

Architecture §4 "Graph, search, and itinerary" — every pathway edge stores an
``angle`` from ``direction_angle`` over its OWN endpoints, computed INDEPENDENTLY
for the forward and reverse directions, so a reverse edge is not the forward
angle negated; every elevator-board edge stores the fixed angle ``math.pi``;
every elevator-hop edge stores a three-valued ``accessibility``
(``possible`` / ``no_information`` / ``not_possible``). Per C43 a GTFS-sourced
hop is always ``possible``, which makes C82's wheelchair gate dead through the
public API; the ``accessibility`` field exists anyway because C82 is a
parity-scoped row that must be covered, and the gate is implemented in full in
step 8.

C39 / C40: two elevator pathways touching the same element produce distinct
hop vertices. The per-(element, pathway) identity is encoded by
:class:`_ElevatorHopKey`.

Acyclic import graph (CRIT-003):
    _graph -> _diagnostics, _feed, _geometry, _ordering
"""

from __future__ import annotations

import math  # noqa: F401 - reserved for step 7 (fixed elevator-board angle)
from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from typing import Any, TypeAlias

from ._diagnostics import Diagnostic
from ._feed import Feed as _Feed  # noqa: F401 - reserved for step 7 build(feed)
from ._feed import _Accessibility, _PathwayMode
from ._geometry import direction_angle as _direction_angle  # noqa: F401 - step 7
from ._geometry import distance as _distance  # noqa: F401 - step 7
from ._ordering import edge_sort_bytes as _edge_sort_bytes  # noqa: F401 - step 7
from ._ordering import vertex_sort_bytes as _vertex_sort_bytes  # noqa: F401 - step 7

__all__ = ["BuildResult", "Graph"]


# ---------------------------------------------------------------------------
# Vertex primitives
# ---------------------------------------------------------------------------


class _VertexKind(StrEnum):
    """The four station-element vertex kinds (D1)."""

    STOP = "stop"
    ENTRANCE = "entrance"
    PATHWAY_NODE = "pathway_node"
    BOARDING_AREA = "boarding_area"


@dataclass(frozen=True, slots=True)
class _Vertex:
    """A station-element vertex.

    The Elixir ``{:kind, id}`` tuple maps to a two-field frozen record. Step 7
    constructs one per addressable stop / entrance / pathway_node /
    boarding_area in the feed.
    """

    kind: _VertexKind
    id: str


@dataclass(frozen=True, slots=True)
class _ElevatorHopKey:
    """Per-(element, pathway) elevator-hop vertex identity.

    Two elevator pathways touching the same element produce distinct hop
    vertices (C39 / C40). The pair ``(element, pathway_id)`` is the identity:
    it is hashable and structural-equality-compared so the common byte grammar
    — not Python ``id()`` — can decide ordering once published.
    """

    element: _Vertex
    pathway_id: str


#: Discriminated vertex-key union. Outgoing/incoming adjacency maps are keyed
#: by this union; elevator-hop edges have ``_ElevatorHopKey`` endpoints.
_VertexKey: TypeAlias = _Vertex | _ElevatorHopKey


# ---------------------------------------------------------------------------
# Edge primitives
# ---------------------------------------------------------------------------


class _EdgeKind(StrEnum):
    """The four internal edge kinds.

    Boarding-area links are stored as ``PATHWAY`` edges with a synthetic
    ``pathway_id`` of the form ``"boarding_area:<id>"`` (matching the Elixir
    reference), so they do not need a fifth kind.
    """

    PATHWAY = "pathway"
    ELEVATOR_BOARD = "elevator_board"
    ELEVATOR_HOP = "elevator_hop"
    ELEVATOR_ALIGHT = "elevator_alight"


@dataclass(frozen=True, slots=True)
class _Edge:
    """Internal pathway / elevator edge with its full semantic field set.

    A single discriminated record keeps adjacency storage homogeneous. Each
    kind uses the subset of fields its cost and narrative model reads:

    - ``PATHWAY``: traversal_time, distance, steps (negated for reverse),
      slope (negated for reverse), angle (computed INDEPENDENTLY per
      direction from ``direction_angle``), wheelchair_accessible,
      signposted_as (``reversed_signposted_as`` on the reverse edge),
      pathway_id, mode.
    - ``ELEVATOR_BOARD``: ``angle = math.pi`` (fixed).
    - ``ELEVATOR_HOP``: travel_time, levels, accessibility
      (always ``POSSIBLE`` for GTFS-sourced hops per C43; the field exists for
      C82's wheelchair gate, implemented in step 8).
    - ``ELEVATOR_ALIGHT``: no kind-specific fields.
    """

    kind: _EdgeKind
    from_vertex: _VertexKey
    to_vertex: _VertexKey
    # PATHWAY fields ---------------------------------------------------------
    traversal_time: int = 0
    distance: float = 0.0
    steps: int = 0
    slope: float = 0.0
    angle: float = 0.0
    wheelchair_accessible: bool = False
    signposted_as: str | None = None
    pathway_id: str | None = None
    mode: _PathwayMode | None = None
    # ELEVATOR_HOP fields ----------------------------------------------------
    travel_time: int = 0
    levels: int = 0
    accessibility: _Accessibility | None = None


# ---------------------------------------------------------------------------
# Opaque Graph shell (AC-3, INV-002)
# ---------------------------------------------------------------------------


#: Module-private construction token. ``Graph.__init__`` rejects callers that
#: do not hold this exact object, so direct public construction raises
#: TypeError. Mirrors the ``_feed._TOKEN`` pattern (step 2).
_TOKEN: Any = object()


class Graph:
    """Opaque, immutable station graph.

    The constructor requires a private module token; direct public construction
    raises :class:`TypeError`. Obtain instances from
    :func:`pathways_router.build` (implemented in step 7). The internal
    vertices and adjacency mappings exposed via single-underscore attributes
    are private contracts used by search (step 9), itinerary mapping
    (step 10), and tests; no public attribute is part of the consumer contract
    beyond ``isinstance``.

    The entire reachable object graph uses tuples, frozen records, and
    read-only mappings built from private copies (INV-002).
    """

    __slots__ = ("_vertices", "_out_edges", "_in_edges")

    _vertices: Mapping[_VertexKey, _VertexKey]
    _out_edges: Mapping[_VertexKey, tuple[_Edge, ...]]
    _in_edges: Mapping[_VertexKey, tuple[_Edge, ...]]

    def __init__(
        self,
        token: Any,
        vertices: Mapping[_VertexKey, _VertexKey],
        out_edges: Mapping[_VertexKey, tuple[_Edge, ...]],
        in_edges: Mapping[_VertexKey, tuple[_Edge, ...]],
    ) -> None:
        if token is not _TOKEN:
            raise TypeError(
                "Graph cannot be constructed directly; use pathways_router.build()."
            )
        object.__setattr__(self, "_vertices", vertices)
        object.__setattr__(self, "_out_edges", out_edges)
        object.__setattr__(self, "_in_edges", in_edges)

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError(f"Graph is immutable; cannot set attribute {name!r}")

    def __delattr__(self, name: str) -> None:
        raise AttributeError(f"Graph is immutable; cannot delete attribute {name!r}")


# ---------------------------------------------------------------------------
# BuildResult (AC-3, INV-002)
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class BuildResult:
    """Result of :func:`pathways_router.build` (step 10 facade).

    Architecture §4 "Public API": a frozen slotted dataclass with a
    ``graph: Graph`` field and an immutable ``diagnostics`` tuple.
    """

    graph: Graph
    diagnostics: tuple[Diagnostic, ...]
