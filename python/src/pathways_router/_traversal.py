"""Immutable search state and pathway/elevator traversal cost model (step 8).

Reproduces pinned OTP ``PathwayEdge``, ``ElevatorBoardEdge``,
``ElevatorHopEdge``, ``ElevatorAlightEdge``, and
``StreetEdgeReluctanceCalculator`` state transitions, arithmetic,
accessibility gating, and defective-weight behavior.

Architecture §4 "Numeric compatibility matrix" (the full traversal matrix
with observable NaN behaviors, the C108/rounding call sites,
``java_double_to_long`` / ``java_double_to_int`` rules, the four-branch time
precedence, multiplication order, stairs asymmetry, slope behavior, empty-edge
weight, blocked-weight rules) and §4 "Graph, search, and itinerary"
(C82 elevator gate, C43 POSSIBLE hardcoding, C86 elevator smoke, edge record
fields including ``accessibility``) are the authority.

Step 8 establishes the traversal portion of CRIT-007 and INV-003. Cost-path
arithmetic is binary64 + integer milliseconds; Java narrowing happens ONLY
at the fixed call sites named in §4. Per-edge weight is never rounded.

Acyclic import graph (CRIT-003):
    _traversal -> _graph, _preferences
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Final

from ._graph import _Accessibility, _Edge, _EdgeKind, _VertexKey
from ._preferences import (
    Preferences,
    java_double_to_int,
    java_double_to_long,
)

__all__ = ["_State", "_initial_state", "_traverse_edge"]

# ---------------------------------------------------------------------------
# Constants pinned by Architecture §4 and OTP source
# ---------------------------------------------------------------------------

#: C57's stairs branch literal. OTP ``PathwayEdge.traverse`` hardcodes ``0.4``
#: in the ``Math.abs(steps)`` distance computation; it is NOT a preference
#: (the spec deliberately omits the inert OTP ``walk.stairs_time_factor``
#: field).
_STAIRS_TIME_FACTOR: Final[float] = 0.4

#: Empty-edge weight. Both OTP ``PathwayEdge.traverse`` (the "no time/length/
#: steps" arm) and ``ElevatorAlightEdge.traverse`` add a literal ``1`` to
#: weight, analogous to ``FreeEdge``.
_EMPTY_EDGE_WEIGHT: Final[float] = 1.0


# ---------------------------------------------------------------------------
# Immutable search state
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class _State:
    """Immutable search state at a vertex.

    Carries the vertex, accumulated non-negative elapsed milliseconds, the
    binary64 weight, the back edge used to arrive here, and the parent state
    for path reconstruction. Frozen+slotted (INV-002).
    """

    vertex: _VertexKey
    elapsed_ms: int
    weight: float
    back_edge: _Edge | None
    back_state: _State | None


def _initial_state(vertex: _VertexKey) -> _State:
    """Construct the initial search state at ``vertex``.

    Zero elapsed time, zero weight, no back edge, no parent. Step 9's
    Dijkstra calls this for the origin vertex.
    """
    return _State(
        vertex=vertex,
        elapsed_ms=0,
        weight=0.0,
        back_edge=None,
        back_state=None,
    )


# ---------------------------------------------------------------------------
# Centralized finalization (the StateEditor contract)
# ---------------------------------------------------------------------------


def _finalize(
    parent: _State,
    vertex: _VertexKey,
    *,
    back_edge: _Edge,
    weight_increment: float,
    elapsed_ms_increment: int,
) -> _State | None:
    """Apply the OTP ``StateEditor`` contract and produce a new immutable
    state, or ``None`` for a blocked traversal.

    Matches the pinned OTP behavior:

    - ``incrementWeight`` marks the traversal defective when the increment is
      negative, NaN, or infinite. We refuse to produce a state.
    - ``incrementTimeInMilliseconds`` marks the traversal defective when the
      increment is negative. We refuse to produce a state.
    - ``makeState`` checks that the child's accumulated weight is not lower
      than its parent's; an overflow to infinity is also rejected here.

    Returning ``None`` mirrors ``State.empty()`` / ``State[]{}"" from a
    defective editor: no state reaches the priority queue.
    """
    # incrementWeight guard.
    if math.isnan(weight_increment) or math.isinf(weight_increment):
        return None
    if weight_increment < 0.0:
        return None
    # incrementTimeInMilliseconds guard.
    if elapsed_ms_increment < 0:
        return None
    new_weight = parent.weight + weight_increment
    # makeState checkNegativeWeight equivalent: the child must not be lighter
    # than its parent, and accumulated weight must remain finite.
    if math.isnan(new_weight) or math.isinf(new_weight):
        return None
    if new_weight < parent.weight:
        return None
    return _State(
        vertex=vertex,
        elapsed_ms=parent.elapsed_ms + elapsed_ms_increment,
        weight=new_weight,
        back_edge=back_edge,
        back_state=parent,
    )


# ---------------------------------------------------------------------------
# Reluctance — direct port of StreetEdgeReluctanceCalculator
# ---------------------------------------------------------------------------


def _compute_walk_reluctance(
    *,
    walk_reluctance: float,
    walk_stairs_reluctance: float,
    edge_is_stairs: bool,
) -> float:
    """OTP ``StreetEdgeReluctanceCalculator.computeWalkReluctance``.

    Pinned multiplication order:

    .. code-block:: java

        return req.reluctance() * (edgeIsStairs ? req.stairsReluctance() : 1);

    The stairs factor applies only when ``edge_is_stairs`` is true. OTP
    ``PathwayEdge.isStairs()`` is ``steps > 0`` (ascending only); a descending
    edge has negative steps and is NOT stairs — this is the C57/C106 stairs
    asymmetry.
    """
    return walk_reluctance * (walk_stairs_reluctance if edge_is_stairs else 1.0)


def _compute_wheelchair_reluctance(
    *,
    inaccessible_street_reluctance: float,
    walk_reluctance: float,
    wheelchair_stairs_reluctance: float,
    max_slope: float,
    slope_exceeded_reluctance: float,
    edge_accessible: bool,
    edge_is_stairs: bool,
    edge_slope: float,
) -> float:
    """OTP ``StreetEdgeReluctanceCalculator.computeWheelchairReluctance``.

    Pinned multiplication order — every comparison and multiplication matches
    the OTP source byte-for-byte:

    .. code-block:: java

        double reluctance = edgeWheelchairAccessible ? 1.0
            : wheelchair.inaccessibleStreetReluctance();
        reluctance *= request.walk().reluctance();
        if (stairs) {
            reluctance *= wheelchair.stairsReluctance();
        }
        double slopeExceededBy = Math.abs(maxSlope) - wheelchair.maxSlope();
        if (slopeExceededBy > 0.0) {
            double slopeExceededReluctance = wheelchair.slopeExceededReluctance();
            if (slopeExceededReluctance > 0.0) {
                reluctance *= 1.0 + (100.0 * slopeExceededBy) * slopeExceededReluctance;
            }
        }
        return reluctance;

    NaN behavior: when ``max_slope`` is NaN, ``slopeExceededBy > 0.0`` is
    false (any comparison against NaN is false); when
    ``slope_exceeded_reluctance`` is NaN, ``> 0.0`` is false. Both cases
    silently skip the slope term — this is OTP-source-derived behavior the
    corpus cannot express (JSON has no NaN).
    """
    reluctance: float = (
        1.0 if edge_accessible else inaccessible_street_reluctance
    )
    reluctance *= walk_reluctance
    if edge_is_stairs:
        reluctance *= wheelchair_stairs_reluctance
    slope_exceeded_by: float = abs(edge_slope) - max_slope
    if slope_exceeded_by > 0.0:
        if slope_exceeded_reluctance > 0.0:
            reluctance *= 1.0 + (100.0 * slope_exceeded_by) * slope_exceeded_reluctance
    return reluctance


# ---------------------------------------------------------------------------
# Pathway traversal — direct port of PathwayEdge.traverse
# ---------------------------------------------------------------------------


def _traverse_pathway(
    edge: _Edge,
    parent: _State,
    preferences: Preferences,
    *,
    wheelchair_enabled: bool,
) -> _State | None:
    """Transliteration of OTP ``PathwayEdge.traverse``.

    Four-branch time precedence (C57):

    1. Explicit traversal time → ``time_ms = 1000 * traversal_time`` with
       ``java_double_to_long`` narrowing.
    2. Distance-based → ``time_ms = (long)((1000.0 * distance) / speed)``.
    3. Positive steps (ascending stairs) →
       ``time_ms = (long)((1000.0 * 0.4 * abs(steps)) / speed)``.
    4. Empty edge (no time/distance/steps) → weight-1, zero-time branch.

    Fixed narrowing sites (CRIT-007 / INV-003): ``java_double_to_long`` at
    the pathway distance/stair elapsed computations. No per-edge weight
    rounding.

    Stairs asymmetry: ``isStairs()`` is ``steps > 0`` — descending stairs
    (``steps < 0``) do NOT use stairs reluctance. The literal ``0.4`` is
    NOT a preference.

    Empty-edge weight: ``+1`` (analogous to ``FreeEdge``).
    """
    # Four-branch time precedence. The first narrowing site
    # (``java_double_to_long(1000.0 * traversal_time)``) is a no-op for the
    # int-typed traversal_time but mirrors OTP's ``1000L * traversalTime``
    # narrowing edge cases.
    time_ms: int = java_double_to_long(1000.0 * float(edge.traversal_time))

    if time_ms == 0:
        if edge.distance > 0:
            time_ms = java_double_to_long(
                (1000.0 * edge.distance) / preferences.walk.speed
            )
        elif edge.steps > 0:
            # isStairs() is steps > 0 (ascending only). The literal 0.4
            # is hardcoded — NOT a preference.
            time_ms = java_double_to_long(
                (1000.0 * _STAIRS_TIME_FACTOR * abs(edge.steps))
                / preferences.walk.speed
            )

    if time_ms > 0:
        weight: float = time_ms / 1000.0
        # isStairs() is steps > 0 — ascending only. Descending stairs do NOT
        # apply stairs reluctance.
        edge_is_stairs = edge.steps > 0
        if wheelchair_enabled:
            weight *= _compute_wheelchair_reluctance(
                inaccessible_street_reluctance=(
                    preferences.wheelchair.inaccessible_street_reluctance
                ),
                walk_reluctance=preferences.walk.reluctance,
                wheelchair_stairs_reluctance=(
                    preferences.wheelchair.stairs_reluctance
                ),
                max_slope=preferences.wheelchair.max_slope,
                slope_exceeded_reluctance=(
                    preferences.wheelchair.slope_exceeded_reluctance
                ),
                edge_accessible=edge.wheelchair_accessible,
                edge_is_stairs=edge_is_stairs,
                edge_slope=edge.slope,
            )
        else:
            weight *= _compute_walk_reluctance(
                walk_reluctance=preferences.walk.reluctance,
                walk_stairs_reluctance=preferences.walk.stairs_reluctance,
                edge_is_stairs=edge_is_stairs,
            )
        return _finalize(
            parent,
            edge.to_vertex,
            back_edge=edge,
            weight_increment=weight,
            elapsed_ms_increment=time_ms,
        )
    # Empty edge: weight-1, zero-time branch.
    return _finalize(
        parent,
        edge.to_vertex,
        back_edge=edge,
        weight_increment=_EMPTY_EDGE_WEIGHT,
        elapsed_ms_increment=0,
    )


# ---------------------------------------------------------------------------
# Elevator traversal — direct ports of ElevatorBoardEdge / HopEdge / AlightEdge
# ---------------------------------------------------------------------------


def _traverse_elevator_board(
    edge: _Edge,
    parent: _State,
    preferences: Preferences,
) -> _State | None:
    """Transliteration of OTP ``ElevatorBoardEdge.traverse``.

    .. code-block:: java

        long time = req.elevator().boardSlack().toSeconds();
        s1.incrementWeight(
            req.elevator().boardCost() + req.elevator().reluctance() * time
        );
        s1.incrementTimeInSeconds(time);

    The cost addition is ``board_cost_seconds + elevator_reluctance *
    board_slack_seconds``; the time increment is ``board_slack_seconds`` only
    (board cost does NOT add time). Zero distance (C137).
    """
    time_seconds: int = preferences.elevator.board_slack_seconds
    weight_increment: float = (
        float(preferences.elevator.board_cost_seconds)
        + preferences.elevator.reluctance * float(time_seconds)
    )
    return _finalize(
        parent,
        edge.to_vertex,
        back_edge=edge,
        weight_increment=weight_increment,
        elapsed_ms_increment=time_seconds * 1000,
    )


def _traverse_elevator_hop(
    edge: _Edge,
    parent: _State,
    preferences: Preferences,
    *,
    wheelchair_enabled: bool,
) -> _State | None:
    """Transliteration of OTP ``ElevatorHopEdge.traverse``.

    The C82 wheelchair gate is implemented in full. C43 makes it dead through
    the public API: GTFS elevator hop accessibility is always ``POSSIBLE``.
    Tests reach the non-``POSSIBLE`` arms by constructing the internal hop
    edge directly (the spec's "internally reached, never corpus-reachable"
    contract).

    Travel-time precedence (C57/C80): when ``travel_time > 0`` use it
    verbatim; otherwise fall back to
    ``(int)(hop_time_seconds * levels)`` — the C80 narrowing site is
    ``java_double_to_int``, NOT ``java_double_to_long``. Zero distance (C137).
    """
    accessibility = edge.accessibility
    weight_increment: float = 0.0

    # C82 wheelchair gate. The OTP source applies ``incrementWeight`` for the
    # unknown/inaccessible cost BEFORE computing the hop cost. The two
    # increments are additive; we collapse them into one finalization call
    # because integer costs can never be NaN/inf and the order does not
    # affect the blocked-vs-state decision (only the second increment, with
    # the reluctance multiplication, can introduce NaN).
    if wheelchair_enabled:
        if (
            accessibility is not _Accessibility.POSSIBLE
            and preferences.wheelchair.elevator.only_consider_accessible
        ):
            # State.empty() — hard block.
            return None
        if accessibility is _Accessibility.NO_INFORMATION:
            weight_increment += float(
                preferences.wheelchair.elevator.unknown_cost
            )
        elif accessibility is _Accessibility.NOT_POSSIBLE:
            weight_increment += float(
                preferences.wheelchair.elevator.inaccessible_cost
            )

    # Travel-time precedence: explicit > hop_time*levels. C80 narrowing site
    # uses java_double_to_int (the OTP source is ``(int)(... * this.levels)``,
    # an int cast, not a long cast).
    if edge.travel_time > 0:
        time_seconds: int = edge.travel_time
    else:
        time_seconds = java_double_to_int(
            float(preferences.elevator.hop_time_seconds) * float(edge.levels)
        )

    weight_increment += preferences.elevator.reluctance * float(time_seconds)
    return _finalize(
        parent,
        edge.to_vertex,
        back_edge=edge,
        weight_increment=weight_increment,
        elapsed_ms_increment=time_seconds * 1000,
    )


def _traverse_elevator_alight(
    edge: _Edge,
    parent: _State,
) -> _State | None:
    """Transliteration of OTP ``ElevatorAlightEdge.traverse``.

    .. code-block:: java

        s1.incrementWeight(1);

    Adds the empty-edge weight of ``1`` and no time. Zero distance (C137).
    """
    return _finalize(
        parent,
        edge.to_vertex,
        back_edge=edge,
        weight_increment=_EMPTY_EDGE_WEIGHT,
        elapsed_ms_increment=0,
    )


# ---------------------------------------------------------------------------
# Dispatcher (consumed by step 9's Dijkstra)
# ---------------------------------------------------------------------------


def _traverse_edge(
    edge: _Edge,
    parent: _State,
    preferences: Preferences,
    *,
    wheelchair_enabled: bool,
) -> _State | None:
    """Dispatch to the per-kind traversal function.

    Returns the new immutable state, or ``None`` when OTP's ``StateEditor``
    would have refused the increment (negative / NaN / infinite weight,
    negative time, or a C82 hard block). Step 9's Dijkstra treats ``None``
    as an absent successor — no entry reaches the priority queue.
    """
    if edge.kind is _EdgeKind.PATHWAY:
        return _traverse_pathway(
            edge, parent, preferences, wheelchair_enabled=wheelchair_enabled
        )
    if edge.kind is _EdgeKind.ELEVATOR_BOARD:
        return _traverse_elevator_board(edge, parent, preferences)
    if edge.kind is _EdgeKind.ELEVATOR_HOP:
        return _traverse_elevator_hop(
            edge, parent, preferences, wheelchair_enabled=wheelchair_enabled
        )
    if edge.kind is _EdgeKind.ELEVATOR_ALIGHT:
        return _traverse_elevator_alight(edge, parent)
    # Exhaustive over _EdgeKind; mypy verifies via the no-return assertion.
    raise AssertionError(f"unhandled edge kind: {edge.kind!r}")  # pragma: no cover
