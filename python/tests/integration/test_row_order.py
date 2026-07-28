# ruff: noqa: E501
from __future__ import annotations

import random

from tests._feed_builder import pathway_row, stop_row

from pathways_router import route


def test_row_order_does_not_change_public_itinerary() -> None:
    stops = [stop_row(stop_id="A"), stop_row(stop_id="B"), stop_row(stop_id="C")]
    pathways = [
        pathway_row(pathway_id="AB", from_stop_id="A", to_stop_id="B"),
        pathway_row(pathway_id="BC", from_stop_id="B", to_stop_id="C"),
    ]
    expected = route(
        stops=stops, pathways=pathways, origin_id="A", destination_id="C"
    ).itinerary
    for seed in range(100):
        shuffled_stops = list(stops)
        shuffled_pathways = list(pathways)
        random.Random(seed).shuffle(shuffled_stops)
        random.Random(seed).shuffle(shuffled_pathways)
        actual = route(
            stops=shuffled_stops,
            pathways=shuffled_pathways,
            origin_id="A",
            destination_id="C",
        ).itinerary
        assert actual == expected
