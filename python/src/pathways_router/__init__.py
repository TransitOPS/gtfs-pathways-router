"""GTFS Pathways Router (Python).

A standalone, zero-runtime-dependency Python port of the GTFS pathways router
originally implemented in Elixir. Python 3.11+.

This module re-exports the concrete foundational names implemented to date.
Step 10 owns the first complete ``__all__`` after every public name has a
concrete implementation; no placeholder exports are introduced for the
graph, itinerary, or facade names.
"""

from __future__ import annotations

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
from ._preferences import (
    ElevatorAccessibilityPreferences,
    ElevatorPreferences,
    Preferences,
    WalkPreferences,
    WheelchairPreferences,
)

__all__ = [
    "BuildResult",
    "Diagnostic",
    "DiagnosticCode",
    "DiagnosticSeverity",
    "ElevatorAccessibilityPreferences",
    "ElevatorPreferences",
    "Feed",
    "FeedFileError",
    "Graph",
    "LoadResult",
    "NoPathError",
    "PathwaysRouterError",
    "Preferences",
    "Row",
    "RoutingError",
    "SameOriginAndDestinationError",
    "UnknownElementError",
    "WalkPreferences",
    "WheelchairPreferences",
]
