"""Public-facade concurrency coverage for immutable graph reuse."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor

from tests._feed_builder import pathway_row, stop_row

from pathways_router import build, load, plan


def test_concurrent_public_plans_share_one_immutable_graph_deterministically() -> None:
    loaded = load(
        stops=[
            stop_row(stop_id="A", stop_lat=0.0, stop_lon=0.0),
            stop_row(stop_id="B", stop_lat=0.0, stop_lon=0.001),
        ],
        pathways=[pathway_row(pathway_id="A-B", from_stop_id="A", to_stop_id="B")],
    )
    graph = build(loaded.feed).graph

    def route_once(_: int) -> tuple[int, object]:
        return id(graph), plan(graph, origin_id="A", destination_id="B")

    with ThreadPoolExecutor(max_workers=4) as executor:
        results = list(executor.map(route_once, range(32)))

    graph_ids, itineraries = zip(*results, strict=True)
    assert set(graph_ids) == {id(graph)}
    assert all(itinerary == itineraries[0] for itinerary in itineraries)
