"""GTFS Pathways Router (Python).

A standalone, zero-runtime-dependency Python port of the GTFS pathways router
originally implemented in Elixir. Python 3.11+.

This module re-exports the concrete foundational names implemented to date.
Step 10 owns the first complete ``__all__`` after every public name has a
concrete implementation; no placeholder exports are introduced for the
graph, preference, itinerary, or facade names.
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

__all__ = [
    "Diagnostic",
    "DiagnosticCode",
    "DiagnosticSeverity",
    "Feed",
    "FeedFileError",
    "LoadResult",
    "NoPathError",
    "PathwaysRouterError",
    "Row",
    "RoutingError",
    "SameOriginAndDestinationError",
    "UnknownElementError",
]
