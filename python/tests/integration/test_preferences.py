# ruff: noqa: E501
from __future__ import annotations

from tests._feed_builder import pathway_row, stop_row

from pathways_router import Preferences, WalkPreferences, route


def test_walk_preferences_reach_one_shot_route() -> None:
    rows = [
        stop_row(stop_id="A", stop_lat=0.0, stop_lon=0.0),
        stop_row(stop_id="B", stop_lat=0.0, stop_lon=0.001),
    ]
    fast = route(
        stops=rows,
        pathways=[pathway_row(from_stop_id="A", to_stop_id="B")],
        origin_id="A",
        destination_id="B",
        preferences=Preferences.create(walk=WalkPreferences.create(speed=2.0)),
    )
    slow = route(
        stops=rows,
        pathways=[pathway_row(from_stop_id="A", to_stop_id="B")],
        origin_id="A",
        destination_id="B",
    )
    assert fast.itinerary.duration_seconds < slow.itinerary.duration_seconds
