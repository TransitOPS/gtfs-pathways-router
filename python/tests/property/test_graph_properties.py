"""Bounded graph/projection invariants over the concrete builder."""

from __future__ import annotations

from hypothesis import given, settings
from hypothesis import strategies as st

from pathways_router import build, load
from pathways_router._graph import Graph, _EdgeKind, _Vertex
from tests._feed_builder import pathway_row, stop_row
from tests._projections import graph_projection


def _graph_for_order(order: tuple[int, int, int]) -> Graph:
    stops = [
        stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
        stop_row(stop_id="B", stop_lat=39.951, stop_lon=-75.161),
    ]
    pathways = [
        pathway_row(
            pathway_id="AB",
            from_stop_id="A",
            to_stop_id="B",
            is_bidirectional=1,
            traversal_time=3,
            length=5.5,
            stair_count=4,
            max_slope=0.25,
            signposted_as="To B",
            reversed_signposted_as="To A",
        )
    ]
    sources = [stops[0], stops[1], pathways[0]]
    ordered = [sources[index] for index in order]
    return build(
        load(
            stops=[source for source in ordered if "stop_id" in source],
            pathways=[source for source in ordered if "pathway_id" in source],
        ).feed
    ).graph


@settings(max_examples=20, deadline=None)
@given(st.permutations((0, 1, 2)))
def test_graph_projection_is_canonical_under_row_permutation(
    order: tuple[int, int, int],
) -> None:
    graph = _graph_for_order(order)
    baseline = _graph_for_order((0, 1, 2))
    assert graph_projection(graph) == graph_projection(baseline)


def test_reverse_edges_change_only_contracted_fields_in_projection() -> None:
    graph = _graph_for_order((0, 1, 2))
    edges = [
        edge
        for outgoing in graph._out_edges.values()
        for edge in outgoing
        if edge.kind is _EdgeKind.PATHWAY
        and isinstance(edge.from_vertex, _Vertex)
        and isinstance(edge.to_vertex, _Vertex)
    ]
    forward = next(
        edge
        for edge in edges
        if isinstance(edge.from_vertex, _Vertex) and edge.from_vertex.id == "A"
    )
    reverse = next(
        edge
        for edge in edges
        if isinstance(edge.from_vertex, _Vertex) and edge.from_vertex.id == "B"
    )
    assert isinstance(forward.from_vertex, _Vertex)
    assert isinstance(reverse.from_vertex, _Vertex)
    assert forward.traversal_time == reverse.traversal_time
    assert forward.distance.hex() == reverse.distance.hex()
    assert forward.steps == -reverse.steps
    assert forward.slope.hex() == (-reverse.slope).hex()
    assert forward.angle.hex() != ""
    assert reverse.angle.hex() != ""
    assert forward.signposted_as == "To B"
    assert reverse.signposted_as == "To A"
    projection = graph_projection(graph)
    assert all(isinstance(field, bytes) for field in (row[0] for row in projection[0]))
    assert all(isinstance(row[0], bytes) for row in projection[1])
