"""Private vertex/edge records, opaque ``Graph`` / ``BuildResult`` shells, and
the immutable station-graph builder (step 7).

The graph primitives and builder defined here are consumed by step 9's Dijkstra
search and step 10's public facade. Every vertex and edge sort key is delegated
to ``_ordering`` (currently fail-closed pending the common byte grammar).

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

D4: elevator level resolution uses the all-element lookup (any station element
with a ``level_id`` resolves through ``feed._levels``, not just regular stops
like the pinned OTP source). Equal or missing levels fall back to one.

D5: builder diagnostics are NOT re-emitted — the eight loader diagnostics
(``_feed.load``) cover every documented fault. The builder skips silently
when an endpoint vertex is unresolvable, preserving unaffected routable
content (CRIT-008 / INV-005).

STEP 7 CHECKPOINT (INV-004 currently UNMET): the canonical common-edge-byte
SORT is deferred because ``_ordering.edge_sort_bytes`` is fail-closed pending
the unpublished common grammar. Adjacency lists are frozen tuples in
deterministic construction order (the order edges were appended during the
feed iteration). NEVER uses a Python ``sorted(...)``, tuple-key, ``json.dumps``,
or insertion-counter fallback (CRIT-005). When the grammar is published, the
sort path is added here and only here.

Acyclic import graph (CRIT-003):
    _graph -> _diagnostics, _feed, _geometry, _ordering
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass
from enum import StrEnum
from types import MappingProxyType
from typing import Any, TypeAlias

from ._diagnostics import Diagnostic
from ._feed import Feed as _Feed
from ._feed import _Accessibility as _Accessibility  # noqa: F401 - step 8 wiring
from ._feed import (
    _LevelRecord,
    _PathwayMode,
    _PathwayRecord,
    _StopRecord,
)
from ._geometry import direction_angle as _direction_angle
from ._geometry import distance as _distance
from ._ordering import edge_sort_bytes as _edge_sort_bytes  # noqa: F401 - step 9 wiring
from ._ordering import (
    vertex_sort_bytes as _vertex_sort_bytes,  # noqa: F401 - step 9 wiring
)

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


# ---------------------------------------------------------------------------
# Builder (step 7)
# ---------------------------------------------------------------------------
#
# ``build`` constructs the complete immutable station graph topology over an
# immutable ``Feed``. Topology is real and complete; the canonical common-
# edge-byte adjacency SORT is deferred (INV-004 checkpoint) until
# ``_ordering.edge_sort_bytes`` is published. Adjacency lists are frozen
# tuples in deterministic construction order.
#
# Construction order (matches the pinned ``AddTransitEntitiesToGraph``):
#   1. Vertices for addressable station elements (location_type 0/2/3/4 with
#      resolved coordinates).
#   2. Ordinary pathway edges (walkway/stairs/moving_sidewalk/escalator/
#      fare_gate/exit_gate/unknown) with ONE shared distance per forward/
#      reverse pair and INDEPENDENT per-direction ``direction_angle``.
#   3. Boarding-area implicit bidirectional edges to the parent stop
#      (``createLowCostPathwayEdge`` in OTP).
#   4. Elevator decomposition into board / hop / alight edges with two hop
#      vertices per bidirectional pathway, fixed ``math.pi`` board angle,
#      and three-valued hop accessibility hardcoded to ``POSSIBLE`` (C43).
#
# All eight documented diagnostics are emitted by the loader (``_feed.load``);
# the builder does NOT double-count them. Faulty elements are skipped silently
# while unaffected routable content is preserved (CRIT-008 / INV-005).


#: Set of pathway modes that are NOT wheelchair accessible per OTP
#: ``Pathway.isPathwayModeWheelchairAccessible``.
_NON_WHEELCHAIR_PATHWAY_MODES: frozenset[_PathwayMode] = frozenset(
    {_PathwayMode.STAIRS, _PathwayMode.ESCALATOR}
)


def _location_type_to_vertex_kind(location_type: int) -> _VertexKind | None:
    """Map a GTFS ``location_type`` to its vertex kind, or ``None`` if the
    location type does not produce an addressable vertex (station centroid,
    generic, or unknown values)."""
    if location_type == 0:
        return _VertexKind.STOP
    if location_type == 2:
        return _VertexKind.ENTRANCE
    if location_type == 3:
        return _VertexKind.PATHWAY_NODE
    if location_type == 4:
        return _VertexKind.BOARDING_AREA
    return None


def _index_vertices(
    feed: _Feed,
) -> tuple[
    dict[str, _Vertex],
    dict[_VertexKey, _VertexKey],
    dict[_VertexKey, list[_Edge]],
    dict[_VertexKey, list[_Edge]],
]:
    """Build the bare-ID vertex index and the empty adjacency maps.

    Only station elements with resolved coordinates produce vertices
    (``MISSING_COORDINATE`` was emitted at load time for any element without
    resolvable coordinates).
    """
    vertices_by_id: dict[str, _Vertex] = {}
    vertices_map: dict[_VertexKey, _VertexKey] = {}
    out_adj: dict[_VertexKey, list[_Edge]] = {}
    in_adj: dict[_VertexKey, list[_Edge]] = {}
    for stop in feed._stops.values():
        if stop.lat is None or stop.lon is None:
            continue
        kind = _location_type_to_vertex_kind(stop.location_type)
        if kind is None:
            continue
        vertex = _Vertex(kind=kind, id=stop.stop_id)
        vertices_by_id[stop.stop_id] = vertex
        vertices_map[vertex] = vertex
        out_adj[vertex] = []
        in_adj[vertex] = []
    return vertices_by_id, vertices_map, out_adj, in_adj


def _resolve_level(stop: _StopRecord, feed: _Feed) -> _LevelRecord | None:
    """D4: levels resolve for ALL element kinds via ``feed._levels`` keyed by
    ``stop.level_id``. Returns ``None`` when no level is declared or the
    declared level is unresolvable (already diagnosed at load time)."""
    if stop.level_id is None:
        return None
    return feed._levels.get(stop.level_id)


def _compute_elevator_levels(
    from_stop: _StopRecord, to_stop: _StopRecord, feed: _Feed
) -> int:
    """OTP ``createElevatorEdgesAndAddThemToGraph`` level resolution: equal
    or missing levels fall back to one; otherwise the absolute index diff.

    The narrowing to ``int`` uses Python's ``int(abs(...))`` which matches
    Java's narrowing for the in-range non-negative values produced by realistic
    level indices. C80's ``hop_time_seconds * levels`` narrowing happens at
    traversal time (step 8), not here."""
    from_level = _resolve_level(from_stop, feed)
    to_level = _resolve_level(to_stop, feed)
    if from_level is None or to_level is None:
        return 1
    if from_level.index == to_level.index:
        return 1
    return int(abs(from_level.index - to_level.index))


def _compute_pathway_distance(
    pathway: _PathwayRecord, from_v: _Vertex, to_v: _Vertex, feed: _Feed
) -> float:
    """Strict positive-length selection: declared length when positive,
    geometry fallback via ``_geometry.distance`` otherwise. Called ONCE per
    forward/reverse pair (the same value is reused for both directions)."""
    if pathway.length > 0:
        return pathway.length
    from_stop = feed._stops[from_v.id]
    to_stop = feed._stops[to_v.id]
    # Both stops have resolved coordinates because vertices were created for
    # them; mypy cannot infer the narrowing through the mapping lookup.
    assert from_stop.lat is not None
    assert from_stop.lon is not None
    assert to_stop.lat is not None
    assert to_stop.lon is not None
    return _distance(from_stop.lat, from_stop.lon, to_stop.lat, to_stop.lon)


def _is_wheelchair_accessible(mode: _PathwayMode) -> bool:
    """OTP ``Pathway.isPathwayModeWheelchairAccessible``: True iff mode is
    NOT stairs and NOT escalator."""
    return mode not in _NON_WHEELCHAIR_PATHWAY_MODES


def _build_ordinary_pathway_edges(
    pathway: _PathwayRecord,
    from_v: _Vertex,
    to_v: _Vertex,
    feed: _Feed,
    out_adj: dict[_VertexKey, list[_Edge]],
    in_adj: dict[_VertexKey, list[_Edge]],
) -> None:
    """Build ordinary pathway forward edge and (if bidirectional) reverse
    edge. ONE shared distance; per-direction INDEPENDENT angle; reverse edge
    differs in EXACTLY four fields: endpoints, signposted_as vs
    reversed_signposted_as, signed steps, signed slope."""
    distance_value = _compute_pathway_distance(pathway, from_v, to_v, feed)

    from_stop = feed._stops[from_v.id]
    to_stop = feed._stops[to_v.id]
    assert from_stop.lat is not None and from_stop.lon is not None
    assert to_stop.lat is not None and to_stop.lon is not None
    # Per-direction angle: each computed from its OWN endpoint order, NOT
    # the negation of the other.
    fwd_angle = _direction_angle(
        from_stop.lat, from_stop.lon, to_stop.lat, to_stop.lon
    )
    rev_angle = _direction_angle(
        to_stop.lat, to_stop.lon, from_stop.lat, from_stop.lon
    )

    wheelchair = _is_wheelchair_accessible(pathway.mode)

    forward = _Edge(
        kind=_EdgeKind.PATHWAY,
        from_vertex=from_v,
        to_vertex=to_v,
        traversal_time=pathway.traversal_time,
        distance=distance_value,
        steps=pathway.stair_count,
        slope=pathway.max_slope,
        angle=fwd_angle,
        wheelchair_accessible=wheelchair,
        signposted_as=pathway.signposted_as,
        pathway_id=pathway.pathway_id,
        mode=pathway.mode,
    )
    out_adj[from_v].append(forward)
    in_adj[to_v].append(forward)

    if not pathway.is_bidirectional:
        return

    reverse = _Edge(
        kind=_EdgeKind.PATHWAY,
        from_vertex=to_v,
        to_vertex=from_v,
        traversal_time=pathway.traversal_time,
        distance=distance_value,
        steps=-1 * pathway.stair_count,
        slope=-1.0 * pathway.max_slope,
        angle=rev_angle,
        wheelchair_accessible=wheelchair,
        signposted_as=pathway.reversed_signposted_as,
        pathway_id=pathway.pathway_id,
        mode=pathway.mode,
    )
    out_adj[to_v].append(reverse)
    in_adj[from_v].append(reverse)


def _build_boarding_area_edges(
    feed: _Feed,
    vertices_by_id: dict[str, _Vertex],
    out_adj: dict[_VertexKey, list[_Edge]],
    in_adj: dict[_VertexKey, list[_Edge]],
) -> None:
    """Build the implicit bidirectional boarding-area ↔ parent-stop edges
    (OTP ``addBoardingAreasToGraph`` / ``createLowCostPathwayEdge``).

    Both edges share the same ``wheelchair_accessible`` flag, set to True iff
    the boarding area's wheelchair accessibility is exactly ``POSSIBLE``
    (strict equality, mirroring OTP)."""
    for stop in feed._stops.values():
        if stop.location_type != 4:
            continue
        parent_id = stop.parent_station
        if parent_id is None:
            continue
        ba_v = vertices_by_id.get(stop.stop_id)
        platform_v = vertices_by_id.get(parent_id)
        # Missing endpoint vertex means MISSING_COORDINATE or ORPHAN_BOARDING_AREA
        # was already emitted at load time; skip silently (INV-005).
        if ba_v is None or platform_v is None:
            continue
        parent_stop = feed._stops.get(parent_id)
        if parent_stop is None or parent_stop.location_type != 0:
            continue
        # Both stops have resolved coordinates (vertices were created).
        assert stop.lat is not None and stop.lon is not None
        assert parent_stop.lat is not None and parent_stop.lon is not None
        fwd_angle = _direction_angle(
            stop.lat, stop.lon, parent_stop.lat, parent_stop.lon
        )
        rev_angle = _direction_angle(
            parent_stop.lat, parent_stop.lon, stop.lat, stop.lon
        )
        wheelchair = stop.wheelchair_boarding is _Accessibility.POSSIBLE
        synthetic_id = f"boarding_area:{stop.stop_id}"

        to_platform = _Edge(
            kind=_EdgeKind.PATHWAY,
            from_vertex=ba_v,
            to_vertex=platform_v,
            angle=fwd_angle,
            wheelchair_accessible=wheelchair,
            pathway_id=synthetic_id,
        )
        to_boarding = _Edge(
            kind=_EdgeKind.PATHWAY,
            from_vertex=platform_v,
            to_vertex=ba_v,
            angle=rev_angle,
            wheelchair_accessible=wheelchair,
            pathway_id=synthetic_id,
        )
        out_adj[ba_v].append(to_platform)
        in_adj[platform_v].append(to_platform)
        out_adj[platform_v].append(to_boarding)
        in_adj[ba_v].append(to_boarding)


def _build_elevator_edges(
    pathway: _PathwayRecord,
    from_v: _Vertex,
    to_v: _Vertex,
    feed: _Feed,
    vertices_map: dict[_VertexKey, _VertexKey],
    out_adj: dict[_VertexKey, list[_Edge]],
    in_adj: dict[_VertexKey, list[_Edge]],
) -> None:
    """Decompose an elevator pathway into board / hop / alight edges using
    two per-(element, pathway) hop vertices (C39/C40). Elevator-board edges
    carry the fixed ``math.pi`` angle; elevator-hop edges carry three-valued
    ``accessibility`` hardcoded to ``POSSIBLE`` per C43; D4 level resolution
    applies to all element kinds."""
    from_stop = feed._stops[from_v.id]
    to_stop = feed._stops[to_v.id]
    levels = _compute_elevator_levels(from_stop, to_stop, feed)

    from_hop = _ElevatorHopKey(element=from_v, pathway_id=pathway.pathway_id)
    to_hop = _ElevatorHopKey(element=to_v, pathway_id=pathway.pathway_id)
    # Register the hop vertices in the vertex map and adjacency dicts.
    for hop in (from_hop, to_hop):
        if hop not in vertices_map:
            vertices_map[hop] = hop
            out_adj[hop] = []
            in_adj[hop] = []

    # Forward direction: from_v board→ from_hop hop→ to_hop alight→ to_v.
    _append_elevator_chain(
        pathway,
        board_from=from_v,
        board_to=from_hop,
        hop_from=from_hop,
        hop_to=to_hop,
        alight_from=to_hop,
        alight_to=to_v,
        levels=levels,
        out_adj=out_adj,
        in_adj=in_adj,
    )

    if not pathway.is_bidirectional:
        return

    # Reverse direction: to_v board→ to_hop hop→ from_hop alight→ from_v.
    _append_elevator_chain(
        pathway,
        board_from=to_v,
        board_to=to_hop,
        hop_from=to_hop,
        hop_to=from_hop,
        alight_from=from_hop,
        alight_to=from_v,
        levels=levels,
        out_adj=out_adj,
        in_adj=in_adj,
    )


def _append_elevator_chain(
    pathway: _PathwayRecord,
    *,
    board_from: _VertexKey,
    board_to: _ElevatorHopKey,
    hop_from: _ElevatorHopKey,
    hop_to: _ElevatorHopKey,
    alight_from: _ElevatorHopKey,
    alight_to: _Vertex,
    levels: int,
    out_adj: dict[_VertexKey, list[_Edge]],
    in_adj: dict[_VertexKey, list[_Edge]],
) -> None:
    """Append one directional elevator board / hop / alight edge chain."""
    board = _Edge(
        kind=_EdgeKind.ELEVATOR_BOARD,
        from_vertex=board_from,
        to_vertex=board_to,
        angle=math.pi,
        pathway_id=pathway.pathway_id,
    )
    hop = _Edge(
        kind=_EdgeKind.ELEVATOR_HOP,
        from_vertex=hop_from,
        to_vertex=hop_to,
        travel_time=pathway.traversal_time,
        levels=levels,
        accessibility=_Accessibility.POSSIBLE,
        pathway_id=pathway.pathway_id,
    )
    alight = _Edge(
        kind=_EdgeKind.ELEVATOR_ALIGHT,
        from_vertex=alight_from,
        to_vertex=alight_to,
        pathway_id=pathway.pathway_id,
    )
    for edge in (board, hop, alight):
        out_adj[edge.from_vertex].append(edge)
        in_adj[edge.to_vertex].append(edge)


def _freeze_adjacency(
    adjacency: dict[_VertexKey, list[_Edge]],
) -> dict[_VertexKey, tuple[_Edge, ...]]:
    """Freeze each adjacency list into an immutable tuple.

    STEP 7 CHECKPOINT (INV-004 currently UNMET): preserves deterministic
    construction order. The canonical common-edge-byte SORT is deferred until
    ``_ordering.edge_sort_bytes`` is published. NEVER substitutes a Python
    ``sorted(...)``, tuple-key, ``json.dumps``, or insertion-counter fallback
    (CRIT-005). When the grammar is published, this body switches to
    ``tuple(sorted(edges, key=_edge_sort_bytes))`` and the source-inspection
    test that forbids ``sorted(`` is updated in lockstep.
    """
    frozen: dict[_VertexKey, tuple[_Edge, ...]] = {}
    for vk, edges in adjacency.items():
        frozen[vk] = tuple(edges)
    return frozen


def build(feed: _Feed) -> BuildResult:
    """Build the complete immutable station graph from an immutable feed.

    Returns a :class:`BuildResult` whose ``graph`` is the opaque immutable
    station graph and whose ``diagnostics`` is a tuple of builder-emitted
    diagnostics (currently empty — all eight documented diagnostics are
    emitted by :func:`pathways_router._feed.load`; the builder does not
    double-count them).

    Topology is built in deterministic construction order. The canonical
    common-edge-byte adjacency SORT is deferred until the ordering grammar is
    published (INV-004 checkpoint). Adjacency lists are frozen tuples.
    """
    vertices_by_id, vertices_map, out_adj, in_adj = _index_vertices(feed)

    # Ordinary pathways (skip elevators — handled in the elevator pass below).
    # Iterate pathways in feed order to keep construction order deterministic.
    for pathway in feed._pathways.values():
        from_v = vertices_by_id.get(pathway.from_stop_id)
        to_v = vertices_by_id.get(pathway.to_stop_id)
        # Missing endpoint vertex means MISSING_COORDINATE, MISSING_ENDPOINT,
        # or INVALID_ENDPOINT_LOCATION_TYPE was already emitted at load time;
        # skip silently (INV-005).
        if from_v is None or to_v is None:
            continue
        if pathway.mode is _PathwayMode.ELEVATOR:
            _build_elevator_edges(
                pathway, from_v, to_v, feed, vertices_map, out_adj, in_adj
            )
        else:
            _build_ordinary_pathway_edges(pathway, from_v, to_v, feed, out_adj, in_adj)

    # Boarding-area implicit edges (separate pass; derived from
    # ``parent_station`` references, not pathway rows).
    _build_boarding_area_edges(feed, vertices_by_id, out_adj, in_adj)

    # Freeze adjacency lists as immutable tuples (construction order under
    # the INV-004 checkpoint; canonical sort deferred).
    out_frozen = _freeze_adjacency(out_adj)
    in_frozen = _freeze_adjacency(in_adj)

    graph = Graph(
        _TOKEN,
        MappingProxyType(vertices_map),
        MappingProxyType(out_frozen),
        MappingProxyType(in_frozen),
    )
    return BuildResult(graph=graph, diagnostics=())
