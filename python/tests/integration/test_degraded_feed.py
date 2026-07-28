# ruff: noqa: E501
from __future__ import annotations

from tests._feed_builder import pathway_row, stop_row

from pathways_router import route
from pathways_router._diagnostics import DiagnosticCode


def test_routes_unaffected_content_when_other_pathway_is_faulty() -> None:
    result = route(
        stops=[stop_row(stop_id="A"), stop_row(stop_id="B")],
        pathways=[
            pathway_row(pathway_id="bad", from_stop_id="A", to_stop_id="missing"),
            pathway_row(pathway_id="good", from_stop_id="A", to_stop_id="B"),
        ],
        origin_id="A",
        destination_id="B",
    )
    assert result.itinerary.steps
    assert result.diagnostics[0].code is DiagnosticCode.MISSING_ENDPOINT
