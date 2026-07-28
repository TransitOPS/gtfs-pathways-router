"""Strict consumer fixture used by the installed-wheel tox gate."""

from __future__ import annotations

from pathways_router import (
    BuildResult,
    LoadResult,
    RouteResult,
    build,
    load,
    plan,
    route,
)


def consume() -> tuple[LoadResult, BuildResult, RouteResult, int]:
    stops: list[dict[str, object]] = [
        {"stop_id": "A", "stop_lat": 0.0, "stop_lon": 0.0},
        {"stop_id": "B", "stop_lat": 0.0, "stop_lon": 0.001},
    ]
    pathways: list[dict[str, object]] = [
        {
            "pathway_id": "A-B",
            "pathway_mode": 1,
            "from_stop_id": "A",
            "to_stop_id": "B",
            "is_bidirectional": 1,
        }
    ]
    loaded = load(stops=stops, pathways=pathways)
    built = build(loaded.feed)
    itinerary = plan(built.graph, origin_id="A", destination_id="B")
    routed = route(
        stops=stops,
        pathways=pathways,
        origin_id="A",
        destination_id="B",
    )
    return loaded, built, routed, itinerary.duration_seconds
