"""GTFS Pathways Router (Python).

A standalone, zero-runtime-dependency Python port of the GTFS pathways router
originally implemented in Elixir. Python 3.11+.

This module currently re-exports only the concrete foundational diagnostic,
error, and compatibility values defined in step 1. Step 10 owns the first
complete ``__all__`` after every public name has a concrete implementation;
no placeholder exports are introduced.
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

__all__ = [
    "Diagnostic",
    "DiagnosticCode",
    "DiagnosticSeverity",
    "FeedFileError",
    "NoPathError",
    "PathwaysRouterError",
    "RoutingError",
    "SameOriginAndDestinationError",
    "UnknownElementError",
]
