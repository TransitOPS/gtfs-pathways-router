# ruff: noqa: E501
from __future__ import annotations

import pytest
from tests._feed_builder import pathway_row, stop_row

from pathways_router import (
    NoPathError,
    RoutingError,
    SameOriginAndDestinationError,
    UnknownElementError,
    build,
    load,
    plan,
    route,
)


def _rows() -> tuple[list[dict[str, object]], list[dict[str, object]]]:
    return (
        [
            stop_row(stop_id="A", stop_lat=0.0, stop_lon=0.0),
            stop_row(stop_id="B", stop_lat=0.0, stop_lon=0.001),
        ],
        [pathway_row(pathway_id="P", from_stop_id="A", to_stop_id="B")],
    )


def test_composes_real_load_build_search_and_itinerary() -> None:
    stops, pathways = _rows()
    reusable = plan(
        build(load(stops=stops, pathways=pathways).feed).graph,
        origin_id="A",
        destination_id="B",
    )
    one_shot = route(stops=stops, pathways=pathways, origin_id="A", destination_id="B")
    assert one_shot.itinerary == reusable
    assert one_shot.itinerary.steps[0].street_name == "pathway"


@pytest.mark.parametrize(
    ("origin_id", "destination_id", "error_type"),
    [
        ("A", "B", NoPathError),
        ("missing", "B", UnknownElementError),
        ("A", "A", SameOriginAndDestinationError),
    ],
)
def test_attaches_load_diagnostics_to_route_error(
    origin_id: str, destination_id: str, error_type: type[RoutingError]
) -> None:
    stops, _ = _rows()
    with pytest.raises(error_type) as exc_info:
        route(stops=stops, pathways=[], origin_id=origin_id, destination_id=destination_id)
    assert exc_info.value.diagnostics == ()
