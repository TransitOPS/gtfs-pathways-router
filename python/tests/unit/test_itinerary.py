# ruff: noqa: E501
"""Public itinerary mapping behavior (step 10)."""

from __future__ import annotations

import math

import pytest

from pathways_router._feed import _PathwayMode
from pathways_router._graph import _Edge, _EdgeKind, _Vertex, _VertexKind
from pathways_router._itinerary import (
    RelativeDirection,
    Step,
    _itinerary_from_state,
    _relative_direction,
)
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


@pytest.mark.contract("C85", "C140", "C145", "C146")
def test_emits_board_and_keeps_hop_silent() -> None:
    a, h, b = (
        _Vertex(_VertexKind.STOP, "A"),
        _Vertex(_VertexKind.STOP, "H"),
        _Vertex(_VertexKind.STOP, "B"),
    )
    board = _Edge(_EdgeKind.ELEVATOR_BOARD, a, h, angle=math.pi)
    hop = _Edge(_EdgeKind.ELEVATOR_HOP, h, b)
    alight = _Edge(_EdgeKind.ELEVATOR_ALIGHT, b, a)
    itinerary = _itinerary_from_state(_state([board, hop, alight]))
    assert len(itinerary.steps) == 2
    step: Step = itinerary.steps[0]
    assert step.street_name == "ElevatorBoardEdge"
    assert step.name_derived is True
    assert itinerary.steps[1] == Step(RelativeDirection.ELEVATOR, "elevator", 0.0, False)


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


@pytest.mark.contract("C142", "C143")
@pytest.mark.parametrize(
    ("angle", "expected"),
    [
        (math.nextafter(0.3, 0.0), RelativeDirection.CONTINUE),
        (0.3, RelativeDirection.SLIGHTLY_RIGHT),
        (math.nextafter(0.7, 0.0), RelativeDirection.SLIGHTLY_RIGHT),
        (0.7, RelativeDirection.RIGHT),
        (math.nextafter(2.0, 0.0), RelativeDirection.RIGHT),
        (2.0, RelativeDirection.HARD_RIGHT),
        (math.nextafter(math.pi, 0.0), RelativeDirection.HARD_RIGHT),
        (math.pi, RelativeDirection.HARD_LEFT),
        (-0.4, RelativeDirection.SLIGHTLY_LEFT),
    ],
)
def test_relative_direction_uses_strict_turn_thresholds(
    angle: float, expected: RelativeDirection
) -> None:
    assert _relative_direction(angle, 0.0) is expected


@pytest.mark.contract("C136", "C138", "C139", "C144")
def test_generic_pathways_merge_into_one_flat_itinerary() -> None:
    a, b, c = (
        _Vertex(_VertexKind.STOP, "A"),
        _Vertex(_VertexKind.STOP, "B"),
        _Vertex(_VertexKind.STOP, "C"),
    )
    itinerary = _itinerary_from_state(
        _state(
            [_pathway(a, b, angle=0.0), _pathway(b, c, angle=0.4)],
            weight=1.005,
            elapsed_ms=1001,
        )
    )
    assert itinerary.steps == (
        Step(RelativeDirection.DEPART, "pathway", 6.0, True),
    )
    assert itinerary.distance_meters == 6.0
    assert itinerary.duration_seconds == 2
    assert itinerary.generalized_cost == 1


@pytest.mark.contract("C77")
def test_signposted_pathway_keeps_its_name_and_follow_signs_direction() -> None:
    a, b = _Vertex(_VertexKind.STOP, "A"), _Vertex(_VertexKind.STOP, "B")
    itinerary = _itinerary_from_state(_state([_pathway(a, b, angle=0.0, sign="North exit")]))
    assert itinerary.steps == (
        Step(RelativeDirection.FOLLOW_SIGNS, "North exit", 3.0, False),
    )
