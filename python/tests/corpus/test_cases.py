"""Read-only execution of synthetic version-1 library corpus queries."""

from __future__ import annotations

import csv
from pathlib import Path
from typing import Any

import pytest
from tests.conftest import SharedPaths, load_query

from pathways_router import (
    ElevatorAccessibilityPreferences,
    ElevatorPreferences,
    NoPathError,
    Preferences,
    SameOriginAndDestinationError,
    UnknownElementError,
    WalkPreferences,
    WheelchairPreferences,
    route,
)


def _rows(path: Path) -> list[dict[str, str]]:
    with path.open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def _preferences(overrides: dict[str, Any]) -> Preferences:
    allowed = {"walk", "wheelchair", "elevator"}
    unknown = set(overrides).difference(allowed)
    if unknown:
        raise ValueError(f"unknown preference override(s): {sorted(unknown)}")
    wheelchair_values = overrides.get("wheelchair", {})
    if not isinstance(wheelchair_values, dict):
        raise ValueError("wheelchair preferences must be an object")
    wheelchair_values = dict(wheelchair_values)
    elevator_accessibility = wheelchair_values.pop("elevator", None)
    if elevator_accessibility is not None and not isinstance(
        elevator_accessibility, dict
    ):
        raise ValueError("wheelchair elevator preferences must be an object")
    if elevator_accessibility is not None:
        wheelchair_values["elevator"] = ElevatorAccessibilityPreferences.create(
            **elevator_accessibility
        )
    walk_values = overrides.get("walk", {})
    elevator_values = overrides.get("elevator", {})
    if not isinstance(walk_values, dict) or not isinstance(elevator_values, dict):
        raise ValueError("preference groups must be objects")
    preferences: Preferences = Preferences.create(
        walk=WalkPreferences.create(**walk_values),
        wheelchair=WheelchairPreferences.create(**wheelchair_values),
        elevator=ElevatorPreferences.create(**elevator_values),
    )
    return preferences


_ERRORS = {
    "no_path": NoPathError,
    "same_origin_and_destination": SameOriginAndDestinationError,
    "unknown_element": UnknownElementError,
}


def _assert_expected(result: Any, expected: dict[str, Any]) -> None:
    itinerary = expected.get("itinerary")
    if not isinstance(itinerary, dict) or expected.get("error") is not None:
        raise ValueError("library query must have a complete itinerary and null error")
    assert result.itinerary.duration_seconds == itinerary["duration_seconds"]
    assert result.itinerary.generalized_cost == itinerary["generalized_cost"]
    tolerance = expected.get("distance_tolerance_meters")
    if not isinstance(tolerance, (int, float)) or isinstance(tolerance, bool):
        raise ValueError("distance_tolerance_meters must be numeric")
    assert result.itinerary.distance_meters == pytest.approx(
        itinerary["distance_meters"], abs=tolerance, rel=0.0
    )
    expected_steps = itinerary.get("steps")
    if not isinstance(expected_steps, list):
        raise ValueError("expected itinerary steps must be a list")
    actual_steps = [
        {
            "relative_direction": step.relative_direction.value,
            "street_name": step.street_name,
            "distance_meters": step.distance_meters,
        }
        for step in result.itinerary.steps
    ]
    assert len(actual_steps) == len(expected_steps)
    for actual, expected_step in zip(actual_steps, expected_steps, strict=True):
        assert actual["relative_direction"] == expected_step["relative_direction"]
        assert actual["street_name"] == expected_step["street_name"]
        assert actual["distance_meters"] == pytest.approx(
            expected_step["distance_meters"], abs=tolerance, rel=0.0
        )


@pytest.mark.skip(reason="standalone collection sentinel")
def test_standalone_parity_is_unavailable() -> None:
    """The collection hook turns this sole standalone parity placeholder into a skip."""
    pytest.fail("standalone corpus collection must skip this sentinel")


def test_synthetic_library_query_uses_public_facade(
    corpus_query_path: Path, repository_paths: SharedPaths
) -> None:
    query = load_query(corpus_query_path)
    assert query["execution"] == "library"
    case_directory = corpus_query_path.parent.parent
    feed = case_directory / "feed"
    result = route(
        stops=_rows(feed / "stops.txt"),
        pathways=_rows(feed / "pathways.txt"),
        levels=_rows(feed / "levels.txt"),
        origin_id=query["request"]["from"],
        destination_id=query["request"]["to"],
        wheelchair=query["request"]["wheelchair"],
        preferences=_preferences(dict(query["request"]["preferences"])),
    )
    _assert_expected(result, query["expected"])


@pytest.mark.parametrize("error", sorted(_ERRORS))
def test_python_error_mapping_never_maps_reference_no_route(error: str) -> None:
    assert error in _ERRORS
    assert "no_route" not in _ERRORS
