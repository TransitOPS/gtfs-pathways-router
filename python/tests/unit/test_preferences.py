"""Unit tests for ``_preferences`` — public preference values, OTP Units
normalizers, and Java narrowing helpers.

Covers Architecture §4 "Preferences contract" and "Numeric compatibility
matrix", AC-6 (preference factories expose the exact nested fields/defaults
and construction rules), AC-12 (preference normalization is hostile-context
independent and matches pinned vectors), AC-13 (Java narrowing matches the
JLS table). Establishes CRIT-006 (preference values), CRIT-007 (numeric
compatibility), CRIT-012 (tests assert observable behavior); preserves
CRIT-001, CRIT-003 (``_preferences`` has no internal imports), CRIT-004
(no feed/pathway value through these units). Risk lenses:
``cross-step-contract``, ``external-runtime``. Live invariants: INV-001,
INV-002, INV-003.
"""

from __future__ import annotations

import decimal
import inspect
import math
import sys
from decimal import Decimal
from typing import Any

import pytest

from pathways_router import _preferences
from pathways_router._preferences import (
    ElevatorAccessibilityPreferences,
    ElevatorPreferences,
    Preferences,
    WalkPreferences,
    WheelchairPreferences,
)

# ---------------------------------------------------------------------------
# Pinned OTP constants (transcribed from pinned Java)
# ---------------------------------------------------------------------------

_OTP_WALK_SPEED_DEFAULT = 1.33
_OTP_WALK_RELUCTANCE_DEFAULT = 2.0
_OTP_WALK_STAIRS_RELUCTANCE_DEFAULT = 2.0

_OTP_WHEELCHAIR_INACCESSIBLE_STREET_RELUCTANCE_DEFAULT = 25.0
_OTP_WHEELCHAIR_MAX_SLOPE_DEFAULT = 0.083
_OTP_WHEELCHAIR_SLOPE_EXCEEDED_RELUCTANCE_DEFAULT = 1.0
_OTP_WHEELCHAIR_STAIRS_RELUCTANCE_DEFAULT = 100.0

_OTP_ELEVATOR_ACCESSIBILITY_ONLY_CONSIDER_ACCESSIBLE_DEFAULT = False
_OTP_ELEVATOR_ACCESSIBILITY_UNKNOWN_COST_DEFAULT = 20
_OTP_ELEVATOR_ACCESSIBILITY_INACCESSIBLE_COST_DEFAULT = 3600

_OTP_ELEVATOR_BOARD_COST_SECONDS_DEFAULT = 15
_OTP_ELEVATOR_BOARD_SLACK_SECONDS_DEFAULT = 90
_OTP_ELEVATOR_HOP_TIME_SECONDS_DEFAULT = 20
_OTP_ELEVATOR_RELUCTANCE_DEFAULT = 2.0

_LONG_MAX = 9_223_372_036_854_775_807
_LONG_MIN = -9_223_372_036_854_775_808
_INT_MAX = 2_147_483_647
_INT_MIN = -2_147_483_648


# ---------------------------------------------------------------------------
# Module surface and acyclic dependency graph (CRIT-003)
# ---------------------------------------------------------------------------


def test_module_exports_match_spec_all() -> None:
    """Spec §4 'Public API' __all__ for the five preference classes."""
    assert _preferences.__all__ == [
        "ElevatorAccessibilityPreferences",
        "ElevatorPreferences",
        "Preferences",
        "WalkPreferences",
        "WheelchairPreferences",
    ]


def test_preferences_module_has_no_internal_imports() -> None:
    """CRIT-003/INV-003: ``_preferences`` is a leaf in the acyclic graph.

    It imports no other ``pathways_router`` module (no ``_feed``, no
    ``_diagnostics``, no ``__init__``). Feed/pathway values must not pass
    through preference units (CRIT-004).
    """
    source = inspect.getsource(_preferences)
    for forbidden in (
        "from . import",
        "from ._api",
        "from ._compat",
        "from ._csv",
        "from ._diagnostics",
        "from ._errors",
        "from ._feed",
        "from ._geometry",
        "from ._graph",
        "from ._itinerary",
        "from ._ordering",
        "from ._search",
        "from ._traversal",
        "import pathways_router",
    ):
        assert forbidden not in source, (
            f"_preferences references forbidden import: {forbidden!r}"
        )


def test_preferences_module_has_no_filesystem_or_process_imports() -> None:
    """external-runtime: no ``os``, ``pathlib``, ``open``, or process APIs.

    The preference domain is pure arithmetic; it must not touch the
    filesystem or spawn processes.
    """
    source = inspect.getsource(_preferences)
    for forbidden in ("import os", "import pathlib", "import subprocess", "\nopen("):
        assert forbidden not in source, (
            f"_preferences references forbidden runtime API: {forbidden!r}"
        )


# ---------------------------------------------------------------------------
# Direct construction rejection (AC-6, INV-002)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "cls",
    [
        WalkPreferences,
        WheelchairPreferences,
        ElevatorAccessibilityPreferences,
        ElevatorPreferences,
        Preferences,
    ],
)
def test_preference_classes_reject_direct_construction(cls: Any) -> None:
    with pytest.raises(TypeError):
        cls()
    with pytest.raises(TypeError):
        cls(1, 2, 3)


@pytest.mark.parametrize(
    "factory",
    [
        WalkPreferences.default,
        WheelchairPreferences.default,
        ElevatorAccessibilityPreferences.default,
        ElevatorPreferences.default,
        Preferences.default,
    ],
)
def test_preference_objects_are_deeply_frozen(factory: Any) -> None:
    """INV-002: ``frozen=True`` rejects mutation at runtime."""
    obj = factory()
    with pytest.raises(AttributeError):
        object.__setattr__(obj, "__dict__", {})  # slots reject __dict__


def test_walk_preferences_setattr_rejected() -> None:
    p = WalkPreferences.default()
    with pytest.raises(AttributeError):
        p.speed = 2.0


# ---------------------------------------------------------------------------
# Raw defaults match pinned OTP preference constructors (AC-6)
# ---------------------------------------------------------------------------


@pytest.mark.contract("C95")
def test_walk_preferences_defaults_match_otp() -> None:
    p = WalkPreferences.default()
    assert p.speed == _OTP_WALK_SPEED_DEFAULT
    assert p.reluctance == _OTP_WALK_RELUCTANCE_DEFAULT
    assert p.stairs_reluctance == _OTP_WALK_STAIRS_RELUCTANCE_DEFAULT
    # Raw default bypasses normalization: the bit-for-bit OTP literal is
    # retained without re-entering Units.speed. 1.33 has an inexact binary64
    # spelling; assert against the same literal.
    assert p.speed == 1.33
    assert math.copysign(1.0, p.speed) == 1.0  # positive


def test_elevator_accessibility_preferences_defaults_match_otp() -> None:
    p = ElevatorAccessibilityPreferences.default()
    assert (
        p.only_consider_accessible
        is _OTP_ELEVATOR_ACCESSIBILITY_ONLY_CONSIDER_ACCESSIBLE_DEFAULT
    )
    assert p.only_consider_accessible is False
    assert p.unknown_cost == _OTP_ELEVATOR_ACCESSIBILITY_UNKNOWN_COST_DEFAULT
    assert (
        p.inaccessible_cost == _OTP_ELEVATOR_ACCESSIBILITY_INACCESSIBLE_COST_DEFAULT
    )


@pytest.mark.contract("C97", "C98")
def test_wheelchair_preferences_defaults_match_otp() -> None:
    p = WheelchairPreferences.default()
    assert (
        p.inaccessible_street_reluctance
        == _OTP_WHEELCHAIR_INACCESSIBLE_STREET_RELUCTANCE_DEFAULT
    )
    assert p.max_slope == _OTP_WHEELCHAIR_MAX_SLOPE_DEFAULT
    assert (
        p.slope_exceeded_reluctance
        == _OTP_WHEELCHAIR_SLOPE_EXCEEDED_RELUCTANCE_DEFAULT
    )
    assert p.stairs_reluctance == _OTP_WHEELCHAIR_STAIRS_RELUCTANCE_DEFAULT
    # The nested elevator carries the three C82 gate values.
    assert isinstance(p.elevator, ElevatorAccessibilityPreferences)
    assert p.elevator.only_consider_accessible is False
    assert p.elevator.unknown_cost == 20
    assert p.elevator.inaccessible_cost == 3600


@pytest.mark.contract("C99", "C100")
def test_elevator_preferences_defaults_match_otp() -> None:
    p = ElevatorPreferences.default()
    assert p.board_cost_seconds == _OTP_ELEVATOR_BOARD_COST_SECONDS_DEFAULT
    assert p.board_slack_seconds == _OTP_ELEVATOR_BOARD_SLACK_SECONDS_DEFAULT
    assert p.hop_time_seconds == _OTP_ELEVATOR_HOP_TIME_SECONDS_DEFAULT
    assert p.reluctance == _OTP_ELEVATOR_RELUCTANCE_DEFAULT


def test_preferences_container_defaults_match_otp() -> None:
    p = Preferences.default()
    assert isinstance(p.walk, WalkPreferences)
    assert isinstance(p.wheelchair, WheelchairPreferences)
    assert isinstance(p.elevator, ElevatorPreferences)
    assert p.walk == WalkPreferences.default()
    assert p.wheelchair == WheelchairPreferences.default()
    assert p.elevator == ElevatorPreferences.default()


def test_wheelchair_default_elevator_independent_instance() -> None:
    """Each ``default()`` call returns a fresh immutable value; the nested
    elevator value is independent across calls (INV-002)."""
    a = WheelchairPreferences.default()
    b = WheelchairPreferences.default()
    assert a == b
    assert a.elevator is not b.elevator


# ---------------------------------------------------------------------------
# WalkPreferences.create — explicit override uses field-specific normalizer
# ---------------------------------------------------------------------------


def test_walk_create_with_none_returns_raw_defaults() -> None:
    p = WalkPreferences.create()
    assert p == WalkPreferences.default()


def test_walk_create_speed_rounds_to_two_decimals_below_two() -> None:
    # 1.4 in [0.1, 2.0) -> roundTo2Decimals(1.4) = 1.4
    assert WalkPreferences.create(speed=1.4).speed == 1.4
    # 1.999 rounds to 2.0 at 2 decimals (HALF_UP) → 2.0 then magnitude band
    # change is *not* re-applied (Java applies the band once, by input value)
    p = WalkPreferences.create(speed=1.999)
    assert p.speed == 2.0
    # 1.401 rounds to 1.4 at 2 decimals
    assert WalkPreferences.create(speed=1.401).speed == 1.4


def test_walk_create_speed_rounds_to_one_decimal_in_two_to_ten_band() -> None:
    # Input 2.04 -> abs >= 2, < 10 -> roundTo1Decimal(2.04) = 2.0
    assert WalkPreferences.create(speed=2.04).speed == 2.0
    # 9.95 -> roundTo1Decimal = 10.0 (HALF_UP); Java does not re-band.
    assert WalkPreferences.create(speed=9.95).speed == 10.0


def test_walk_create_speed_rounds_to_zero_decimals_above_ten() -> None:
    assert WalkPreferences.create(speed=11.4).speed == 11.0
    assert WalkPreferences.create(speed=11.5).speed == 12.0  # HALF_UP


def test_walk_create_speed_clamps_below_point_one() -> None:
    assert WalkPreferences.create(speed=0.0).speed == 0.1
    assert WalkPreferences.create(speed=0.099).speed == 0.1
    # 0.1 boundary: not clamped, rounded at 2 decimals.
    assert WalkPreferences.create(speed=0.1).speed == 0.1


def test_walk_create_speed_rejects_negative_and_supersonic() -> None:
    with pytest.raises(ValueError):
        WalkPreferences.create(speed=-0.1)
    with pytest.raises(ValueError):
        WalkPreferences.create(speed=-0.0 - sys.float_info.epsilon)
    with pytest.raises(ValueError):
        WalkPreferences.create(speed=340.0001)
    # Exactly 340.0 (== ONE_MACH) is in range.
    assert WalkPreferences.create(speed=340.0).speed == 340.0


def test_walk_create_speed_accepts_int_and_decimal() -> None:
    """int and Decimal are converted once to binary64 before normalizing."""
    assert WalkPreferences.create(speed=2).speed == 2.0
    # Decimal 1.4 -> float 1.4 -> roundTo2Decimals -> 1.4
    assert WalkPreferences.create(speed=Decimal("1.4")).speed == 1.4


def test_walk_create_speed_preserves_nan() -> None:
    """OTP Units.speed allows NaN through (all comparisons false)."""
    p = WalkPreferences.create(speed=float("nan"))
    assert math.isnan(p.speed)


def test_walk_create_reluctance_rounds_by_magnitude_band() -> None:
    # 1.5 -> abs < 2 -> 2 decimals
    assert WalkPreferences.create(reluctance=1.5).reluctance == 1.5
    # 1.999 -> 2 decimals -> 2.0
    assert WalkPreferences.create(reluctance=1.999).reluctance == 2.0
    # 3.0 -> abs < 10 -> 1 decimal
    assert WalkPreferences.create(reluctance=3.0).reluctance == 3.0
    # 25 -> abs >= 10 -> 0 decimals
    assert WalkPreferences.create(reluctance=25).reluctance == 25.0
    # 25.4 -> 25; 25.5 -> 26 (HALF_UP)
    assert WalkPreferences.create(reluctance=25.4).reluctance == 25.0
    assert WalkPreferences.create(reluctance=25.5).reluctance == 26.0


def test_walk_create_reluctance_rejects_infinities_and_negatives() -> None:
    with pytest.raises(ValueError):
        WalkPreferences.create(reluctance=float("inf"))
    with pytest.raises(ValueError):
        WalkPreferences.create(reluctance=float("-inf"))
    with pytest.raises(ValueError):
        WalkPreferences.create(reluctance=-0.001)


def test_walk_create_reluctance_preserves_nan() -> None:
    assert math.isnan(WalkPreferences.create(reluctance=float("nan")).reluctance)


def test_walk_create_reluctance_accepts_max_float() -> None:
    p = WalkPreferences.create(reluctance=sys.float_info.max)
    assert p.reluctance == sys.float_info.max


def test_walk_create_stairs_reluctance_uses_reluctance_normalizer() -> None:
    assert WalkPreferences.create(stairs_reluctance=100.0).stairs_reluctance == 100.0
    assert WalkPreferences.create(stairs_reluctance=100.5).stairs_reluctance == 101.0
    with pytest.raises(ValueError):
        WalkPreferences.create(stairs_reluctance=float("inf"))


def test_walk_create_partial_overrides_keep_other_defaults_raw() -> None:
    """Only the supplied field is normalized; others retain raw defaults."""
    p = WalkPreferences.create(speed=1.5)
    assert p.speed == 1.5
    assert p.reluctance == 2.0
    assert p.stairs_reluctance == 2.0


def test_walk_create_rejects_bool_for_numeric_field() -> None:
    """bool is rejected first in every numeric path (Python bool subclasses int)."""
    with pytest.raises(TypeError):
        WalkPreferences.create(speed=True)
    with pytest.raises(TypeError):
        WalkPreferences.create(reluctance=False)
    with pytest.raises(TypeError):
        WalkPreferences.create(stairs_reluctance=True)


def test_walk_create_rejects_wrong_kinds() -> None:
    with pytest.raises(TypeError):
        WalkPreferences.create(speed="1.4")
    with pytest.raises(TypeError):
        WalkPreferences.create(speed=[1.4])
    with pytest.raises(TypeError):
        WalkPreferences.create(speed=object())


# ---------------------------------------------------------------------------
# WheelchairPreferences.create — field-specific normalizers
# ---------------------------------------------------------------------------


def test_wheelchair_create_inaccessible_street_reluctance_uses_reluctance() -> None:
    # Default 25.0 is post-normalization (Units.reluctance(25) = 25).
    assert WheelchairPreferences.create(
        inaccessible_street_reluctance=25.0
    ).inaccessible_street_reluctance == 25.0
    # 25.5 -> 26 (HALF_UP, 0 decimals for abs >= 10)
    assert WheelchairPreferences.create(
        inaccessible_street_reluctance=25.5
    ).inaccessible_street_reluctance == 26.0


def test_wheelchair_create_max_slope_uses_ratio_normalizer() -> None:
    """maxSlope uses Units.ratio: round to 3 decimals, require [0, 1]."""
    # 0.083 -> 3 decimals = 0.083
    assert WheelchairPreferences.create(max_slope=0.083).max_slope == 0.083
    # 0.0835 -> roundTo3Decimals = 0.084 (HALF_UP)
    assert WheelchairPreferences.create(max_slope=0.0835).max_slope == 0.084
    # 0.9996 -> roundTo3Decimals = 1.0 (HALF_UP); 1.0 is in range.
    assert WheelchairPreferences.create(max_slope=0.9996).max_slope == 1.0
    # 1.0005 -> roundTo3Decimals = 1.001; out of range.
    with pytest.raises(ValueError):
        WheelchairPreferences.create(max_slope=1.0005)
    with pytest.raises(ValueError):
        WheelchairPreferences.create(max_slope=-0.001)


def test_wheelchair_create_max_slope_preserves_nan() -> None:
    assert math.isnan(WheelchairPreferences.create(max_slope=float("nan")).max_slope)


def test_wheelchair_create_max_slope_rejects_infinities() -> None:
    with pytest.raises(ValueError):
        WheelchairPreferences.create(max_slope=float("inf"))
    with pytest.raises(ValueError):
        WheelchairPreferences.create(max_slope=float("-inf"))


def test_wheelchair_create_slope_exceeded_reluctance_uses_reluctance() -> None:
    assert WheelchairPreferences.create(
        slope_exceeded_reluctance=1.0
    ).slope_exceeded_reluctance == 1.0
    assert WheelchairPreferences.create(
        slope_exceeded_reluctance=0.5
    ).slope_exceeded_reluctance == 0.5
    with pytest.raises(ValueError):
        WheelchairPreferences.create(slope_exceeded_reluctance=float("inf"))


def test_wheelchair_create_stairs_reluctance_uses_reluctance() -> None:
    assert WheelchairPreferences.create(
        stairs_reluctance=100.0
    ).stairs_reluctance == 100.0
    assert WheelchairPreferences.create(
        stairs_reluctance=99.5
    ).stairs_reluctance == 100.0


def test_wheelchair_create_elevator_override() -> None:
    """A caller-supplied elevator value replaces the default verbatim (no
    re-normalization; ElevatorAccessibilityPreferences is opaque to Wheelchair)."""
    custom = ElevatorAccessibilityPreferences.create(
        only_consider_accessible=True, unknown_cost=5, inaccessible_cost=999
    )
    p = WheelchairPreferences.create(elevator=custom)
    assert p.elevator is custom
    # Other fields retain raw defaults.
    assert p.inaccessible_street_reluctance == 25.0
    assert p.max_slope == 0.083


def test_wheelchair_create_rejects_bool_for_numeric_field() -> None:
    with pytest.raises(TypeError):
        WheelchairPreferences.create(inaccessible_street_reluctance=True)
    with pytest.raises(TypeError):
        WheelchairPreferences.create(max_slope=False)
    with pytest.raises(TypeError):
        WheelchairPreferences.create(slope_exceeded_reluctance=True)
    with pytest.raises(TypeError):
        WheelchairPreferences.create(stairs_reluctance=False)


# ---------------------------------------------------------------------------
# ElevatorAccessibilityPreferences.create — bool inversion rule (AC-6)
# ---------------------------------------------------------------------------


def test_elevator_accessibility_only_consider_accessible_requires_bool() -> None:
    """only_consider_accessible is the SOLE bool-typed public preference.

    It accepts bool and rejects int — inverting the rule every numeric field
    uses. 0 and 1 (which equal False and True) must be rejected because they
    are int, not bool.
    """
    assert (
        ElevatorAccessibilityPreferences.create(
            only_consider_accessible=True
        ).only_consider_accessible
        is True
    )
    assert (
        ElevatorAccessibilityPreferences.create(
            only_consider_accessible=False
        ).only_consider_accessible
        is False
    )
    with pytest.raises(TypeError):
        ElevatorAccessibilityPreferences.create(only_consider_accessible=0)
    with pytest.raises(TypeError):
        ElevatorAccessibilityPreferences.create(only_consider_accessible=1)
    with pytest.raises(TypeError):
        ElevatorAccessibilityPreferences.create(only_consider_accessible="true")


def test_elevator_accessibility_costs_bypass_units_and_require_int() -> None:
    """unknown_cost and inaccessible_cost are non-boolean integers in
    [0, 2_147_483_647] and bypass Units entirely."""
    p = ElevatorAccessibilityPreferences.create(unknown_cost=5, inaccessible_cost=999)
    assert p.unknown_cost == 5
    assert p.inaccessible_cost == 999
    # Boundary
    assert (
        ElevatorAccessibilityPreferences.create(
            unknown_cost=2_147_483_647
        ).unknown_cost
        == 2_147_483_647
    )
    # Above boundary
    with pytest.raises(ValueError):
        ElevatorAccessibilityPreferences.create(unknown_cost=2_147_483_648)
    with pytest.raises(ValueError):
        ElevatorAccessibilityPreferences.create(inaccessible_cost=2_147_483_648)
    with pytest.raises(ValueError):
        ElevatorAccessibilityPreferences.create(unknown_cost=-1)
    with pytest.raises(ValueError):
        ElevatorAccessibilityPreferences.create(inaccessible_cost=-1)


def test_elevator_accessibility_costs_reject_bool() -> None:
    with pytest.raises(TypeError):
        ElevatorAccessibilityPreferences.create(unknown_cost=True)
    with pytest.raises(TypeError):
        ElevatorAccessibilityPreferences.create(inaccessible_cost=False)


def test_elevator_accessibility_costs_reject_float_and_decimal() -> None:
    """Integer-duration fields require int; float/Decimal are rejected at the
    type boundary, matching the spec signature."""
    with pytest.raises(TypeError):
        ElevatorAccessibilityPreferences.create(unknown_cost=1.0)
    with pytest.raises(TypeError):
        ElevatorAccessibilityPreferences.create(inaccessible_cost=Decimal("1"))


# ---------------------------------------------------------------------------
# ElevatorPreferences.create — int duration bounds and reluctance normalizer
# ---------------------------------------------------------------------------


def test_elevator_create_partial_overrides_keep_other_defaults() -> None:
    p = ElevatorPreferences.create(reluctance=3.0)
    assert p.board_cost_seconds == 15
    assert p.board_slack_seconds == 90
    assert p.hop_time_seconds == 20
    assert p.reluctance == 3.0


def test_elevator_create_board_cost_seconds_int32_bounds() -> None:
    assert ElevatorPreferences.create(board_cost_seconds=0).board_cost_seconds == 0
    assert (
        ElevatorPreferences.create(board_cost_seconds=2_147_483_647).board_cost_seconds
        == 2_147_483_647
    )
    with pytest.raises(ValueError):
        ElevatorPreferences.create(board_cost_seconds=2_147_483_648)
    with pytest.raises(ValueError):
        ElevatorPreferences.create(board_cost_seconds=-1)


def test_elevator_create_board_slack_seconds_int64_bounds() -> None:
    assert ElevatorPreferences.create(board_slack_seconds=0).board_slack_seconds == 0
    big = 9_223_372_036_854_775_807
    assert (
        ElevatorPreferences.create(board_slack_seconds=big).board_slack_seconds
        == big
    )
    with pytest.raises(ValueError):
        ElevatorPreferences.create(board_slack_seconds=9_223_372_036_854_775_808)
    with pytest.raises(ValueError):
        ElevatorPreferences.create(board_slack_seconds=-1)


def test_elevator_create_hop_time_seconds_int64_bounds() -> None:
    assert ElevatorPreferences.create(hop_time_seconds=0).hop_time_seconds == 0
    big = 9_223_372_036_854_775_807
    assert ElevatorPreferences.create(hop_time_seconds=big).hop_time_seconds == big
    with pytest.raises(ValueError):
        ElevatorPreferences.create(hop_time_seconds=9_223_372_036_854_775_808)
    with pytest.raises(ValueError):
        ElevatorPreferences.create(hop_time_seconds=-1)


def test_elevator_create_reluctance_uses_reluctance_normalizer() -> None:
    assert ElevatorPreferences.create(reluctance=2.0).reluctance == 2.0
    assert ElevatorPreferences.create(reluctance=10.5).reluctance == 11.0
    with pytest.raises(ValueError):
        ElevatorPreferences.create(reluctance=float("inf"))
    assert math.isnan(ElevatorPreferences.create(reluctance=float("nan")).reluctance)


def test_elevator_create_rejects_bool_for_numeric_and_int_fields() -> None:
    with pytest.raises(TypeError):
        ElevatorPreferences.create(reluctance=True)
    with pytest.raises(TypeError):
        ElevatorPreferences.create(board_cost_seconds=True)
    with pytest.raises(TypeError):
        ElevatorPreferences.create(board_slack_seconds=False)
    with pytest.raises(TypeError):
        ElevatorPreferences.create(hop_time_seconds=True)


# ---------------------------------------------------------------------------
# Preferences container
# ---------------------------------------------------------------------------


def test_preferences_create_partial_overrides_keep_other_defaults() -> None:
    walk = WalkPreferences.create(speed=1.5)
    p = Preferences.create(walk=walk)
    assert p.walk is walk
    assert p.wheelchair == WheelchairPreferences.default()
    assert p.elevator == ElevatorPreferences.default()


def test_preferences_create_all_defaults_equals_default_factory() -> None:
    assert Preferences.create() == Preferences.default()


# ---------------------------------------------------------------------------
# Hostile ambient decimal context isolation (AC-12, CRIT-007)
# ---------------------------------------------------------------------------


def _run_under_hostile_context(body: Any) -> None:
    """Run ``body`` (a zero-arg callable) under a maximally hostile decimal
    context.

    On exit the original thread-local context is restored. Inside, asserts
    that the body's internal ``localcontext`` block did not leak: the
    thread-local context after the body is bit-for-bit the hostile context
    we installed.
    """
    original = decimal.getcontext().copy()
    hostile = decimal.Context(
        prec=1,
        rounding=decimal.ROUND_DOWN,
        Emin=-1,
        Emax=1,
        clamp=1,
        capitals=1,
    )
    for trap in (
        decimal.InvalidOperation,
        decimal.DivisionByZero,
        decimal.Overflow,
        decimal.Underflow,
        decimal.Subnormal,
        decimal.Clamped,
        decimal.Inexact,
        decimal.Rounded,
    ):
        hostile.traps[trap] = True
    for flag in (
        decimal.Rounded,
        decimal.Inexact,
        decimal.Overflow,
        decimal.Underflow,
        decimal.Subnormal,
    ):
        hostile.flags[flag] = True
    decimal.setcontext(hostile)
    try:
        body()
        # The body's internal ``localcontext`` block must not leak. The
        # thread-local context after the body is unchanged from ``hostile``.
        current = decimal.getcontext()
        assert current.prec == hostile.prec
        assert current.rounding == hostile.rounding
        assert current.Emin == hostile.Emin
        assert current.Emax == hostile.Emax
        assert current.clamp == hostile.clamp
        assert current.capitals == hostile.capitals
        assert dict(current.flags) == dict(hostile.flags)
        assert dict(current.traps) == dict(hostile.traps)
    finally:
        decimal.setcontext(original)


def test_create_speed_unaffected_by_hostile_context() -> None:
    expected = WalkPreferences.create(speed=1.33).speed

    def body() -> None:
        p = WalkPreferences.create(speed=1.33)
        assert p.speed == expected
        # A prec=1 + ROUND_DOWN ambient context would yield 1.0 or 0.0 if the
        # implementation failed to enter the private context; this assertion
        # catches that regression.
        assert p.speed == 1.33

    _run_under_hostile_context(body)


def test_create_reluctance_unaffected_by_hostile_context() -> None:
    def body() -> None:
        p = WalkPreferences.create(reluctance=1.999)
        # roundTo2Decimals(1.999) = 2.0 (HALF_UP)
        assert p.reluctance == 2.0

    _run_under_hostile_context(body)


def test_create_max_slope_unaffected_by_hostile_context() -> None:
    def body() -> None:
        p = WheelchairPreferences.create(max_slope=0.0835)
        # roundTo3Decimals(0.0835) = 0.084 (HALF_UP)
        assert p.max_slope == 0.084

    _run_under_hostile_context(body)


def test_decimal_context_template_is_immutable() -> None:
    """The module-level template is copied per call; mutations inside the
    ``localcontext`` block do not leak back to the template."""
    template_prec = _preferences._OTP_DECIMAL_CONTEXT.prec
    with decimal.localcontext(_preferences._OTP_DECIMAL_CONTEXT) as ctx:
        ctx.prec = 1
        ctx.rounding = decimal.ROUND_DOWN
        # The template is unaffected.
        assert _preferences._OTP_DECIMAL_CONTEXT.prec == template_prec
    # And the next call still produces the correct result.
    assert _preferences._round_half_up(0.125, 2) == 0.13


def test_round_half_up_does_not_alias_context() -> None:
    """external-runtime: the helper uses ``localcontext`` (a copy), never
    mutates the template or the ambient thread-local context."""
    before = decimal.getcontext().copy()
    _preferences._round_half_up(1.23456, 2)
    after = decimal.getcontext()
    assert after.prec == before.prec
    assert after.rounding == before.rounding
    assert after.Emin == before.Emin
    assert after.Emax == before.Emax
    assert after.clamp == before.clamp


# ---------------------------------------------------------------------------
# HALF_UP boundary tests (AC-12)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "value,digits,expected",
    [
        # 2 decimals — HALF_UP rounds 0.125 to 0.13 (banker's would give 0.12)
        (0.125, 2, 0.13),
        # 0.135 -> 0.14
        (0.135, 2, 0.14),
        # 0.145 -> 0.15 (Decimal(str(0.145)) is exactly 0.145)
        (0.145, 2, 0.15),
        # 0.155 -> 0.16
        (0.155, 2, 0.16),
        # 1 decimal
        (0.25, 1, 0.3),
        (0.35, 1, 0.4),
        (2.5, 1, 2.5),
        (2.05, 1, 2.1),
        (2.15, 1, 2.2),
        # 0 decimals
        (0.5, 0, 1.0),
        (1.5, 0, 2.0),
        (2.5, 0, 3.0),
        (-0.5, 0, -1.0),
        (-1.5, 0, -2.0),
        (-2.5, 0, -3.0),
        # 3 decimals
        (0.1235, 3, 0.124),
        (0.0005, 3, 0.001),
    ],
)
def test_round_half_up_at_half_boundaries(
    value: float, digits: int, expected: float
) -> None:
    assert _preferences._round_half_up(value, digits) == expected


def test_round_half_up_canonicalizes_signed_zero() -> None:
    """Finite zero output is canonicalized to positive ``0.0`` matching
    ``BigDecimal.valueOf(...).doubleValue()``."""
    assert _preferences._round_half_up(-0.0, 2) == 0.0
    assert math.copysign(1.0, _preferences._round_half_up(-0.0, 2)) == 1.0
    assert _preferences._round_half_up(0.0, 2) == 0.0
    # Small negative that rounds to zero
    assert _preferences._round_half_up(-0.001, 2) == 0.0
    assert math.copysign(1.0, _preferences._round_half_up(-0.001, 2)) == 1.0


def test_round_half_up_handles_subnormals() -> None:
    """Subnormals are rounded by the decimal context (precision 1100)."""
    smallest_subnormal = sys.float_info.min * sys.float_info.epsilon  # ~5e-324
    assert _preferences._round_half_up(smallest_subnormal, 2) == 0.0
    # 5e-320 rounds to 0.0 at 2 decimals
    assert _preferences._round_half_up(5e-320, 2) == 0.0


def test_round_half_up_passes_nan_and_infinities_unchanged() -> None:
    """Rounding helper returns non-finite values unchanged (per §4 matrix)."""
    nan = float("nan")
    assert math.isnan(_preferences._round_half_up(nan, 2))
    assert _preferences._round_half_up(float("inf"), 2) == float("inf")
    assert _preferences._round_half_up(float("-inf"), 2) == float("-inf")


def test_round_half_up_handles_maximum_finite_values() -> None:
    """Maximum finite floats round-trip cleanly under precision 1100."""
    max_float = sys.float_info.max
    assert _preferences._round_half_up(max_float, 0) == max_float
    assert _preferences._round_half_up(max_float, 2) == max_float
    assert _preferences._round_half_up(-max_float, 0) == -max_float


# ---------------------------------------------------------------------------
# Special-value traversal matrix (§4): normalizer-level vector coverage
# ---------------------------------------------------------------------------


@pytest.mark.contract("C101", "C104")
def test_reluctance_matrix() -> None:
    norm = _preferences._normalize_reluctance
    # NaN passes through
    assert math.isnan(norm(float("nan")))
    # infinities rejected
    with pytest.raises(ValueError):
        norm(float("inf"))
    with pytest.raises(ValueError):
        norm(float("-inf"))
    # range
    with pytest.raises(ValueError):
        norm(-0.001)
    # max float accepted
    assert norm(sys.float_info.max) == sys.float_info.max
    # magnitude bands
    assert norm(0.0) == 0.0
    assert norm(1.999) == 2.0
    assert norm(2.0) == 2.0
    assert norm(9.95) == 10.0
    assert norm(10.0) == 10.0
    assert norm(10.5) == 11.0


@pytest.mark.contract("C102")
def test_speed_matrix() -> None:
    norm = _preferences._normalize_speed
    # NaN passes through
    assert math.isnan(norm(float("nan")))
    # negative rejected (also -inf)
    with pytest.raises(ValueError):
        norm(-0.001)
    with pytest.raises(ValueError):
        norm(float("-inf"))
    # supersonic rejected (also +inf, since inf > 340)
    with pytest.raises(ValueError):
        norm(340.0001)
    with pytest.raises(ValueError):
        norm(float("inf"))
    # clamp
    assert norm(0.0) == 0.1
    assert norm(0.099) == 0.1
    assert norm(0.1) == 0.1
    # bands
    assert norm(1.999) == 2.0
    assert norm(2.0) == 2.0
    assert norm(9.95) == 10.0
    assert norm(10.0) == 10.0
    assert norm(11.5) == 12.0
    assert norm(340.0) == 340.0


@pytest.mark.contract("C103", "C105")
def test_ratio_matrix() -> None:
    norm = _preferences._normalize_ratio
    # NaN passes through
    assert math.isnan(norm(float("nan")))
    # infinities rejected
    with pytest.raises(ValueError):
        norm(float("inf"))
    with pytest.raises(ValueError):
        norm(float("-inf"))
    # range after rounding
    assert norm(0.0) == 0.0
    assert norm(1.0) == 1.0
    assert norm(0.9996) == 1.0  # rounds to 1.0
    with pytest.raises(ValueError):
        norm(1.0005)  # rounds to 1.001, out of range
    # -0.0001 rounds to -0.000 -> canonical 0.0 (covered separately); a
    # clearly-negative value is rejected.


def test_ratio_negative_rounds_to_zero_in_range() -> None:
    """-0.0001 rounds to -0.000 -> canonical 0.0; this is in range."""
    assert _preferences._normalize_ratio(-0.0001) == 0.0


def test_ratio_clearly_negative_rejected() -> None:
    with pytest.raises(ValueError):
        _preferences._normalize_ratio(-0.001)


# ---------------------------------------------------------------------------
# Java narrowing helpers (AC-13)
# ---------------------------------------------------------------------------


def test_java_double_to_long_nan_returns_zero() -> None:
    assert _preferences.java_double_to_long(float("nan")) == 0


def test_java_double_to_long_infinity_saturates() -> None:
    assert _preferences.java_double_to_long(float("inf")) == _LONG_MAX
    assert _preferences.java_double_to_long(float("-inf")) == _LONG_MIN


def test_java_double_to_long_upper_boundary_uses_two_pow_63() -> None:
    """Per §4: upper comparison uses ``2**63``, not a rounded float spelling
    of the maximum integer."""
    # value == float(2**63) -> saturate to LONG_MAX
    upper = float(2**63)
    assert _preferences.java_double_to_long(upper) == _LONG_MAX
    # Largest representable float < 2**63 truncates normally.
    just_below = math.nextafter(upper, 0.0)
    assert _preferences.java_double_to_long(just_below) == int(just_below)
    # That truncation lands inside the long range.
    assert _LONG_MIN <= _preferences.java_double_to_long(just_below) <= _LONG_MAX


def test_java_double_to_long_lower_boundary_uses_minus_two_pow_63() -> None:
    lower = float(-(2**63))
    assert _preferences.java_double_to_long(lower) == _LONG_MIN
    just_above = math.nextafter(lower, 0.0)
    assert _preferences.java_double_to_long(just_above) == int(just_above)


def test_java_double_to_long_truncates_toward_zero() -> None:
    assert _preferences.java_double_to_long(2.7) == 2
    assert _preferences.java_double_to_long(-2.7) == -2
    assert _preferences.java_double_to_long(0.0) == 0
    assert _preferences.java_double_to_long(-0.0) == 0
    assert _preferences.java_double_to_long(1.0e18) == 1_000_000_000_000_000_000


def test_java_double_to_int_nan_returns_zero() -> None:
    assert _preferences.java_double_to_int(float("nan")) == 0


def test_java_double_to_int_infinity_saturates() -> None:
    assert _preferences.java_double_to_int(float("inf")) == _INT_MAX
    assert _preferences.java_double_to_int(float("-inf")) == _INT_MIN


def test_java_double_to_int_upper_boundary_uses_two_pow_31() -> None:
    upper = float(2**31)
    assert _preferences.java_double_to_int(upper) == _INT_MAX
    just_below = math.nextafter(upper, 0.0)
    assert _preferences.java_double_to_int(just_below) == int(just_below)
    assert _INT_MIN <= _preferences.java_double_to_int(just_below) <= _INT_MAX


def test_java_double_to_int_lower_boundary_uses_minus_two_pow_31() -> None:
    lower = float(-(2**31))
    assert _preferences.java_double_to_int(lower) == _INT_MIN
    just_above = math.nextafter(lower, 0.0)
    assert _preferences.java_double_to_int(just_above) == int(just_above)


def test_java_double_to_int_truncates_toward_zero() -> None:
    assert _preferences.java_double_to_int(2.7) == 2
    assert _preferences.java_double_to_int(-2.7) == -2
    assert _preferences.java_double_to_int(1_000_000.5) == 1_000_000
    assert _preferences.java_double_to_int(-1_000_000.5) == -1_000_000


# ---------------------------------------------------------------------------
# java_math_round (AC-13, INV-003)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "value,expected",
    [
        (0.5, 1),
        (1.5, 2),
        (2.5, 3),
        (-0.5, 0),
        (-1.5, -1),
        (-2.5, -2),
        (0.4, 0),
        (0.6, 1),
        (-0.4, 0),
        (-0.6, -1),
        (3.0, 3),
        (-3.0, -3),
    ],
)
def test_java_math_round_rounds_half_up(value: float, expected: int) -> None:
    assert _preferences.java_math_round(value) == expected


def test_java_math_round_returns_zero_for_nan() -> None:
    assert _preferences.java_math_round(float("nan")) == 0


def test_java_math_round_saturates_at_infinities() -> None:
    assert _preferences.java_math_round(float("inf")) == _LONG_MAX
    assert _preferences.java_math_round(float("-inf")) == _LONG_MIN


def test_java_math_round_matches_java_not_python_round() -> None:
    """Built-in ``round()`` is banker's rounding; ``java_math_round`` is
    ``floor(x + 0.5)``. They differ at .5 for both signs."""
    # round(0.5) == 0 (banker's), java_math_round(0.5) == 1
    assert round(0.5) == 0
    assert _preferences.java_math_round(0.5) == 1
    # round(2.5) == 2 (banker's), java_math_round(2.5) == 3
    assert round(2.5) == 2
    assert _preferences.java_math_round(2.5) == 3
    # round(-1.5) == -2 (banker's), java_math_round(-1.5) == -1
    assert round(-1.5) == -2
    assert _preferences.java_math_round(-1.5) == -1


def test_java_math_round_saturates_at_upper_long_boundary() -> None:
    """floor(2**63 + 0.5) is itself >= 2**63, so it narrows to LONG_MAX."""
    upper = float(2**63)
    assert _preferences.java_math_round(upper) == _LONG_MAX


# ---------------------------------------------------------------------------
# cross-step-contract: helpers are pure functions (INV-003)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "func,inputs",
    [
        (_preferences.java_double_to_long, (2.7, -2.7, 0.5)),
        (_preferences.java_double_to_int, (2.7, -2.7, 100.9)),
        (_preferences.java_math_round, (0.5, 2.5, -1.5)),
    ],
)
def test_numeric_helpers_are_pure_idempotent(
    func: Any, inputs: tuple[float, ...]
) -> None:
    """Pure-function smoke: calling twice with the same input yields the same
    output, and ambient decimal context mutations do not bleed across calls."""
    first = [func(a) for a in inputs]
    second = [func(a) for a in inputs]
    assert first == second


def test_round_half_up_is_pure_idempotent() -> None:
    """The rounding helper produces identical output across repeated calls
    and does not leak ambient context mutations."""
    args = [(0.125, 2), (1.999, 2), (0.5, 0), (-0.001, 2)]
    first = [_preferences._round_half_up(*a) for a in args]
    second = [_preferences._round_half_up(*a) for a in args]
    assert first == second


def test_normalizers_are_pure_idempotent() -> None:
    """The three ``Units`` normalizers are pure; repeated calls produce
    identical output (they depend on the private decimal context, which is
    copied per call)."""
    rel_args = [1.5, 25.5, sys.float_info.max, 1.999]
    rel_first = [_preferences._normalize_reluctance(a) for a in rel_args]
    rel_second = [_preferences._normalize_reluctance(a) for a in rel_args]
    assert rel_first == rel_second

    speed_args = [1.4, 11.5, 0.05, 9.95]
    speed_first = [_preferences._normalize_speed(a) for a in speed_args]
    speed_second = [_preferences._normalize_speed(a) for a in speed_args]
    assert speed_first == speed_second

    ratio_args = [0.5, 0.9996, 0.083]
    ratio_first = [_preferences._normalize_ratio(a) for a in ratio_args]
    ratio_second = [_preferences._normalize_ratio(a) for a in ratio_args]
    assert ratio_first == ratio_second


def test_preference_helpers_do_not_touch_global_state() -> None:
    """cross-step-contract: the helper API is stateless. State on
    ``decimal.getcontext()`` and ``sys`` must be unchanged across a
    representative call."""
    ctx_before = decimal.getcontext().copy()
    modules_before = set(sys.modules.keys())
    _preferences._round_half_up(1.999, 2)
    _preferences.java_double_to_long(2.5)
    _preferences.java_math_round(2.5)
    WalkPreferences.create(speed=1.4)
    assert decimal.getcontext().prec == ctx_before.prec
    assert decimal.getcontext().rounding == ctx_before.rounding
    assert set(sys.modules.keys()) == modules_before


# ---------------------------------------------------------------------------
# Cross-check: preferences re-exported through package __init__ (AC-2)
# ---------------------------------------------------------------------------


def test_preferences_classes_re_exported_from_init() -> None:
    import pathways_router

    for name in (
        "WalkPreferences",
        "WheelchairPreferences",
        "ElevatorAccessibilityPreferences",
        "ElevatorPreferences",
        "Preferences",
    ):
        assert name in pathways_router.__all__
        assert hasattr(pathways_router, name)
