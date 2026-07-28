# ruff: noqa: E501
from __future__ import annotations

import inspect

import pathways_router as router


def test_exposes_exact_documented_public_surface() -> None:
    assert router.__all__ == [
        "Row",
        "DiagnosticSeverity",
        "DiagnosticCode",
        "Diagnostic",
        "RelativeDirection",
        "Step",
        "Itinerary",
        "WalkPreferences",
        "WheelchairPreferences",
        "ElevatorAccessibilityPreferences",
        "ElevatorPreferences",
        "Preferences",
        "Feed",
        "Graph",
        "LoadResult",
        "BuildResult",
        "RouteResult",
        "PathwaysRouterError",
        "RoutingError",
        "NoPathError",
        "SameOriginAndDestinationError",
        "UnknownElementError",
        "FeedFileError",
        "load",
        "load_files",
        "build",
        "plan",
        "route",
    ]
    assert list(inspect.signature(router.plan).parameters) == [
        "graph",
        "origin_id",
        "destination_id",
        "wheelchair",
        "preferences",
    ]
