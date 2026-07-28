# ruff: noqa: E501
from __future__ import annotations

from tests._feed_builder import pathway_row, stop_row

from pathways_router import route
from pathways_router._diagnostics import DiagnosticCode


def test_routes_unaffected_content_when_simultaneous_rows_are_faulty() -> None:
    result = route(
        stops=[
            stop_row(stop_id="A"),
            stop_row(stop_id="B"),
            stop_row(stop_id="station", location_type=1),
            stop_row(stop_id="orphan", location_type=4, parent_station="missing"),
        ],
        pathways=[
            pathway_row(pathway_id="bad", from_stop_id="A", to_stop_id="missing"),
            pathway_row(
                pathway_id="invalid",
                from_stop_id="station",
                to_stop_id="also-missing",
            ),
            pathway_row(pathway_id="good", from_stop_id="A", to_stop_id="B"),
        ],
        origin_id="A",
        destination_id="B",
    )
    assert result.itinerary.steps
    assert {diagnostic.code for diagnostic in result.diagnostics} == {
        DiagnosticCode.INVALID_ENDPOINT_LOCATION_TYPE,
        DiagnosticCode.MISSING_ENDPOINT,
        DiagnosticCode.ORPHAN_BOARDING_AREA,
    }
