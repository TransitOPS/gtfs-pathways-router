# ruff: noqa: E501
from __future__ import annotations

from tests._feed_builder import pathway_row, stop_row

from pathways_router import (
    ElevatorPreferences,
    Preferences,
    WalkPreferences,
    build,
    load,
    plan,
    route,
)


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


def test_wheelchair_preferences_reroute_through_accessible_pathways() -> None:
    stops = [
        stop_row(stop_id="A", stop_lat=0.0, stop_lon=0.0),
        stop_row(stop_id="B", stop_lat=0.0, stop_lon=0.002),
        stop_row(stop_id="C", stop_lat=0.0, stop_lon=0.001),
    ]
    pathways = [
        pathway_row(
            pathway_id="stairs",
            pathway_mode=2,
            from_stop_id="A",
            to_stop_id="B",
            traversal_time=5,
        ),
        pathway_row(
            pathway_id="accessible-first",
            from_stop_id="A",
            to_stop_id="C",
            traversal_time=3,
        ),
        pathway_row(
            pathway_id="accessible-second",
            from_stop_id="C",
            to_stop_id="B",
            traversal_time=3,
        ),
    ]
    graph = build(load(stops=stops, pathways=pathways).feed).graph
    reusable = plan(graph, origin_id="A", destination_id="B", wheelchair=True)
    one_shot = route(
        stops=stops,
        pathways=pathways,
        origin_id="A",
        destination_id="B",
        wheelchair=True,
    ).itinerary
    assert reusable == one_shot
    assert reusable.duration_seconds == 6


def test_elevator_preferences_reach_reusable_and_one_shot_routing() -> None:
    stops = [
        stop_row(stop_id="A", stop_lat=0.0, stop_lon=0.0),
        stop_row(stop_id="B", stop_lat=0.0, stop_lon=0.001),
    ]
    pathways = [
        pathway_row(
            pathway_id="lift",
            pathway_mode=5,
            from_stop_id="A",
            to_stop_id="B",
        )
    ]
    preferences = Preferences.create(
        elevator=ElevatorPreferences.create(
            board_cost_seconds=1,
            board_slack_seconds=10,
            hop_time_seconds=2,
            reluctance=1.0,
        )
    )
    graph = build(load(stops=stops, pathways=pathways).feed).graph
    reusable = plan(graph, origin_id="A", destination_id="B", preferences=preferences)
    one_shot = route(
        stops=stops,
        pathways=pathways,
        origin_id="A",
        destination_id="B",
        preferences=preferences,
    ).itinerary
    assert reusable == one_shot
    assert reusable.duration_seconds == 12
