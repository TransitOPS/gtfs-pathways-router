"""Canonical private projections for property and row-order tests.

These values intentionally expose test-only implementation detail.  They are
tuples rather than a runtime serializer, and use the published ordering bytes
plus ``float.hex()`` so neither dataclass reprs nor JSON float formatting can
decide a test result.
"""

from __future__ import annotations

from typing import Any, TypeAlias

from pathways_router._graph import Graph, _Edge, _ElevatorHopKey, _Vertex
from pathways_router._itinerary import Itinerary
from pathways_router._ordering import edge_sort_bytes, vertex_sort_bytes

ItineraryProjection: TypeAlias = tuple[
    int, str, int, tuple[tuple[str, str, str, bool], ...]
]
GraphProjection: TypeAlias = tuple[
    tuple[tuple[Any, ...], ...], tuple[tuple[Any, ...], ...]
]


def itinerary_projection(itinerary: Itinerary) -> ItineraryProjection:
    """Return the exact private itinerary comparison tuple (AC-30)."""
    return (
        itinerary.duration_seconds,
        itinerary.distance_meters.hex(),
        itinerary.generalized_cost,
        tuple(
            (
                step.relative_direction.value,
                step.street_name,
                step.distance_meters.hex(),
                step.name_derived,
            )
            for step in itinerary.steps
        ),
    )


def _vertex_projection(vertex: _Vertex | _ElevatorHopKey) -> tuple[Any, ...]:
    if isinstance(vertex, _ElevatorHopKey):
        return (
            vertex_sort_bytes(vertex),
            "elevator_hop",
            vertex.element.kind.value,
            vertex.element.id,
            vertex.pathway_id,
        )
    return (vertex_sort_bytes(vertex), vertex.kind.value, vertex.id)


def _edge_projection(edge: _Edge) -> tuple[Any, ...]:
    """Project every semantic edge scalar, spelling floats with ``float.hex``."""
    return (
        edge_sort_bytes(edge),
        edge.kind.value,
        vertex_sort_bytes(edge.from_vertex),
        vertex_sort_bytes(edge.to_vertex),
        edge.traversal_time,
        edge.distance.hex(),
        edge.steps,
        edge.slope.hex(),
        edge.angle.hex(),
        edge.wheelchair_accessible,
        edge.signposted_as,
        edge.pathway_id,
        edge.mode.value if edge.mode is not None else None,
        edge.travel_time,
        edge.levels,
        edge.accessibility.value if edge.accessibility is not None else None,
    )


def graph_projection(graph: Graph) -> GraphProjection:
    """Return vertices and edges in the common ordering-v1 byte order."""
    vertices = tuple(
        _vertex_projection(vertex)
        for vertex in sorted(graph._vertices, key=vertex_sort_bytes)
    )
    edges = tuple(
        _edge_projection(edge)
        for edge in sorted(
            (edge for outgoing in graph._out_edges.values() for edge in outgoing),
            key=edge_sort_bytes,
        )
    )
    return vertices, edges
