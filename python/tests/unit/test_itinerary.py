# ruff: noqa: E501
"""Public itinerary mapping behavior (step 10)."""

from __future__ import annotations

import math

import pytest

from pathways_router._feed import _PathwayMode
from pathways_router._graph import _Edge, _EdgeKind, _Vertex, _VertexKind
from pathways_router._itinerary import RelativeDirection, Step, _itinerary_from_state
from pathways_router._traversal import _State


def _state(edges: list[_Edge], *, weight: float = 0.0, elapsed_ms: int = 0) -> _State:
    origin = _Vertex(_VertexKind.STOP, "A")
    current = _State(origin, 0, 0.0, None, None)
    for edge in edges:
        current = _State(edge.to_vertex, elapsed_ms, weight, edge, current)
    return current


def _pathway(
    source: _Vertex, target: _Vertex, *, angle: float, sign: str | None = None
) -> _Edge:
    return _Edge(
        _EdgeKind.PATHWAY,
        source,
        target,
        distance=3.0,
        angle=angle,
        wheelchair_accessible=True,
        signposted_as=sign,
        pathway_id="p",
        mode=_PathwayMode.WALKWAY,
    )


@pytest.mark.contract("C108")
def test_rounds_generalized_cost_in_centiseconds() -> None:
    a, b = _Vertex(_VertexKind.STOP, "A"), _Vertex(_VertexKind.STOP, "B")
    itinerary = _itinerary_from_state(_state([_pathway(a, b, angle=0.0)], weight=0.005))
    assert itinerary.generalized_cost == 0
    itinerary = _itinerary_from_state(_state([_pathway(a, b, angle=0.0)], weight=0.995))
    assert itinerary.generalized_cost == 1


@pytest.mark.contract("C85")
def test_emits_board_and_keeps_hop_silent() -> None:
    a, h, b = (
        _Vertex(_VertexKind.STOP, "A"),
        _Vertex(_VertexKind.STOP, "H"),
        _Vertex(_VertexKind.STOP, "B"),
    )
    board = _Edge(_EdgeKind.ELEVATOR_BOARD, a, h, angle=math.pi)
    hop = _Edge(_EdgeKind.ELEVATOR_HOP, h, b)
    itinerary = _itinerary_from_state(_state([board, hop]))
    assert len(itinerary.steps) == 1
    step: Step = itinerary.steps[0]
    assert step.street_name == "ElevatorBoardEdge"
    assert step.name_derived is True


@pytest.mark.contract("C142")
def test_uses_geometric_relative_turn_after_first_pathway() -> None:
    a, b, c = (
        _Vertex(_VertexKind.STOP, "A"),
        _Vertex(_VertexKind.STOP, "B"),
        _Vertex(_VertexKind.STOP, "C"),
    )
    itinerary = _itinerary_from_state(
        _state([_pathway(a, b, angle=0.0), _pathway(b, c, angle=0.4)])
    )
    assert itinerary.steps[0].relative_direction is RelativeDirection.DEPART
    assert itinerary.steps[0].distance_meters == 6.0
