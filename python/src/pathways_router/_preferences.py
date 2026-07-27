"""Public preference values, the context-independent OTP ``Units``
normalizers, and the exact Java narrowing helpers.

The five preference classes are public, frozen, slotted dataclasses with
``init=False``. Only their named classmethods construct instances; direct
dataclass construction raises :class:`TypeError`. ``None`` always means "use
the raw OTP default," never "normalize this field." Each explicit numeric
override rejects ``bool``, converts ``int``/``Decimal`` once to binary64,
and applies the pinned OTP ``Units`` normalizer for that field.
``ElevatorAccessibilityPreferences.only_consider_accessible`` inverts the
rule: it accepts ``bool`` and rejects ``int``.

Decimal rounding is confined to this module and runs under a copied private
:class:`decimal.Context` template, so hostile ambient thread-local state
cannot change results and is restored exactly after each call. Cost-path
arithmetic in later steps uses Python ``float`` (binary64) and integer
milliseconds via the Java narrowing helpers exported here.

Architecture §4 "Preferences contract" and "Numeric compatibility matrix"
are the authority.
"""

from __future__ import annotations

import math
import sys
from collections.abc import Callable
from dataclasses import dataclass
from decimal import (
    ROUND_HALF_UP,
    Context,
    Decimal,
    localcontext,
)
from typing import Any

__all__ = [
    "ElevatorAccessibilityPreferences",
    "ElevatorPreferences",
    "Preferences",
    "WalkPreferences",
    "WheelchairPreferences",
]

# ---------------------------------------------------------------------------
# Private decimal context (CRIT-007, INV-003)
# ---------------------------------------------------------------------------

#: Immutable template copied per rounding call via :func:`localcontext`.
#: Precision is generous (1100) so any finite binary64 coefficient quantizes
#: without rounding error; exponent limits and clamp match the §4 contract;
#: no caller-controlled traps are set.
_OTP_DECIMAL_CONTEXT = Context(
    prec=1100,
    rounding=ROUND_HALF_UP,
    Emin=-999999,
    Emax=999999,
    clamp=0,
    traps=[],
)

#: Pre-constructed quantums for the supported decimal-place counts. Built at
#: module load (under the default context) so per-call rounding never has to
#: construct or scale them under a hostile ambient thread-local context.
_QUANTUMS: tuple[Decimal, Decimal, Decimal, Decimal] = (
    Decimal("1"),
    Decimal("0.1"),
    Decimal("0.01"),
    Decimal("0.001"),
)

#: ``Double.MAX_VALUE`` — upper bound for ``Units.reluctance``.
_MAX_FLOAT: float = sys.float_info.max

#: ``Units.ONE_MACH`` — upper bound for ``Units.speed``.
_ONE_MACH: float = 340.0


# ---------------------------------------------------------------------------
# Type-coercion helpers
# ---------------------------------------------------------------------------


def _coerce_numeric(value: int | float | Decimal) -> float:
    """Reject ``bool`` and convert ``int``/``Decimal`` once to binary64.

    ``bool`` subclasses ``int`` in Python and is rejected *first* on every
    numeric path (§4). ``float`` is already binary64 and is returned as-is.
    """
    if isinstance(value, bool):
        raise TypeError(
            f"expected int, float, or Decimal; got bool: {value!r}"
        )
    if isinstance(value, float):
        return value
    if isinstance(value, int):
        return float(value)
    if isinstance(value, Decimal):
        return float(value)
    raise TypeError(
        f"expected int, float, or Decimal; got {type(value).__name__}"
    )


def _coerce_int(value: int) -> int:
    """Reject ``bool`` (and every non-``int`` type); return the int unchanged."""
    if isinstance(value, bool):
        raise TypeError(f"expected int, got bool: {value!r}")
    if isinstance(value, int):
        return value
    raise TypeError(f"expected int; got {type(value).__name__}")


def _resolve_numeric(
    value: int | float | Decimal | None,
    raw_default: float,
    normalizer: Callable[[float], float],
) -> float:
    """Return the raw default for ``None`` or apply ``normalizer`` to the
    coerced binary64 form of an explicit override."""
    if value is None:
        return raw_default
    return normalizer(_coerce_numeric(value))


def _resolve_int(
    value: int | None,
    raw_default: int,
    validator: Callable[[int], int],
) -> int:
    if value is None:
        return raw_default
    return validator(_coerce_int(value))


# ---------------------------------------------------------------------------
# Integer range validators (no ``Units`` application)
# ---------------------------------------------------------------------------

_INT32_MAX: int = 2_147_483_647
_INT64_MAX: int = 9_223_372_036_854_775_807


def _validate_int32_cost(value: int) -> int:
    """Require a non-boolean integer in ``[0, INT32_MAX]``."""
    if value < 0 or value > _INT32_MAX:
        raise ValueError(
            f"cost must be in [0, {_INT32_MAX}]: {value!r}"
        )
    return value


def _validate_int64_duration(value: int) -> int:
    """Require a non-boolean integer in ``[0, INT64_MAX]``."""
    if value < 0 or value > _INT64_MAX:
        raise ValueError(
            f"duration must be in [0, {_INT64_MAX}]: {value!r}"
        )
    return value


# ---------------------------------------------------------------------------
# Private rounding helper (§4 "rounding helper" matrix row)
# ---------------------------------------------------------------------------


def _round_half_up(value: float, digits: int) -> float:
    """Round ``value`` to ``digits`` decimals using ROUND_HALF_UP.

    NaN and infinities are returned unchanged (§4 "rounding helper" row).
    Finite zero output is canonicalized to positive ``0.0``, matching
    ``BigDecimal.valueOf(...).doubleValue()``. Operates inside a copied
    private :class:`decimal.Context`; the ambient thread-local context does
    not participate and is not mutated.
    """
    if math.isnan(value) or math.isinf(value):
        return value
    quantum = _QUANTUMS[digits]
    with localcontext(_OTP_DECIMAL_CONTEXT):
        rounded = Decimal(str(value)).quantize(quantum, rounding=ROUND_HALF_UP)
    result = float(rounded)
    if result == 0.0:
        # Canonicalize -0.0 to +0.0 (BigDecimal.valueOf(-0.0).doubleValue()
        # produces +0.0 because BigDecimal cannot represent signed zero).
        return 0.0
    return result


# ---------------------------------------------------------------------------
# Pinned OTP ``Units`` normalizers (§4 normalizer matrix)
# ---------------------------------------------------------------------------


def _normalized_factor(value: float) -> float:
    """OTP ``Units.normalizedFactor`` magnitude-band rounding.

    Selects the number of decimals by the absolute magnitude of the value:
    2 decimals for ``abs < 2``, 1 decimal for ``abs < 10``, 0 decimals
    otherwise. Called after range validation by the higher-level normalizers.
    """
    absolute = abs(value)
    if absolute < 2.0:
        return _round_half_up(value, 2)
    if absolute < 10.0:
        return _round_half_up(value, 1)
    return _round_half_up(value, 0)


def _normalize_reluctance(value: float) -> float:
    """OTP ``Units.reluctance``.

    - NaN is returned as NaN (Java's ``requireInRange`` comparisons are all
      false for NaN).
    - ±Infinity fail the range check.
    - Finite values must be in ``[0.0, Double.MAX_VALUE]``; the magnitude
      band then decides 2/1/0 decimals.
    """
    if math.isnan(value):
        return value
    if math.isinf(value) or value < 0.0 or value > _MAX_FLOAT:
        raise ValueError(
            f"reluctance must be in [0.0, {_MAX_FLOAT}]: {value!r}"
        )
    return _normalized_factor(value)


def _normalize_speed(value: float) -> float:
    """OTP ``Units.speed``.

    - NaN is returned as NaN (passes every comparison).
    - Negative values (including ``-Infinity``) raise.
    - ``[0, 0.1)`` clamps to ``0.1``.
    - ``[0.1, 2)`` rounds to 2 decimals; ``[2, 10)`` to 1 decimal;
      ``[10, ONE_MACH]`` to 0 decimals.
    - Values strictly greater than ``ONE_MACH`` (including ``+Infinity``)
      raise.
    """
    if math.isnan(value):
        return value
    if value < 0.0:
        raise ValueError(f"speed must be non-negative: {value!r}")
    if value < 0.1:
        return 0.1
    if value < 2.0:
        return _round_half_up(value, 2)
    if value < 10.0:
        return _round_half_up(value, 1)
    if value > _ONE_MACH:
        raise ValueError(
            f"speed exceeds 1 Mach ({_ONE_MACH} m/s): {value!r}"
        )
    return _round_half_up(value, 0)


def _normalize_ratio(value: float) -> float:
    """OTP ``Units.ratio``: round to 3 decimals, then require ``[0.0, 1.0]``.

    - NaN rounds to NaN and passes the range check.
    - ±Infinity round to ±Infinity and fail the range check.
    - Finite values out of ``[0.0, 1.0]`` after rounding raise.
    """
    rounded = _round_half_up(value, 3)
    if math.isnan(rounded):
        return rounded
    if math.isinf(rounded) or rounded < 0.0 or rounded > 1.0:
        raise ValueError(
            f"ratio must be in [0.0, 1.0] after rounding: {value!r}"
        )
    return rounded


# ---------------------------------------------------------------------------
# Java narrowing helpers (§4 JLS narrowing table; used by steps 8 and 10)
# ---------------------------------------------------------------------------

#: ``Long.MAX_VALUE`` (``2**63 - 1``).
_LONG_MAX: int = 9_223_372_036_854_775_807
#: ``Long.MIN_VALUE`` (``-2**63``).
_LONG_MIN: int = -9_223_372_036_854_775_808
#: ``Integer.MAX_VALUE`` (``2**31 - 1``).
_INT_MAX_NARROW: int = 2_147_483_647
#: ``Integer.MIN_VALUE`` (``-2**31``).
_INT_MIN_NARROW: int = -2_147_483_648

#: Boundary for the long upper comparison. ``float(2**63)`` is the binary64
#: spelling OTP's comparison actually uses — *not* ``float(_LONG_MAX)``
#: (which is identical in binary64 but conceptually wrong).
_LONG_UPPER_BOUND: float = float(2**63)
_LONG_LOWER_BOUND: float = float(-(2**63))
_INT_UPPER_BOUND: float = float(2**31)
_INT_LOWER_BOUND: float = float(-(2**31))


def java_double_to_long(value: float) -> int:
    """JLS 5.1.3 narrowing ``double`` → ``long``.

    - NaN → ``0``.
    - Values at or below ``-2**63`` → ``Long.MIN_VALUE``.
    - Values at or above ``+2**63`` → ``Long.MAX_VALUE``.
    - Finite in-range values truncate toward zero.

    Boundary comparisons use ``2**63`` rather than ``Long.MAX_VALUE`` so the
    exact binary64 boundary matches OTP's compiled comparison.
    """
    if math.isnan(value):
        return 0
    if value >= _LONG_UPPER_BOUND:
        return _LONG_MAX
    if value <= _LONG_LOWER_BOUND:
        return _LONG_MIN
    return math.trunc(value)


def java_double_to_int(value: float) -> int:
    """JLS 5.1.3 narrowing ``double`` → ``int``.

    - NaN → ``0``.
    - Values at or below ``-2**31`` → ``Integer.MIN_VALUE``.
    - Values at or above ``+2**31`` → ``Integer.MAX_VALUE``.
    - Finite in-range values truncate toward zero.
    """
    if math.isnan(value):
        return 0
    if value >= _INT_UPPER_BOUND:
        return _INT_MAX_NARROW
    if value <= _INT_LOWER_BOUND:
        return _INT_MIN_NARROW
    return math.trunc(value)


def java_math_round(value: float) -> int:
    """``java.lang.Math.round(double)``.

    Defined as ``java_double_to_long(math.floor(value + 0.5))`` with NaN
    mapping to ``0``. This is *not* Python's built-in :func:`round`, which
    uses banker's rounding: ``round(0.5) == 0`` where this returns ``1``.

    Used at the fixed call site for corrected C108: the public itinerary
    generalized cost is ``(java_math_round(last_weight * 100) + 50) // 100``.
    """
    if math.isnan(value):
        return 0
    if math.isinf(value):
        # ``math.floor(inf + 0.5)`` would OverflowError; saturate directly
        # via the narrowing helper, which matches ``Math.round``'s contract.
        return java_double_to_long(value)
    return java_double_to_long(math.floor(value + 0.5))


# ---------------------------------------------------------------------------
# Preference values
# ---------------------------------------------------------------------------


def _reject_init(self: Any, *_args: Any, **_kwargs: Any) -> None:
    """Shared ``__init__`` for ``init=False`` preference dataclasses.

    Always raises :class:`TypeError`; instances are constructed only by the
    named classmethods via ``object.__new__`` + ``object.__setattr__``.
    """
    raise TypeError(
        f"{type(self).__name__} cannot be constructed directly; "
        f"use {type(self).__name__}.default() or "
        f"{type(self).__name__}.create()."
    )


@dataclass(frozen=True, slots=True, init=False)
class WalkPreferences:
    """Walk speed, reluctance, and stairs-reluctance preferences.

    Raw OTP defaults: ``speed=1.33``, ``reluctance=2.0``,
    ``stairs_reluctance=2.0``. Explicit numeric overrides use
    ``Units.speed`` for ``speed`` and ``Units.reluctance`` for the two
    reluctance fields.
    """

    speed: float
    reluctance: float
    stairs_reluctance: float

    __init__ = _reject_init

    @classmethod
    def default(cls) -> WalkPreferences:
        obj = object.__new__(cls)
        object.__setattr__(obj, "speed", 1.33)
        object.__setattr__(obj, "reluctance", 2.0)
        object.__setattr__(obj, "stairs_reluctance", 2.0)
        return obj

    @classmethod
    def create(
        cls,
        *,
        speed: int | float | Decimal | None = None,
        reluctance: int | float | Decimal | None = None,
        stairs_reluctance: int | float | Decimal | None = None,
    ) -> WalkPreferences:
        obj = object.__new__(cls)
        object.__setattr__(
            obj, "speed", _resolve_numeric(speed, 1.33, _normalize_speed)
        )
        object.__setattr__(
            obj, "reluctance", _resolve_numeric(reluctance, 2.0, _normalize_reluctance)
        )
        object.__setattr__(
            obj,
            "stairs_reluctance",
            _resolve_numeric(stairs_reluctance, 2.0, _normalize_reluctance),
        )
        return obj


@dataclass(frozen=True, slots=True, init=False)
class ElevatorAccessibilityPreferences:
    """The three C82 ``ElevatorHopEdge`` wheelchair-gate values.

    Raw OTP defaults: ``only_consider_accessible=False``,
    ``unknown_cost=20``, ``inaccessible_cost=3600``.
    ``only_consider_accessible`` is the sole ``bool``-typed public
    preference: it accepts ``bool`` and rejects ``int``, inverting the rule
    every numeric field uses. The two cost fields are non-boolean integers
    in ``[0, 2_147_483_647]`` and bypass ``Units`` entirely.
    """

    only_consider_accessible: bool
    unknown_cost: int
    inaccessible_cost: int

    __init__ = _reject_init

    @classmethod
    def default(cls) -> ElevatorAccessibilityPreferences:
        obj = object.__new__(cls)
        object.__setattr__(obj, "only_consider_accessible", False)
        object.__setattr__(obj, "unknown_cost", 20)
        object.__setattr__(obj, "inaccessible_cost", 3600)
        return obj

    @classmethod
    def create(
        cls,
        *,
        only_consider_accessible: bool | None = None,
        unknown_cost: int | None = None,
        inaccessible_cost: int | None = None,
    ) -> ElevatorAccessibilityPreferences:
        obj = object.__new__(cls)
        if only_consider_accessible is None:
            object.__setattr__(obj, "only_consider_accessible", False)
        else:
            if not isinstance(only_consider_accessible, bool):
                raise TypeError(
                    "only_consider_accessible must be a bool; got "
                    f"{type(only_consider_accessible).__name__}: "
                    f"{only_consider_accessible!r}"
                )
            object.__setattr__(
                obj, "only_consider_accessible", only_consider_accessible
            )
        object.__setattr__(
            obj, "unknown_cost", _resolve_int(unknown_cost, 20, _validate_int32_cost)
        )
        object.__setattr__(
            obj,
            "inaccessible_cost",
            _resolve_int(inaccessible_cost, 3600, _validate_int32_cost),
        )
        return obj


@dataclass(frozen=True, slots=True, init=False)
class WheelchairPreferences:
    """Wheelchair routing preferences and the nested elevator gate.

    Raw OTP defaults: ``inaccessible_street_reluctance=25.0``,
    ``max_slope=0.083``, ``slope_exceeded_reluctance=1.0``,
    ``stairs_reluctance=100.0``, ``elevator`` =
    ``ElevatorAccessibilityPreferences.default()``. Numeric overrides use
    ``Units.reluctance`` for the three reluctance fields and ``Units.ratio``
    for ``max_slope``.
    """

    inaccessible_street_reluctance: float
    max_slope: float
    slope_exceeded_reluctance: float
    stairs_reluctance: float
    elevator: ElevatorAccessibilityPreferences

    __init__ = _reject_init

    @classmethod
    def default(cls) -> WheelchairPreferences:
        obj = object.__new__(cls)
        object.__setattr__(obj, "inaccessible_street_reluctance", 25.0)
        object.__setattr__(obj, "max_slope", 0.083)
        object.__setattr__(obj, "slope_exceeded_reluctance", 1.0)
        object.__setattr__(obj, "stairs_reluctance", 100.0)
        object.__setattr__(obj, "elevator", ElevatorAccessibilityPreferences.default())
        return obj

    @classmethod
    def create(
        cls,
        *,
        inaccessible_street_reluctance: int | float | Decimal | None = None,
        max_slope: int | float | Decimal | None = None,
        slope_exceeded_reluctance: int | float | Decimal | None = None,
        stairs_reluctance: int | float | Decimal | None = None,
        elevator: ElevatorAccessibilityPreferences | None = None,
    ) -> WheelchairPreferences:
        obj = object.__new__(cls)
        object.__setattr__(
            obj,
            "inaccessible_street_reluctance",
            _resolve_numeric(
                inaccessible_street_reluctance, 25.0, _normalize_reluctance
            ),
        )
        object.__setattr__(
            obj, "max_slope", _resolve_numeric(max_slope, 0.083, _normalize_ratio)
        )
        object.__setattr__(
            obj,
            "slope_exceeded_reluctance",
            _resolve_numeric(slope_exceeded_reluctance, 1.0, _normalize_reluctance),
        )
        object.__setattr__(
            obj,
            "stairs_reluctance",
            _resolve_numeric(stairs_reluctance, 100.0, _normalize_reluctance),
        )
        object.__setattr__(
            obj,
            "elevator",
            (
                elevator
                if elevator is not None
                else ElevatorAccessibilityPreferences.default()
            ),
        )
        return obj


@dataclass(frozen=True, slots=True, init=False)
class ElevatorPreferences:
    """Elevator board/slack/hop and reluctance preferences.

    Raw OTP defaults: ``board_cost_seconds=15``, ``board_slack_seconds=90``,
    ``hop_time_seconds=20``, ``reluctance=2.0``. ``board_cost_seconds`` is a
    non-boolean integer in ``[0, 2_147_483_647]``; slack and hop seconds are
    non-boolean integers in ``[0, 9_223_372_036_854_775_807]``. ``reluctance``
    uses ``Units.reluctance``.
    """

    board_cost_seconds: int
    board_slack_seconds: int
    hop_time_seconds: int
    reluctance: float

    __init__ = _reject_init

    @classmethod
    def default(cls) -> ElevatorPreferences:
        obj = object.__new__(cls)
        object.__setattr__(obj, "board_cost_seconds", 15)
        object.__setattr__(obj, "board_slack_seconds", 90)
        object.__setattr__(obj, "hop_time_seconds", 20)
        object.__setattr__(obj, "reluctance", 2.0)
        return obj

    @classmethod
    def create(
        cls,
        *,
        board_cost_seconds: int | None = None,
        board_slack_seconds: int | None = None,
        hop_time_seconds: int | None = None,
        reluctance: int | float | Decimal | None = None,
    ) -> ElevatorPreferences:
        obj = object.__new__(cls)
        object.__setattr__(
            obj,
            "board_cost_seconds",
            _resolve_int(board_cost_seconds, 15, _validate_int32_cost),
        )
        object.__setattr__(
            obj,
            "board_slack_seconds",
            _resolve_int(board_slack_seconds, 90, _validate_int64_duration),
        )
        object.__setattr__(
            obj,
            "hop_time_seconds",
            _resolve_int(hop_time_seconds, 20, _validate_int64_duration),
        )
        object.__setattr__(
            obj, "reluctance", _resolve_numeric(reluctance, 2.0, _normalize_reluctance)
        )
        return obj


@dataclass(frozen=True, slots=True, init=False)
class Preferences:
    """Aggregate preferences container.

    Each nested value defaults to its own ``default()`` factory; an explicit
    nested value is taken verbatim (no re-normalization — nested preferences
    are already constructed through their own factories).
    """

    walk: WalkPreferences
    wheelchair: WheelchairPreferences
    elevator: ElevatorPreferences

    __init__ = _reject_init

    @classmethod
    def default(cls) -> Preferences:
        obj = object.__new__(cls)
        object.__setattr__(obj, "walk", WalkPreferences.default())
        object.__setattr__(obj, "wheelchair", WheelchairPreferences.default())
        object.__setattr__(obj, "elevator", ElevatorPreferences.default())
        return obj

    @classmethod
    def create(
        cls,
        *,
        walk: WalkPreferences | None = None,
        wheelchair: WheelchairPreferences | None = None,
        elevator: ElevatorPreferences | None = None,
    ) -> Preferences:
        obj = object.__new__(cls)
        object.__setattr__(
            obj, "walk", walk if walk is not None else WalkPreferences.default()
        )
        object.__setattr__(
            obj,
            "wheelchair",
            wheelchair if wheelchair is not None else WheelchairPreferences.default(),
        )
        object.__setattr__(
            obj,
            "elevator",
            elevator if elevator is not None else ElevatorPreferences.default(),
        )
        return obj
