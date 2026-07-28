"""Concrete public composition for loading, building, and routing."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

from ._csv import load_files as _load_files
from ._diagnostics import Diagnostic
from ._errors import NoPathError, SameOriginAndDestinationError, UnknownElementError
from ._feed import Feed, LoadResult, Row
from ._feed import load as _load
from ._graph import BuildResult, Graph, _Vertex, _VertexKey
from ._graph import build as _build
from ._itinerary import Itinerary, _itinerary_from_state
from ._preferences import Preferences
from ._search import shortest_path

__all__ = ["RouteResult", "build", "load", "load_files", "plan", "route"]


@dataclass(frozen=True, slots=True)
class RouteResult:
    itinerary: Itinerary
    diagnostics: tuple[Diagnostic, ...]


def load(
    *,
    stops: Iterable[Row],
    pathways: Iterable[Row],
    levels: Iterable[Row] = (),
) -> LoadResult:
    return _load(stops=stops, pathways=pathways, levels=levels)


def load_files(directory: str | Path) -> LoadResult:
    return _load_files(directory)


def build(feed: Feed) -> BuildResult:
    return _build(feed)


def _vertex_by_id(graph: Graph, element_id: str) -> _VertexKey | None:
    for vertex in graph._vertices:
        if isinstance(vertex, _Vertex) and vertex.id == element_id:
            return vertex
    return None


def plan(
    graph: Graph,
    *,
    origin_id: str,
    destination_id: str,
    wheelchair: bool = False,
    preferences: Preferences | None = None,
) -> Itinerary:
    origin = _vertex_by_id(graph, origin_id)
    if origin is None:
        raise UnknownElementError(origin_id, "origin")
    destination = _vertex_by_id(graph, destination_id)
    if destination is None:
        raise UnknownElementError(destination_id, "destination")
    if origin_id == destination_id:
        raise SameOriginAndDestinationError(origin_id)
    outcome = shortest_path(
        graph,
        origin=origin,
        destination=destination,
        wheelchair=wheelchair,
        preferences=preferences,
    )
    if outcome.state is None:
        raise NoPathError(origin_id, destination_id)
    return _itinerary_from_state(outcome.state)


def route(
    *,
    stops: Iterable[Row],
    pathways: Iterable[Row],
    levels: Iterable[Row] = (),
    origin_id: str,
    destination_id: str,
    wheelchair: bool = False,
    preferences: Preferences | None = None,
) -> RouteResult:
    loaded = load(stops=stops, pathways=pathways, levels=levels)
    built = build(loaded.feed)
    diagnostics = loaded.diagnostics + built.diagnostics
    try:
        itinerary = plan(
            built.graph,
            origin_id=origin_id,
            destination_id=destination_id,
            wheelchair=wheelchair,
            preferences=preferences,
        )
    except (NoPathError, SameOriginAndDestinationError, UnknownElementError) as exc:
        raise type(exc)(*exc.args, diagnostics=diagnostics) from None
    return RouteResult(itinerary=itinerary, diagnostics=diagnostics)
