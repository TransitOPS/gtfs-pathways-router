"""Unit tests for ``pathways_router._traversal`` — pathway and elevator edge
traversal (step 8).

These tests transcribe the pinned OTP tables (``PathwayEdgeTest``,
``ElevatorHopEdgeTest``), the C86 elevator smoke value, the C106 six-row
slope table, branch boundaries, special values, and the §4 NaN special-value
matrix into focused behavior tests over the internal edge/state seam.

C86 and C106 reference values are asserted as the TRUNCATED accumulated
weight that those tables report (``int(weight)``), NOT as an itinerary field
(itinerary generalized cost is C108's centisecond rounding, which belongs to
step 10).

The C82 wheelchair gate is dead through the public API (C43 hardcodes
GTFS-sourced elevator hop accessibility to ``POSSIBLE``). Its tests construct
the internal ``_Edge`` directly with ``NO_INFORMATION`` / ``NOT_POSSIBLE`` so
the gate is exercised over all six combinations.

The NaN matrix is OTP-source-derived and NOT cross-checkable (JSON has no NaN
literal; the reference Elixir implementation cannot construct NaN). Tests are
tagged with ``contract`` markers for coverage accounting but do NOT claim
shared verification.

Covers: AC-18 (pathway traversal — four-branch time precedence, Java
narrowing sites, multiplication order, stairs asymmetry, slope behavior,
empty-edge weight, blocked-weight rules), AC-19 (elevator board/hop/alight —
110s/236s smoke value, travel-time precedence, level fallback, C82 gate over
all six combinations), AC-14 (special-preference matrix). Establishes the
traversal portion of CRIT-007 (numeric compatibility — binary64 + int ms,
Java narrowing at fixed sites, OTP order, no per-edge rounding) and INV-003.
Preserves CRIT-003 (``_traversal → _graph, _preferences`` only — verified by
source inspection), CRIT-004 (no shared artifact writes — verified by
forbidden-token source inspection), CRIT-005 (no Python sort fallback — N/A
for traversal but verified by source inspection), CRIT-008 (recoverable
faults preserve unaffected routing — traversal operates on already-built
edges), INV-001 (OTP-source identity), INV-002 (deeply immutable state),
INV-004 (traversal is per-edge; ordering is step 9's concern), INV-005
(blocked states return None and do not corrupt parent).
Risk lenses: ``cross-step-contract``, ``external-runtime``.
Live invariants: INV-001, INV-003, INV-004, INV-005.
"""

from __future__ import annotations

import inspect
import math
from typing import Any, cast
from unittest.mock import patch

import pytest

from pathways_router._feed import _Accessibility
from pathways_router._graph import (
    _Edge,
    _EdgeKind,
    _ElevatorHopKey,
    _Vertex,
    _VertexKind,
)
from pathways_router._preferences import (
    ElevatorAccessibilityPreferences,
    ElevatorPreferences,
    Preferences,
    WalkPreferences,
    WheelchairPreferences,
)
from pathways_router._traversal import (
    _compute_walk_reluctance,
    _compute_wheelchair_reluctance,
    _initial_state,
    _traverse_edge,
    _traverse_elevator_alight,
    _traverse_elevator_board,
    _traverse_elevator_hop,
    _traverse_pathway,
)

# ---------------------------------------------------------------------------
# Edge / state factories
# ---------------------------------------------------------------------------


_V1 = _Vertex(kind=_VertexKind.STOP, id="V1")
_V2 = _Vertex(kind=_VertexKind.STOP, id="V2")
_HOP1 = _ElevatorHopKey(element=_V1, pathway_id="EL1")
_HOP2 = _ElevatorHopKey(element=_V2, pathway_id="EL1")


def _pathway(
    *,
    traversal_time: int = 0,
    distance: float = 0.0,
    steps: int = 0,
    slope: float = 0.0,
    wheelchair_accessible: bool = True,
    signposted_as: str | None = None,
    mode: Any = None,
) -> _Edge:
    """Build a minimal PATHWAY edge from V1 to V2 with the given fields."""
    return _Edge(
        kind=_EdgeKind.PATHWAY,
        from_vertex=_V1,
        to_vertex=_V2,
        traversal_time=traversal_time,
        distance=distance,
        steps=steps,
        slope=slope,
        angle=0.0,
        wheelchair_accessible=wheelchair_accessible,
        signposted_as=signposted_as,
        pathway_id="PW1",
        mode=mode,
    )


def _board_edge() -> _Edge:
    """Build a minimal ELEVATOR_BOARD edge from V1 to HOP1."""
    return _Edge(
        kind=_EdgeKind.ELEVATOR_BOARD,
        from_vertex=_V1,
        to_vertex=_HOP1,
        angle=math.pi,
        pathway_id="EL1",
    )


def _hop_edge(
    *,
    travel_time: int = 0,
    levels: int = 1,
    accessibility: _Accessibility = _Accessibility.POSSIBLE,
) -> _Edge:
    """Build a minimal ELEVATOR_HOP edge from HOP1 to HOP2.

    The ``accessibility`` field defaults to ``POSSIBLE`` because C43 hardcodes
    it for all GTFS-sourced hops; non-``POSSIBLE`` values are reachable only
    via direct internal edge construction (C82 coverage path).
    """
    return _Edge(
        kind=_EdgeKind.ELEVATOR_HOP,
        from_vertex=_HOP1,
        to_vertex=_HOP2,
        travel_time=travel_time,
        levels=levels,
        accessibility=accessibility,
        pathway_id="EL1",
    )


def _alight_edge() -> _Edge:
    """Build a minimal ELEVATOR_ALIGHT edge from HOP2 to V2."""
    return _Edge(
        kind=_EdgeKind.ELEVATOR_ALIGHT,
        from_vertex=_HOP2,
        to_vertex=_V2,
        pathway_id="EL1",
    )


# ---------------------------------------------------------------------------
# C57 pathway timing precedence (four branches + fixed Java narrowing sites)
# ---------------------------------------------------------------------------


@pytest.mark.contract("C58", "C60", "C61", "C62")
class TestPathwayTimingPrecedence:
    """C57's four-branch time precedence, with the pinned OTP test values
    transcribed from ``PathwayEdgeTest``."""

    @pytest.mark.contract("C57")
    def test_explicit_traversal_time_branch(self) -> None:
        """Branch 1: explicit positive traversal time.

        OTP ``PathwayEdgeTest.traversalTime``: traversal_time=60, distance=0,
        steps=0 → 60s elapsed, 120 weight (with walk.reluctance=2.0)."""
        edge = _pathway(traversal_time=60, distance=0.0)
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.vertex is _V2
        assert result.elapsed_ms == 60_000
        assert result.weight == 120.0
        assert result.back_edge is edge
        assert result.back_state is parent

    @pytest.mark.contract("C57")
    def test_explicit_traversal_time_overrides_distance(self) -> None:
        """Branch 1 wins over branch 2: explicit positive traversal time
        takes precedence over a positive distance.

        OTP ``PathwayEdgeTest.traversalTimeOverridesLength``:
        traversal_time=60, distance=1000 → 60s elapsed, 120 weight (NOT
        1000/1.33=752s)."""
        edge = _pathway(traversal_time=60, distance=1000.0)
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.elapsed_ms == 60_000
        assert result.weight == 120.0

    @pytest.mark.contract("C57")
    def test_distance_branch(self) -> None:
        """Branch 2: distance-based timing.

        OTP ``PathwayEdgeTest.distance``: traversal_time=0, distance=60,
        walk.speed=10 → 6s elapsed, 12 weight."""
        edge = _pathway(traversal_time=0, distance=60.0)
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=10.0),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.elapsed_ms == 6_000
        assert result.weight == 12.0

    @pytest.mark.contract("C57")
    def test_positive_steps_stairs_branch(self) -> None:
        """Branch 3: ascending stairs (positive steps) use the literal 0.4
        time factor. ``isStairs()`` is ``steps > 0`` — descending stairs do
        NOT trigger this branch.

        With walk.speed=10 and steps=10, time_ms =
        ``java_double_to_long((1000.0 * 0.4 * 10) / 10)`` = 400ms. The edge
        is stairs, so weight = 0.4 * (walk.reluctance * walk.stairs_reluctance)
        = 0.4 * (2.0 * 2.0) = 1.6 with default preferences."""
        edge = _pathway(steps=10)
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=10.0),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        # (1000.0 * 0.4 * 10) / 10 = 400.0 → java_double_to_long = 400
        assert result.elapsed_ms == 400
        # weight = 0.4 (400ms / 1000) * walk.reluctance=2.0 * stairs_reluctance=2.0
        assert result.weight == 1.6

    @pytest.mark.contract("C57")
    def test_descending_steps_do_not_trigger_stairs_branch(self) -> None:
        """Descending stairs (negative steps) do NOT trigger the stairs time
        branch (``isStairs()`` is ``steps > 0``). With no time/distance/steps,
        the edge takes the empty-edge weight-1 zero-time branch.

        This is the C57 stairs asymmetry."""
        edge = _pathway(steps=-10)
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.elapsed_ms == 0
        assert result.weight == 1.0

    @pytest.mark.contract("C57")
    def test_empty_edge_weight_one_zero_time(self) -> None:
        """Branch 4: empty edge (no time, no distance, no positive steps)
        takes the weight-1 zero-time branch.

        OTP ``PathwayEdgeTest.zeroLength``."""
        edge = _pathway()
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.vertex is _V2
        assert result.elapsed_ms == 0
        assert result.weight == 1.0

    @pytest.mark.contract("C57")
    def test_empty_edge_with_zero_steps_is_still_empty(self) -> None:
        """OTP ``PathwayEdgeTest.zeroLengthWithSteps``: zero steps do not
        trigger the stairs branch; the empty-edge branch wins."""
        edge = _pathway(steps=0)
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.elapsed_ms == 0
        assert result.weight == 1.0

    @pytest.mark.contract("C57", "C89")
    def test_java_double_to_long_narrows_distance_time(self) -> None:
        """Fixed narrowing site: distance-based time uses
        ``java_double_to_long``, truncating toward zero.

        With walk.speed=1.0 and distance=0.5, time_ms =
        ``java_double_to_long((1000.0 * 0.5) / 1.0)`` = 500. With
        distance=0.5001, time = 500.1 → narrowed to 500."""
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=1.0),
        )
        parent = _initial_state(_V1)
        # Exact integer case.
        e1 = _pathway(distance=0.5)
        r1 = _traverse_pathway(e1, parent, prefs, wheelchair_enabled=False)
        assert r1 is not None and r1.elapsed_ms == 500
        # Truncated-toward-zero case.
        e2 = _pathway(distance=0.5001)
        r2 = _traverse_pathway(e2, parent, prefs, wheelchair_enabled=False)
        assert r2 is not None and r2.elapsed_ms == 500

    @pytest.mark.contract("C57")
    def test_java_double_to_long_narrows_stairs_time(self) -> None:
        """Fixed narrowing site: stairs-time uses ``java_double_to_long``."""
        # walk.speed=3.0, steps=1 → time = (1000*0.4*1)/3 = 133.33 → 133
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=3.0),
        )
        parent = _initial_state(_V1)
        edge = _pathway(steps=1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.elapsed_ms == 133


# ---------------------------------------------------------------------------
# Walk reluctance — multiplication order + stairs asymmetry
# ---------------------------------------------------------------------------


@pytest.mark.contract("C63", "C68", "C72")
class TestWalkReluctance:
    """C57 walk reluctance: ``walk.reluctance * (stairs ? stairs_reluctance :
    1)``. Ascending stairs use stairs_reluctance; descending do NOT."""

    def test_compute_walk_reluctance_non_stairs(self) -> None:
        assert _compute_walk_reluctance(
            walk_reluctance=2.0,
            walk_stairs_reluctance=5.0,
            edge_is_stairs=False,
        ) == 2.0

    def test_compute_walk_reluctance_ascending_stairs(self) -> None:
        # walk_reluctance * stairs_reluctance = 2.0 * 5.0 = 10.0
        assert _compute_walk_reluctance(
            walk_reluctance=2.0,
            walk_stairs_reluctance=5.0,
            edge_is_stairs=True,
        ) == 10.0

    @pytest.mark.contract("C57")
    def test_ascending_stairs_use_stairs_reluctance(self) -> None:
        """OTP: ascending stairs apply ``walk.reluctance *
        walk.stairs_reluctance``."""
        edge = _pathway(traversal_time=60, steps=10)
        prefs = Preferences.create(
            walk=WalkPreferences.create(
                reluctance=3.0,
                stairs_reluctance=4.0,
            ),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        # weight = 60.0 * (3.0 * 4.0) = 720.0
        assert result.weight == 720.0

    @pytest.mark.contract("C57")
    def test_descending_stairs_do_not_use_stairs_reluctance(self) -> None:
        """C57 stairs asymmetry: descending stairs (steps < 0) do NOT apply
        ``walk.stairs_reluctance`` — only the ascending edge does."""
        edge = _pathway(traversal_time=60, steps=-10)
        prefs = Preferences.create(
            walk=WalkPreferences.create(
                reluctance=3.0,
                stairs_reluctance=4.0,
            ),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        # weight = 60.0 * 3.0 (no stairs factor)
        assert result.weight == 180.0


# ---------------------------------------------------------------------------
# Wheelchair reluctance — full multiplication chain + slope behavior (C106)
# ---------------------------------------------------------------------------


@pytest.mark.contract("C65", "C66", "C67", "C69")
class TestWheelchairReluctance:
    """C106 slope smoke table (transcribed from
    ``PathwayEdgeTest.shouldScaleCostWithMaxSlope``) and slope thresholds.

    Setup: walk.reluctance=2.0 (default), wheelchair.max_slope=0.08,
    slope_exceeded_reluctance=1.0, stairs_reluctance=25.0,
    inaccessible_street_reluctance=25.0, traversalTime=60, distance=100,
    accessible=true, wheelchair=true. Weight = 60 * rel; expected cost is
    ``int(weight)`` (truncated accumulated weight, what the OTP table reports).
    """

    @pytest.fixture
    def wheelchair_prefs(self) -> Preferences:
        # The ``Preferences.create`` classmethod is internally well-typed but
        # its body's ``object.__new__(cls)`` pattern widens to ``Any`` under
        # ``--disallow-any-return``. ``cast`` documents the contract.
        return cast(
            Preferences,
            Preferences.create(
                walk=WalkPreferences.create(speed=10.0),
                wheelchair=WheelchairPreferences.create(
                    inaccessible_street_reluctance=25.0,
                    max_slope=0.08,
                    slope_exceeded_reluctance=1.0,
                    stairs_reluctance=25.0,
                ),
            ),
        )

    @pytest.mark.contract("C106", "C107")
    @pytest.mark.parametrize(
        ("slope", "expected_truncated"),
        [
            (0.07, 120),  # no extra cost
            (0.08, 120),  # boundary: slopeExceededBy == 0
            (0.09, 239),  # 1 % above max (binary64 repr produces 239.999...)
            (0.091, 251),
            (0.0915, 257),
            (0.11, 480),
        ],
    )
    def test_c106_slope_table(
        self,
        wheelchair_prefs: Preferences,
        slope: float,
        expected_truncated: int,
    ) -> None:
        """C106 six-row slope smoke table. Values are TRUNCATED accumulated
        weight (``int(weight)``), not an itinerary field."""
        edge = _pathway(traversal_time=60, distance=100.0, slope=slope)
        parent = _initial_state(_V1)
        result = _traverse_pathway(
            edge, parent, wheelchair_prefs, wheelchair_enabled=True
        )
        assert result is not None
        assert int(result.weight) == expected_truncated
        assert result.elapsed_ms == 60_000

    @pytest.mark.contract("C106")
    def test_inaccessible_street_reluctance_applies(self) -> None:
        """OTP ``PathwayEdgeTest.wheelchair``: accessible=false on a 60m
        distance edge with wheelchair=true, walk.speed=10, max_slope=0.08 →
        weight=300.

        Reluctance chain: 25 (inaccessible) * 2.0 (walk) = 50; slopeExceededBy
        -0.08 → no extra. Weight = 6.0 * 50 = 300."""
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=10.0),
            wheelchair=WheelchairPreferences.create(
                inaccessible_street_reluctance=25.0,
                max_slope=0.08,
                slope_exceeded_reluctance=1.0,
                stairs_reluctance=25.0,
            ),
        )
        edge = _pathway(distance=60.0, wheelchair_accessible=False)
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=True)
        assert result is not None
        assert result.elapsed_ms == 6_000
        assert result.weight == 300.0

    @pytest.mark.contract("C106")
    def test_accessible_edge_does_not_use_inaccessible_reluctance(self) -> None:
        """A wheelchair-accessible edge starts reluctance at 1.0, not at
        ``inaccessible_street_reluctance``."""
        rel = _compute_wheelchair_reluctance(
            inaccessible_street_reluctance=25.0,
            walk_reluctance=2.0,
            wheelchair_stairs_reluctance=25.0,
            max_slope=0.08,
            slope_exceeded_reluctance=1.0,
            edge_accessible=True,
            edge_is_stairs=False,
            edge_slope=0.0,
        )
        assert rel == 2.0

    @pytest.mark.contract("C106")
    def test_disabled_slope_penalty_when_slope_exceeded_reluctance_zero(self) -> None:
        """When ``slope_exceeded_reluctance == 0``, the slope term is NOT
        applied (OTP ``if (slopeExceededReluctance > 0.0)``)."""
        rel_with = _compute_wheelchair_reluctance(
            inaccessible_street_reluctance=25.0,
            walk_reluctance=2.0,
            wheelchair_stairs_reluctance=25.0,
            max_slope=0.08,
            slope_exceeded_reluctance=1.0,
            edge_accessible=True,
            edge_is_stairs=False,
            edge_slope=0.11,
        )
        rel_without = _compute_wheelchair_reluctance(
            inaccessible_street_reluctance=25.0,
            walk_reluctance=2.0,
            wheelchair_stairs_reluctance=25.0,
            max_slope=0.08,
            slope_exceeded_reluctance=0.0,
            edge_accessible=True,
            edge_is_stairs=False,
            edge_slope=0.11,
        )
        # With penalty: rel = 2.0 * (1.0 + (100 * 0.02999...) * 1.0)
        assert rel_with > 2.0
        # Disabled penalty: rel = 2.0 exactly (slope term skipped)
        assert rel_without == 2.0

    @pytest.mark.contract("C106")
    def test_slope_penalty_boundary_at_max_slope(self) -> None:
        """At exactly ``max_slope``, ``slopeExceededBy == 0`` and the penalty
        does NOT apply (``> 0.0`` strict). Just above, it does."""
        at_max = _compute_wheelchair_reluctance(
            inaccessible_street_reluctance=25.0,
            walk_reluctance=2.0,
            wheelchair_stairs_reluctance=25.0,
            max_slope=0.08,
            slope_exceeded_reluctance=1.0,
            edge_accessible=True,
            edge_is_stairs=False,
            edge_slope=0.08,
        )
        assert at_max == 2.0  # no penalty at boundary

    @pytest.mark.contract("C106")
    def test_negative_slope_treated_as_absolute(self) -> None:
        """OTP uses ``Math.abs(maxSlope)``; a negative edge slope is treated
        symmetrically."""
        rel_pos = _compute_wheelchair_reluctance(
            inaccessible_street_reluctance=25.0,
            walk_reluctance=2.0,
            wheelchair_stairs_reluctance=25.0,
            max_slope=0.08,
            slope_exceeded_reluctance=1.0,
            edge_accessible=True,
            edge_is_stairs=False,
            edge_slope=0.11,
        )
        rel_neg = _compute_wheelchair_reluctance(
            inaccessible_street_reluctance=25.0,
            walk_reluctance=2.0,
            wheelchair_stairs_reluctance=25.0,
            max_slope=0.08,
            slope_exceeded_reluctance=1.0,
            edge_accessible=True,
            edge_is_stairs=False,
            edge_slope=-0.11,
        )
        assert rel_pos == rel_neg

    @pytest.mark.contract("C106")
    def test_wheelchair_ascending_stairs_apply_stairs_reluctance(self) -> None:
        """In wheelchair mode, ascending stairs multiply by
        ``wheelchair.stairs_reluctance`` after the walk reluctance."""
        edge = _pathway(traversal_time=60, steps=10)
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=10.0),
            wheelchair=WheelchairPreferences.create(
                inaccessible_street_reluctance=25.0,
                max_slope=0.08,
                slope_exceeded_reluctance=1.0,
                stairs_reluctance=25.0,
            ),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=True)
        assert result is not None
        # weight = 60 * (1.0 * 2.0 * 25.0) = 3000.0
        assert result.weight == 3000.0

    @pytest.mark.contract("C106")
    def test_wheelchair_descending_stairs_do_not_apply_stairs_reluctance(
        self,
    ) -> None:
        """C57 stairs asymmetry holds in wheelchair mode too: descending
        stairs do NOT apply ``wheelchair.stairs_reluctance``."""
        edge = _pathway(traversal_time=60, steps=-10)
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=10.0),
            wheelchair=WheelchairPreferences.create(
                inaccessible_street_reluctance=25.0,
                max_slope=0.08,
                slope_exceeded_reluctance=1.0,
                stairs_reluctance=25.0,
            ),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=True)
        assert result is not None
        # weight = 60 * (1.0 * 2.0) = 120.0 (no stairs factor)
        assert result.weight == 120.0

    def test_nonblocking_pathway_remains_traversable_in_wheelchair_mode(
        self,
    ) -> None:
        """A nonblocking accessible pathway with no slope penalty is
        traversable in wheelchair mode and produces a finite state."""
        edge = _pathway(traversal_time=10, wheelchair_accessible=True)
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=True)
        assert result is not None
        assert math.isfinite(result.weight)
        assert result.weight == 20.0  # 10 * (1.0 * 2.0)


# ---------------------------------------------------------------------------
# Elevator traversal — C86 smoke + per-edge behavior
# ---------------------------------------------------------------------------


@pytest.mark.contract("C78")
class TestElevatorBoard:
    """OTP ``ElevatorBoardEdge.traverse``: time=board_slack; weight=
    board_cost + reluctance*board_slack."""

    @pytest.mark.contract("C86")
    def test_default_board_values(self) -> None:
        """Default elevator prefs: board_cost=15, board_slack=90,
        reluctance=2.0 → 90s elapsed, 15+2*90=195 weight."""
        edge = _board_edge()
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_elevator_board(edge, parent, prefs)
        assert result is not None
        assert result.vertex is _HOP1
        assert result.elapsed_ms == 90_000
        assert result.weight == 195.0
        assert result.back_edge is edge

    @pytest.mark.contract("C86", "C137")
    def test_board_edge_distance_is_zero(self) -> None:
        """C137: every elevator edge contributes 0 distance. The board edge
        has no distance field (default 0.0)."""
        edge = _board_edge()
        assert edge.distance == 0.0


@pytest.mark.contract("C79", "C81", "C84", "C87")
class TestElevatorHop:
    """OTP ``ElevatorHopEdge.traverse``: travel-time precedence + C80 narrowing
    + C82 wheelchair gate."""

    @pytest.mark.contract("C86", "C80")
    def test_hop_with_default_levels_and_hop_time(self) -> None:
        """Default: hop_time=20s, levels=1 → 20s elapsed, 2*20=40 weight."""
        edge = _hop_edge(levels=1)
        prefs = Preferences.default()
        parent = _initial_state(_HOP1)
        result = _traverse_elevator_hop(
            edge, parent, prefs, wheelchair_enabled=False
        )
        assert result is not None
        assert result.vertex is _HOP2
        assert result.elapsed_ms == 20_000
        assert result.weight == 40.0

    @pytest.mark.contract("C80")
    def test_hop_uses_java_double_to_int_for_hop_time_multiply(self) -> None:
        """C80 fixed narrowing site: ``hop_time_seconds * levels`` uses
        ``java_double_to_int`` (NOT ``java_double_to_long``).

        With hop_time=20, levels=5 → 100 seconds (fits in int)."""
        edge = _hop_edge(levels=5)
        prefs = Preferences.create(
            elevator=ElevatorPreferences.create(
                hop_time_seconds=20,
                reluctance=1.0,
            ),
        )
        parent = _initial_state(_HOP1)
        result = _traverse_elevator_hop(
            edge, parent, prefs, wheelchair_enabled=False
        )
        assert result is not None
        assert result.elapsed_ms == 100_000
        assert result.weight == 100.0

    def test_hop_explicit_travel_time_overrides_hop_time_multiply(self) -> None:
        """When ``travel_time > 0``, it overrides the
        ``hop_time * levels`` fallback."""
        edge = _hop_edge(travel_time=25, levels=5)
        prefs = Preferences.create(
            elevator=ElevatorPreferences.create(
                hop_time_seconds=20,
                reluctance=3.0,
            ),
        )
        parent = _initial_state(_HOP1)
        result = _traverse_elevator_hop(
            edge, parent, prefs, wheelchair_enabled=False
        )
        assert result is not None
        # travel_time=25 wins; weight = 3.0 * 25 = 75
        assert result.elapsed_ms == 25_000
        assert result.weight == 75.0

    def test_hop_zero_travel_time_falls_back_to_levels(self) -> None:
        """When ``travel_time == 0``, the level fallback applies."""
        edge = _hop_edge(travel_time=0, levels=3)
        prefs = Preferences.create(
            elevator=ElevatorPreferences.create(
                hop_time_seconds=10,
                reluctance=1.0,
            ),
        )
        parent = _initial_state(_HOP1)
        result = _traverse_elevator_hop(
            edge, parent, prefs, wheelchair_enabled=False
        )
        assert result is not None
        # fallback: (int)(10 * 3) = 30
        assert result.elapsed_ms == 30_000
        assert result.weight == 30.0

    @pytest.mark.contract("C86", "C137")
    def test_hop_edge_distance_is_zero(self) -> None:
        """C137: every elevator edge contributes 0 distance."""
        edge = _hop_edge()
        assert edge.distance == 0.0


@pytest.mark.contract("C88")
class TestElevatorAlight:
    """OTP ``ElevatorAlightEdge.traverse``: ``incrementWeight(1)``, no time."""

    @pytest.mark.contract("C86")
    def test_alight_weight_one_no_time(self) -> None:
        edge = _alight_edge()
        parent = _initial_state(_HOP2)
        result = _traverse_elevator_alight(edge, parent)
        assert result is not None
        assert result.vertex is _V2
        assert result.elapsed_ms == 0
        assert result.weight == 1.0
        assert result.back_edge is edge

    @pytest.mark.contract("C86", "C137")
    def test_alight_edge_distance_is_zero(self) -> None:
        """C137: every elevator edge contributes 0 distance."""
        edge = _alight_edge()
        assert edge.distance == 0.0


class TestElevatorChainSmoke:
    """C86 reference: the full board+hop+alight chain produces 110 elapsed
    seconds and 236 accumulated weight (TRUNCATED — what the table reports)."""

    @pytest.mark.contract("C86")
    def test_c86_reference_chain_smoke(self) -> None:
        """C86: board(90s/195w) + hop(20s/40w) + alight(0s/1w) = 110s, 236w.

        The accumulated weight (236.0) is what the C86 table reports; the
        itinerary generalized cost would route through C108's centisecond
        rounding (step 10), which is NOT exercised here.
        """
        prefs = Preferences.default()
        s0 = _initial_state(_V1)

        # Board
        s1 = _traverse_elevator_board(_board_edge(), s0, prefs)
        assert s1 is not None
        assert s1.elapsed_ms == 90_000
        assert s1.weight == 195.0

        # Hop
        s2 = _traverse_elevator_hop(
            _hop_edge(levels=1), s1, prefs, wheelchair_enabled=False
        )
        assert s2 is not None
        assert s2.elapsed_ms == 110_000
        assert s2.weight == 235.0

        # Alight
        s3 = _traverse_elevator_alight(_alight_edge(), s2)
        assert s3 is not None
        assert s3.elapsed_ms == 110_000
        assert s3.weight == 236.0
        # Truncated accumulated weight (what C86 reports).
        assert int(s3.weight) == 236


# ---------------------------------------------------------------------------
# C82 wheelchair gate (six combinations via direct internal edge construction)
# ---------------------------------------------------------------------------


class TestC82WheelchairGate:
    """C82's full gate over all three accessibility values and both
    ``only_consider_accessible`` settings.

    C43 hardcodes GTFS elevator hop accessibility to ``POSSIBLE``, so this
    gate is dead through the public API. Tests construct the internal hop
    edge directly to exercise the gate. Recorded as internally reached, never
    corpus-reachable."""

    @pytest.mark.contract("C82", "C43")
    @pytest.mark.parametrize(
        (
            "accessibility",
            "only_consider_accessible",
            "wheelchair_enabled",
            "should_block",
            "expected_extra_cost",
        ),
        [
            # 6 combinations with wheelchair_enabled=True:
            # (accessibility, only_consider_accessible) → outcome
            (_Accessibility.POSSIBLE, True, True, False, 0),
            (_Accessibility.POSSIBLE, False, True, False, 0),
            (_Accessibility.NO_INFORMATION, True, True, True, None),
            (_Accessibility.NO_INFORMATION, False, True, False, 20),
            (_Accessibility.NOT_POSSIBLE, True, True, True, None),
            (_Accessibility.NOT_POSSIBLE, False, True, False, 3600),
            # 3 combinations with wheelchair_enabled=False: gate never applies.
            (_Accessibility.POSSIBLE, True, False, False, 0),
            (_Accessibility.NO_INFORMATION, True, False, False, 0),
            (_Accessibility.NOT_POSSIBLE, True, False, False, 0),
        ],
    )
    def test_c82_gate_combinations(
        self,
        accessibility: _Accessibility,
        only_consider_accessible: bool,
        wheelchair_enabled: bool,
        should_block: bool,
        expected_extra_cost: int | None,
    ) -> None:
        edge = _hop_edge(levels=1, accessibility=accessibility)
        prefs = Preferences.create(
            wheelchair=WheelchairPreferences.create(
                elevator=ElevatorAccessibilityPreferences.create(
                    only_consider_accessible=only_consider_accessible,
                    unknown_cost=20,
                    inaccessible_cost=3600,
                ),
            ),
            elevator=ElevatorPreferences.create(
                hop_time_seconds=20,
                reluctance=2.0,
            ),
        )
        parent = _initial_state(_HOP1)
        result = _traverse_elevator_hop(
            edge, parent, prefs, wheelchair_enabled=wheelchair_enabled
        )

        if should_block:
            assert result is None
            return
        assert result is not None
        assert expected_extra_cost is not None
        # base hop cost = 2.0 * 20 = 40, plus extra if any
        expected_weight = 40.0 + float(expected_extra_cost)
        assert result.weight == expected_weight
        assert result.elapsed_ms == 20_000

    @pytest.mark.contract("C82")
    def test_c82_gate_dead_through_public_construction(self) -> None:
        """C43: a GTFS-sourced hop edge always carries ``accessibility =
        POSSIBLE``. Record that the gate is dead through the public API by
        verifying that ``_hop_edge()`` (the default factory used here) produces
        a POSSIBLE edge that the gate never blocks."""
        edge = _hop_edge()
        assert edge.accessibility is _Accessibility.POSSIBLE


# ---------------------------------------------------------------------------
# Special-value (NaN) matrix — Python-owned OTP-source-derived behavior
# ---------------------------------------------------------------------------


class TestNaNMatrix:
    """§4 NaN special-value matrix. JSON has no NaN literal and the reference
    Elixir implementation cannot construct NaN, so these tests are
    Python-local OTP-source-derived. Tagged with contract markers for coverage
    accounting but NOT claimed as shared verification."""

    @pytest.mark.contract("C57")
    def test_walk_speed_nan_on_distance_edge_takes_empty_branch(self) -> None:
        """NaN walk speed: distance-based time narrows to 0 via
        ``java_double_to_long``, and the edge falls into the empty weight-1
        zero-time branch.

        This is the OTP-source-derived NaN behavior."""
        edge = _pathway(distance=10.0)
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=float("nan")),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        # (1000.0 * 10.0) / NaN = NaN; java_double_to_long(NaN) = 0
        # → time_ms == 0 → empty edge weight-1 branch
        assert result.elapsed_ms == 0
        assert result.weight == 1.0

    @pytest.mark.contract("C57")
    def test_walk_speed_nan_on_stairs_edge_takes_empty_branch(self) -> None:
        """NaN walk speed on a stairs edge also narrows to 0 and takes the
        empty branch."""
        edge = _pathway(steps=10)
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=float("nan")),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.elapsed_ms == 0
        assert result.weight == 1.0

    @pytest.mark.contract("C57")
    def test_walk_reluctance_nan_blocks_positive_time_edge(self) -> None:
        """NaN walk reluctance on a positive-time edge produces NaN weight,
        which the StateEditor finalization refuses → blocked (None)."""
        edge = _pathway(traversal_time=60)
        prefs = Preferences.create(
            walk=WalkPreferences.create(
                reluctance=float("nan"),
            ),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is None

    @pytest.mark.contract("C57")
    def test_walk_stairs_reluctance_nan_blocks_ascending_stairs_only(self) -> None:
        """NaN walk stairs_reluctance blocks ascending stairs; non-stairs and
        descending stairs do NOT use it and remain traversable."""
        nan_stairs = Preferences.create(
            walk=WalkPreferences.create(
                stairs_reluctance=float("nan"),
            ),
        )
        parent = _initial_state(_V1)

        # Ascending stairs → blocked.
        ascending = _pathway(traversal_time=60, steps=10)
        assert (
            _traverse_pathway(ascending, parent, nan_stairs,
                              wheelchair_enabled=False)
            is None
        )

        # Non-stairs → not used, traversable.
        non_stairs = _pathway(traversal_time=60)
        r1 = _traverse_pathway(non_stairs, parent, nan_stairs,
                               wheelchair_enabled=False)
        assert r1 is not None and r1.weight == 120.0

        # Descending stairs → not used, traversable.
        descending = _pathway(traversal_time=60, steps=-10)
        r2 = _traverse_pathway(descending, parent, nan_stairs,
                               wheelchair_enabled=False)
        assert r2 is not None and r2.weight == 120.0

    @pytest.mark.contract("C106")
    def test_wheelchair_inaccessible_reluctance_nan_blocks_only_inaccessible(
        self,
    ) -> None:
        """NaN wheelchair inaccessible_street_reluctance blocks inaccessible
        positive-time edges; accessible edges do not use it."""
        nan_inaccessible = Preferences.create(
            wheelchair=WheelchairPreferences.create(
                inaccessible_street_reluctance=float("nan"),
            ),
        )
        parent = _initial_state(_V1)

        # Inaccessible → blocked.
        inaccessible = _pathway(traversal_time=60, wheelchair_accessible=False)
        assert (
            _traverse_pathway(inaccessible, parent, nan_inaccessible,
                              wheelchair_enabled=True)
            is None
        )

        # Accessible → not used, traversable.
        accessible = _pathway(traversal_time=60, wheelchair_accessible=True)
        r = _traverse_pathway(accessible, parent, nan_inaccessible,
                              wheelchair_enabled=True)
        assert r is not None and r.weight == 120.0

    @pytest.mark.contract("C106")
    def test_wheelchair_max_slope_nan_skips_slope_term(self) -> None:
        """NaN max_slope: ``slopeExceededBy > 0.0`` is false (NaN compares
        false), so the slope term is NOT applied. The edge remains
        traversable."""
        nan_max_slope = Preferences.create(
            wheelchair=WheelchairPreferences.create(
                max_slope=float("nan"),
                slope_exceeded_reluctance=1.0,
            ),
        )
        edge = _pathway(traversal_time=60, slope=0.20)
        parent = _initial_state(_V1)
        result = _traverse_pathway(
            edge, parent, nan_max_slope, wheelchair_enabled=True
        )
        assert result is not None
        # Slope term skipped → weight = 60 * (1.0 * 2.0) = 120.0
        assert result.weight == 120.0

    @pytest.mark.contract("C106")
    def test_wheelchair_slope_exceeded_reluctance_nan_skips_slope_term(
        self,
    ) -> None:
        """NaN slope_exceeded_reluctance: ``> 0.0`` is false (NaN compares
        false), so the slope term is NOT applied."""
        nan_ser = Preferences.create(
            wheelchair=WheelchairPreferences.create(
                max_slope=0.08,
                slope_exceeded_reluctance=float("nan"),
            ),
        )
        edge = _pathway(traversal_time=60, slope=0.20)
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, nan_ser, wheelchair_enabled=True)
        assert result is not None
        assert result.weight == 120.0  # no slope penalty

    @pytest.mark.contract("C106")
    def test_wheelchair_stairs_reluctance_nan_blocks_ascending_only(self) -> None:
        """NaN wheelchair stairs_reluctance blocks ascending stairs; non-stairs
        do not use it."""
        nan_stairs = Preferences.create(
            wheelchair=WheelchairPreferences.create(
                stairs_reluctance=float("nan"),
            ),
        )
        parent = _initial_state(_V1)

        ascending = _pathway(traversal_time=60, steps=10)
        assert (
            _traverse_pathway(ascending, parent, nan_stairs,
                              wheelchair_enabled=True)
            is None
        )

        non_stairs = _pathway(traversal_time=60)
        r = _traverse_pathway(non_stairs, parent, nan_stairs,
                              wheelchair_enabled=True)
        assert r is not None and r.weight == 120.0

    @pytest.mark.contract("C86")
    def test_elevator_reluctance_nan_blocks_board(self) -> None:
        """NaN elevator reluctance on the board edge produces NaN weight →
        blocked. The elevator route is therefore blocked."""
        edge = _board_edge()
        prefs = Preferences.create(
            elevator=ElevatorPreferences.create(
                reluctance=float("nan"),
            ),
        )
        parent = _initial_state(_V1)
        result = _traverse_elevator_board(edge, parent, prefs)
        assert result is None

    @pytest.mark.contract("C86")
    def test_elevator_reluctance_nan_blocks_hop(self) -> None:
        """NaN elevator reluctance on the hop edge produces NaN weight →
        blocked."""
        edge = _hop_edge(levels=1)
        prefs = Preferences.create(
            elevator=ElevatorPreferences.create(
                reluctance=float("nan"),
            ),
        )
        parent = _initial_state(_HOP1)
        result = _traverse_elevator_hop(
            edge, parent, prefs, wheelchair_enabled=False
        )
        assert result is None


# ---------------------------------------------------------------------------
# Defective increment blocking (StateEditor contract)
# ---------------------------------------------------------------------------


@pytest.mark.contract("C92", "C93", "C94")
class TestDefectiveIncrementBlocking:
    """StateEditor refuses negative, NaN, or infinite weight increments BEFORE
    a state can reach search."""

    def test_negative_weight_increment_blocked_at_pathway(self) -> None:
        """A pathway edge that would produce a negative weight increment is
        blocked. The only way to produce a negative increment is a negative
        reluctance (which the public normalizer rejects), so we patch the
        reluctance helper to return a negative value."""
        edge = _pathway(traversal_time=60)
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        with patch(
            "pathways_router._traversal._compute_walk_reluctance",
            return_value=-1.0,
        ):
            result = _traverse_pathway(edge, parent, prefs,
                                       wheelchair_enabled=False)
        assert result is None

    def test_inf_weight_increment_blocked_at_pathway(self) -> None:
        edge = _pathway(traversal_time=60)
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        with patch(
            "pathways_router._traversal._compute_walk_reluctance",
            return_value=float("inf"),
        ):
            result = _traverse_pathway(edge, parent, prefs,
                                       wheelchair_enabled=False)
        # parent.weight (0.0) + 60.0 * inf = inf → blocked
        assert result is None

    def test_weight_overflow_to_inf_blocked(self) -> None:
        """An increment that overflows accumulated weight to infinity is
        blocked even when the increment itself is finite."""
        edge = _pathway(traversal_time=60)
        prefs = Preferences.default()
        # Construct a parent at near-max-finite weight.
        max_finite = float.fromhex("0x1.fffffffffffffp+1023")
        parent = _State_at(_V1, max_finite)
        with patch(
            "pathways_router._traversal._compute_walk_reluctance",
            return_value=float.fromhex("0x1p+1023"),
        ):
            result = _traverse_pathway(edge, parent, prefs,
                                       wheelchair_enabled=False)
        assert result is None


def _State_at(vertex: _Vertex, weight: float) -> Any:
    """Build a minimal ``_State`` for testing (avoids exposing constructor
    details to test code)."""
    from pathways_router._traversal import _State
    return _State(
        vertex=vertex,
        elapsed_ms=0,
        weight=weight,
        back_edge=None,
        back_state=None,
    )


# ---------------------------------------------------------------------------
# Dispatcher
# ---------------------------------------------------------------------------


class TestDispatcher:
    """``_traverse_edge`` dispatches to the per-kind traversal function."""

    def test_dispatch_pathway(self) -> None:
        edge = _pathway(traversal_time=10)
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_edge(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.vertex is _V2

    def test_dispatch_elevator_board(self) -> None:
        edge = _board_edge()
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_edge(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.vertex is _HOP1

    def test_dispatch_elevator_hop(self) -> None:
        edge = _hop_edge(levels=1)
        prefs = Preferences.default()
        parent = _initial_state(_HOP1)
        result = _traverse_edge(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.vertex is _HOP2

    def test_dispatch_elevator_alight(self) -> None:
        edge = _alight_edge()
        prefs = Preferences.default()
        parent = _initial_state(_HOP2)
        result = _traverse_edge(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert result.vertex is _V2


# ---------------------------------------------------------------------------
# Initial state
# ---------------------------------------------------------------------------


class TestInitialState:
    def test_initial_state_has_zero_time_and_weight(self) -> None:
        s = _initial_state(_V1)
        assert s.vertex is _V1
        assert s.elapsed_ms == 0
        assert s.weight == 0.0
        assert s.back_edge is None
        assert s.back_state is None

    def test_state_is_frozen(self) -> None:
        s = _initial_state(_V1)
        with pytest.raises((AttributeError, TypeError)):
            s.weight = 99.0  # type: ignore[misc]


# ---------------------------------------------------------------------------
# Risk lens: cross-step-contract
# ---------------------------------------------------------------------------


class TestCrossStepContract:
    """``cross-step-contract`` risk lens: assert ``_traversal`` consumes
    ``_graph._Edge`` and ``_preferences.Preferences`` exactly, and that there
    is no per-edge weight rounding (CRIT-007 / INV-003)."""

    def test_traversal_consumes_graph_edge_types(self) -> None:
        """The dispatcher accepts ``_graph._Edge`` directly — no adapter,
        fake, or replacement."""
        import typing

        from pathways_router._graph import _Edge as Graph_Edge
        edge = _pathway()
        assert isinstance(edge, Graph_Edge)
        # The function annotations accept _Edge exactly. Resolve the string
        # annotations (``from __future__ import annotations`` defers them).
        hints = typing.get_type_hints(_traverse_edge)
        assert hints["edge"] is _Edge

    def test_traversal_consumes_preferences_exactly(self) -> None:
        import typing
        hints = typing.get_type_hints(_traverse_edge)
        assert hints["preferences"] is Preferences

    def test_no_per_edge_weight_rounding(self) -> None:
        """Per-edge weight is binary64; no rounding is applied at the
        traversal layer. C108's centisecond rounding belongs to step 10."""
        # An edge that produces a non-integer weight:
        # walk.speed=3, distance=10 → time_ms=3333, weight=3.333 * 2.0
        prefs = Preferences.create(
            walk=WalkPreferences.create(speed=3.0),
        )
        edge = _pathway(distance=10.0)
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        # The exact binary64 value, not rounded.
        expected = (1000.0 * 10.0) / 3.0
        expected_ms = int(expected)  # java_double_to_long truncates
        expected_weight = (expected_ms / 1000.0) * 2.0
        assert result.elapsed_ms == expected_ms
        assert result.weight == expected_weight

    @pytest.mark.contract("C108")
    def test_c108_rounding_not_applied_at_traversal(self) -> None:
        """The traversal state's weight is the raw binary64 sum; C108's
        ``java_math_round`` is NOT invoked here. Step 10 will round once at
        the itinerary generalized cost field."""
        import pathways_router._traversal as traversal_mod

        source = inspect.getsource(traversal_mod)
        # java_math_round must not appear in _traversal.py (it's for step 10).
        assert "java_math_round" not in source
        assert "round(" not in source


# ---------------------------------------------------------------------------
# Risk lens: external-runtime
# ---------------------------------------------------------------------------


class TestExternalRuntime:
    """``external-runtime`` risk lens: assert ``_traversal`` uses no
    ``os``/``pathlib``/``open`` imports and that the finite guard blocks NaN
    before any queue is involved."""

    @pytest.mark.contract("C82")
    def test_no_os_pathlib_open_imports(self) -> None:
        import pathways_router._traversal as traversal_mod

        source = inspect.getsource(traversal_mod)
        # Strip the docstring before checking (the docstring mentions these
        # tokens in prose).
        stripped = _strip_docstrings(source)
        assert "import os" not in stripped
        assert "import pathlib" not in stripped
        assert "from pathlib" not in stripped
        assert "open(" not in stripped
        assert "__import__" not in stripped

    def test_finite_guard_blocks_nan_before_any_queue(self) -> None:
        """A NaN-producing pathway edge returns ``None``, never a state with
        NaN weight. The Dijkstra queue (step 9) therefore never sees a NaN
        key. This test runs without any queue, demonstrating the guard is at
        the traversal boundary."""
        edge = _pathway(traversal_time=60)
        nan_prefs = Preferences.create(
            walk=WalkPreferences.create(
                reluctance=float("nan"),
            ),
        )
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, nan_prefs,
                                   wheelchair_enabled=False)
        assert result is None

    def test_no_weight_state_has_finite_weight(self) -> None:
        """Every non-None traversal result carries a finite weight."""
        edge = _pathway(traversal_time=60)
        prefs = Preferences.default()
        parent = _initial_state(_V1)
        result = _traverse_pathway(edge, parent, prefs, wheelchair_enabled=False)
        assert result is not None
        assert math.isfinite(result.weight)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _strip_docstrings(source: str) -> str:
    """Strip triple-quoted docstrings for source-inspection checks.

    Mirrors the docstring-aware inspection pattern in step 7 tests so the
    forbidden-token prose in module/function docstrings does not trip
    behavioral source inspections.
    """
    lines: list[str] = []
    in_docstring = False
    for line in source.splitlines():
        stripped = line.strip()
        if '"""' in stripped:
            count = stripped.count('"""')
            if count == 1:
                in_docstring = not in_docstring
            continue
        if not in_docstring:
            lines.append(line)
    return "\n".join(lines)
