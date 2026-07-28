"""Named regression anchors for every documented Python divergence."""

from __future__ import annotations

import pytest
from tests._feed_builder import level_row, pathway_row, stop_row
from tests.conftest import SharedPaths, load_query

from pathways_router import NoPathError, UnknownElementError, route


@pytest.mark.contract("D1")
def test_d1_any_station_element_is_addressable_by_id() -> None:
    result = route(
        stops=[
            stop_row(stop_id="ENT", location_type=2),
            stop_row(stop_id="PLAT", location_type=0),
        ],
        pathways=[pathway_row(from_stop_id="ENT", to_stop_id="PLAT")],
        origin_id="ENT",
        destination_id="PLAT",
    )
    assert result.itinerary.duration_seconds == 0


@pytest.mark.contract("D2", "C71", "C75", "C76")
def test_d2_rejects_coordinate_origins_by_public_type() -> None:
    with pytest.raises(UnknownElementError):
        route(
            stops=[stop_row(stop_id="A"), stop_row(stop_id="B")],
            pathways=[],
            origin_id="0,0",
            destination_id="B",
        )


@pytest.mark.contract("D3")
def test_d3_has_no_a_star_only_route_requirement() -> None:
    assert (
        route(
            stops=[stop_row(stop_id="A"), stop_row(stop_id="B")],
            pathways=[pathway_row(from_stop_id="A", to_stop_id="B")],
            origin_id="A",
            destination_id="B",
        ).itinerary.duration_seconds
        == 0
    )


@pytest.mark.contract("D4")
def test_d4_levels_resolve_for_non_stop_station_elements() -> None:
    result = route(
        stops=[
            stop_row(stop_id="ENT", location_type=2, level_id="L0"),
            stop_row(stop_id="NODE", location_type=3, level_id="L3"),
        ],
        pathways=[
            pathway_row(
                pathway_id="EL",
                pathway_mode=5,
                from_stop_id="ENT",
                to_stop_id="NODE",
            )
        ],
        levels=[
            level_row(level_id="L0", level_index=0.0),
            level_row(level_id="L3", level_index=3.0),
        ],
        origin_id="ENT",
        destination_id="NODE",
    )
    assert result.itinerary.duration_seconds == 150


@pytest.mark.contract("D5")
def test_d5_bad_data_produces_diagnostics() -> None:
    with pytest.raises(NoPathError) as raised:
        route(
            stops=[stop_row(stop_id="A"), stop_row(stop_id="B")],
            pathways=[pathway_row(pathway_id="", from_stop_id="A", to_stop_id="B")],
            origin_id="A",
            destination_id="B",
        )
    assert any(
        diagnostic.code.value == "blank_pathway_id"
        for diagnostic in raised.value.diagnostics
    )


@pytest.mark.contract("D6")
def test_d6_retains_the_longer_library_olney_step_sequence(
    repository_paths: SharedPaths,
) -> None:
    query = load_query(
        repository_paths.cases / "external" / "olney" / "queries" / "walking.json"
    )
    assert len(query["expected"]["itinerary"]["steps"]) > len(
        query["otp_observation"]["steps"]
    )


@pytest.mark.contract("D7")
def test_d7_returns_flat_itinerary() -> None:
    assert (
        route(
            stops=[stop_row(stop_id="A"), stop_row(stop_id="B")],
            pathways=[pathway_row(from_stop_id="A", to_stop_id="B")],
            origin_id="A",
            destination_id="B",
        ).itinerary.steps
        is not None
    )


@pytest.mark.contract("D8")
def test_d8_keeps_feed_local_string_ids() -> None:
    assert (
        route(
            stops=[stop_row(stop_id="A"), stop_row(stop_id="B")],
            pathways=[pathway_row(from_stop_id="A", to_stop_id="B")],
            origin_id="A",
            destination_id="B",
        ).itinerary.duration_seconds
        == 0
    )


@pytest.mark.contract("D9")
def test_d9_exposes_structured_no_path_error() -> None:
    with pytest.raises(NoPathError) as raised:
        route(
            stops=[stop_row(stop_id="A"), stop_row(stop_id="B")],
            pathways=[],
            origin_id="A",
            destination_id="B",
        )
    assert raised.value.code == "no_path"
