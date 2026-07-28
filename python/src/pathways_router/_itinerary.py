"""Public itinerary values and the concrete OTP narrative projection."""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import StrEnum

from ._graph import _Edge, _EdgeKind
from ._preferences import java_math_round
from ._traversal import _State

__all__ = ["Itinerary", "RelativeDirection", "Step", "_itinerary_from_state"]


class RelativeDirection(StrEnum):
    DEPART = "depart"
    HARD_LEFT = "hard_left"
    LEFT = "left"
    SLIGHTLY_LEFT = "slightly_left"
    CONTINUE = "continue"
    SLIGHTLY_RIGHT = "slightly_right"
    RIGHT = "right"
    HARD_RIGHT = "hard_right"
    FOLLOW_SIGNS = "follow_signs"
    ELEVATOR = "elevator"


@dataclass(frozen=True, slots=True)
class Step:
    relative_direction: RelativeDirection
    street_name: str
    distance_meters: float
    name_derived: bool


@dataclass(frozen=True, slots=True)
class Itinerary:
    duration_seconds: int
    distance_meters: float
    generalized_cost: int
    steps: tuple[Step, ...]


def _relative_direction(
    this_angle: float, last_angle: float | None
) -> RelativeDirection:
    if last_angle is None:
        return RelativeDirection.DEPART
    clockwise = this_angle - last_angle
    if clockwise < 0.0:
        clockwise += 2.0 * math.pi
    counterclockwise = 2.0 * math.pi - clockwise
    if clockwise < 0.3 or counterclockwise < 0.3:
        return RelativeDirection.CONTINUE
    if clockwise < 0.7:
        return RelativeDirection.SLIGHTLY_RIGHT
    if counterclockwise < 0.7:
        return RelativeDirection.SLIGHTLY_LEFT
    if clockwise < 2.0:
        return RelativeDirection.RIGHT
    if counterclockwise < 2.0:
        return RelativeDirection.LEFT
    if clockwise < math.pi:
        return RelativeDirection.HARD_RIGHT
    return RelativeDirection.HARD_LEFT


def _ordered_edges(state: _State) -> tuple[_Edge, ...]:
    edges: list[_Edge] = []
    current: _State | None = state
    while current is not None:
        if current.back_edge is not None:
            edges.append(current.back_edge)
        current = current.back_state
    edges.reverse()
    return tuple(edges)


def _itinerary_from_state(state: _State) -> Itinerary:
    """Map a winning concrete search state chain to the public value."""
    edges = _ordered_edges(state)
    steps: list[Step] = []
    last_angle: float | None = None
    distance = 0.0

    for edge in edges:
        if edge.kind is _EdgeKind.ELEVATOR_HOP:
            continue
        if edge.kind is _EdgeKind.ELEVATOR_ALIGHT:
            steps.append(Step(RelativeDirection.ELEVATOR, "elevator", 0.0, False))
            continue
        if edge.kind is _EdgeKind.ELEVATOR_BOARD:
            name = "ElevatorBoardEdge"
            direction = _relative_direction(edge.angle, last_angle)
            derived = True
        elif edge.signposted_as is not None:
            steps.append(
                Step(
                    RelativeDirection.FOLLOW_SIGNS,
                    edge.signposted_as,
                    edge.distance,
                    False,
                )
            )
            distance += edge.distance
            last_angle = edge.angle
            continue
        else:
            name = "pathway"
            direction = _relative_direction(edge.angle, last_angle)
            derived = True

        step_distance = edge.distance if edge.kind is _EdgeKind.PATHWAY else 0.0
        distance += step_distance
        if steps and steps[-1].name_derived and steps[-1].street_name == name:
            previous = steps[-1]
            steps[-1] = Step(
                previous.relative_direction,
                previous.street_name,
                previous.distance_meters + step_distance,
                True,
            )
        else:
            steps.append(Step(direction, name, step_distance, derived))
        # Board edges deliberately have geometry (C85), but OTP's previous
        # angle state advances only for pathway narrative arms.
        if edge.kind is _EdgeKind.PATHWAY:
            last_angle = edge.angle

    return Itinerary(
        duration_seconds=(state.elapsed_ms + 999) // 1000,
        distance_meters=distance,
        generalized_cost=(java_math_round(state.weight * 100.0) + 50) // 100,
        steps=tuple(steps),
    )
