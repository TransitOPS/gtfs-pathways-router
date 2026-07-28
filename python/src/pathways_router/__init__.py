"""GTFS Pathways Router (Python).

A standalone, zero-runtime-dependency Python port of the GTFS pathways router
originally implemented in Elixir. Python 3.11+.

This module is the supported import entrypoint and exposes only the documented
concrete API.
"""

from __future__ import annotations

from ._api import RouteResult, build, load, load_files, plan, route
from ._diagnostics import Diagnostic, DiagnosticCode, DiagnosticSeverity
from ._errors import (
    FeedFileError,
    NoPathError,
    PathwaysRouterError,
    RoutingError,
    SameOriginAndDestinationError,
    UnknownElementError,
)
from ._feed import Feed, LoadResult, Row
from ._graph import BuildResult, Graph
from ._itinerary import Itinerary, RelativeDirection, Step
from ._preferences import (
    ElevatorAccessibilityPreferences,
    ElevatorPreferences,
    Preferences,
    WalkPreferences,
    WheelchairPreferences,
)

__all__ = [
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
