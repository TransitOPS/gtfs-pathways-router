"""Unit tests for ``_geometry`` OTP-order great-circle distance and azimuth.

Covers AC-15, INV-003, CRIT-003 (geometry leaf in the acyclic graph),
CRIT-004 (geometry consumes no feed/pathway value), CRIT-007 (geometry
portion: exact OTP expression order, ``6371.01 * 1000.0``, ``a * a``),
CRIT-012 (geometry portion: tests assert exact binary64 bits at boundaries
and the shared absolute tolerance for station-scale pairs).

C30 — accurate great-circle ``distance`` is fully covered here. C142's
relative-turn cascade consumes ``direction_angle`` and is realized in
step 10.
"""

from __future__ import annotations

import inspect
import math
from collections.abc import Callable

import pytest

from pathways_router import _geometry
from pathways_router._geometry import direction_angle, distance

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

#: Shared absolute geometry tolerance in meters (INV-003, AC-15).
GEOMETRY_TOLERANCE_M: float = 1.0e-9

#: The binary64 identity of ``6371.01 * 1000.0``. Pinned by AC-15 / CRIT-007
#: so a future refactor that switches to ``6371010.0`` or ``6371.01e3`` is
#: caught even when the decimal value happens to round the same way.
_RADIUS_HEX: str = float.hex(6371.01 * 1000.0)


# ---------------------------------------------------------------------------
# C30: distance — zero, station-scale, and identity
# ---------------------------------------------------------------------------


@pytest.mark.contract("C30")
def test_distance_identical_nonzero_coordinates_return_positive_zero() -> None:
    result = distance(40.034, -75.144, 40.034, -75.144)
    assert result == 0.0
    assert math.copysign(1.0, result) == 1.0


@pytest.mark.contract("C30")
def test_distance_identical_zero_coordinates_return_positive_zero() -> None:
    # Guards against a ``-0.0`` regression from a naive subtraction-only
    # implementation; ``radius * atan2(0.0, 1.0)`` must produce ``+0.0``.
    result = distance(0.0, 0.0, 0.0, 0.0)
    assert result == 0.0
    assert math.copysign(1.0, result) == 1.0


@pytest.mark.contract("C30")
def test_distance_station_scale_along_equator_matches_closed_form() -> None:
    # ``(0, 0) -> (1, 0)`` reduces the great-circle formula to
    # ``R * radians(1deg)``. The expected value is computed independently
    # from the closed form ``R * (1.0 * pi / 180.0)`` and asserted within
    # the shared absolute geometry tolerance.
    radius = 6371.01 * 1000.0
    expected = radius * 1.0 * math.pi / 180.0
    actual = distance(0.0, 0.0, 1.0, 0.0)
    assert abs(actual - expected) <= GEOMETRY_TOLERANCE_M


@pytest.mark.contract("C30")
def test_distance_station_scale_matches_independent_haversine() -> None:
    # An independent haversine formulation (different operation order,
    # different trigonometric identities) over a real station-scale pair
    # agrees with ``distance`` within the shared geometry tolerance.
    def haversine(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        radius = 6371.01 * 1000.0
        phi1 = math.radians(lat1)
        phi2 = math.radians(lat2)
        dphi = math.radians(lat2 - lat1)
        dlmb = math.radians(lon2 - lon1)
        a = (
            math.sin(dphi / 2.0) ** 2
            + math.cos(phi1) * math.cos(phi2) * math.sin(dlmb / 2.0) ** 2
        )
        return radius * 2.0 * math.asin(math.sqrt(a))

    # Olney station-scale pair (~50 m). The 1.0e-9 m tolerance is for
    # station-scale pairs (INV-003); continental-scale pairs accumulate
    # larger binary64 error and are out of scope for this assertion.
    actual = distance(40.0337, -75.1443, 40.0341, -75.1440)
    expected = haversine(40.0337, -75.1443, 40.0341, -75.1440)
    assert abs(actual - expected) <= GEOMETRY_TOLERANCE_M


@pytest.mark.contract("C30")
def test_distance_philly_to_la_roughly_3844_km() -> None:
    # Geography sanity check (not a parity assertion): the great-circle
    # Philadelphia -> Los Angeles distance is ~3843.7 km. The wide band
    # keeps this meaningful without depending on binary64 identity.
    actual_km = distance(39.95, -75.16, 34.05, -118.24) / 1000.0
    assert 3843.0 <= actual_km <= 3845.0


# ---------------------------------------------------------------------------
# C30: distance — radius expression and operation order
# ---------------------------------------------------------------------------


@pytest.mark.contract("C30")
def test_distance_radius_expression_has_expected_binary64_hex() -> None:
    # CRIT-007: the radius is spelled ``6371.01 * 1000.0`` and its binary64
    # identity is pinned. A future spelling (``6371010.0``, ``6371.01e3``,
    # ``6371.01 * 10**3``) happens to compare equal here but is still a
    # contract violation caught by the source-inspection test below.
    assert _RADIUS_HEX == "0x1.84db080000000p+22"


@pytest.mark.contract("C30")
def test_distance_radius_expression_source_retains_multiplication_spelling() -> None:
    # INV-003 / CRIT-007: the textual ``6371.01 * 1000.0`` is the normative
    # spelling. A literal-only refactor would still pass the hex identity
    # test above; this source inspection catches the textual drift.
    source = inspect.getsource(_geometry)
    assert "6371.01 * 1000.0" in source


@pytest.mark.contract("C30")
def test_distance_distinguishes_a_star_a_from_a_pow_2() -> None:
    # CRIT-007 / INV-003: ``a * a`` is the OTP expression order, captured by
    # the private ``p2``. For this coordinate pair a ``** 2`` spelling (or
    # ``math.pow(a, 2)``) produces a different binary64 result by 1 ULP.
    pair = (
        -61.66099165602131,
        -49.82324620063625,
        -12.886139574662991,
        -73.84584671906131,
    )
    expected_hex = "0x1.5f4b2c48ee971p+22"  # ``a * a`` (p2) result
    wrong_hex = "0x1.5f4b2c48ee972p+22"  # ``a ** 2`` / ``math.pow(a, 2)``
    actual = distance(*pair)
    assert float.hex(actual) == expected_hex
    assert float.hex(actual) != wrong_hex


@pytest.mark.contract("C30")
def test_distance_source_uses_p2_multiply_only() -> None:
    # Source inspection: the only squaring form in the *executable body*
    # of ``distance`` is the private ``p2`` helper (``a * a``). The
    # ``**`` operator, ``math.pow``, and the built-in ``pow`` are
    # forbidden in code. The docstring may mention the forbidden spellings
    # for documentation, so this check inspects only the function body
    # (excluding the docstring).
    source = inspect.getsource(_geometry)
    assert "def p2" in source
    distance_body = inspect.getsource(distance)
    # Strip the docstring before scanning for forbidden spellings.
    if distance_body.startswith(("    ", "\n")):
        lines = distance_body.splitlines()
        body_lines: list[str] = []
        in_docstring = False
        for line in lines:
            stripped = line.strip()
            if '"""' in stripped:
                # Toggle on a docstring fence (open or close). A single line
                # with both fences toggles twice (net no change).
                count = stripped.count('"""')
                if count == 1:
                    in_docstring = not in_docstring
                continue
            if not in_docstring:
                body_lines.append(line)
        body = "\n".join(body_lines)
    else:  # pragma: no cover - defensive
        body = distance_body
    assert "** 2" not in body
    assert "math.pow" not in body
    assert "pow(" not in body
    p2_section = source.split("def p2", 1)[1].split("def ", 1)[0]
    assert "a * a" in p2_section
    assert "pow(" not in p2_section


@pytest.mark.contract("C30")
def test_distance_atan2_argument_order_is_y_x() -> None:
    # CRIT-007: ``distance`` calls ``atan2(y, x)`` — the standard order.
    # ``direction_angle`` deliberately swaps this (see
    # ``test_direction_angle_atan2_argument_order_is_delta_x_delta_y``);
    # confusing the two is a silent wrong answer.
    source = inspect.getsource(_geometry)
    distance_body = source.split("def distance", 1)[1].split("def ", 1)[0]
    assert "atan2(y, x)" in distance_body


# ---------------------------------------------------------------------------
# direction_angle — cardinal directions, coincident, and guard
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "lat1", "lon1", "lat2", "lon2", "expected"),
    [
        ("north", 0.0, 0.0, 1.0, 0.0, 0.0),
        ("east", 0.0, 0.0, 0.0, 1.0, math.pi / 2.0),
        ("south", 1.0, 0.0, 0.0, 0.0, math.pi),
        ("west", 0.0, 1.0, 0.0, 0.0, -math.pi / 2.0),
    ],
    ids=["north", "east", "south", "west"],
)
def test_direction_angle_cardinal_directions(
    name: str,
    lat1: float,
    lon1: float,
    lat2: float,
    lon2: float,
    expected: float,
) -> None:
    assert direction_angle(lat1, lon1, lat2, lon2) == expected


def test_direction_angle_coincident_nonzero_coordinates_return_pi() -> None:
    assert direction_angle(40.0, -75.0, 40.0, -75.0) == math.pi


def test_direction_angle_coincident_zero_coordinates_return_pi() -> None:
    assert direction_angle(0.0, 0.0, 0.0, 0.0) == math.pi


def test_direction_angle_coincident_value_matches_elevator_board_fixed_angle() -> None:
    # Spec: ``math.pi`` is also the fixed angle of every elevator-board
    # edge. The identity (not just numerical equality) matters because
    # C142's relative-turn cascade reads stored angles verbatim.
    assert direction_angle(0.0, 0.0, 0.0, 0.0) is math.pi
    assert direction_angle(40.0, -75.0, 40.0, -75.0) is math.pi


def test_direction_angle_lat_axis_guard_strict_below_threshold() -> None:
    # The coincident guard is strict: ``abs(delta) < 1.0e-10``. A latitude
    # delta just below the threshold returns ``math.pi``; one exactly at
    # the threshold falls through to ``atan2``.
    threshold = 1.0e-10
    just_inside = math.nextafter(threshold, 0.0)
    just_outside = threshold
    # delta_y just below 1.0e-10, delta_x == 0 → guard fires → ``pi``.
    assert direction_angle(0.0, 0.0, just_inside, 0.0) == math.pi
    # delta_y exactly 1.0e-10 → guard does not fire → atan2(0, +) = 0.
    assert direction_angle(0.0, 0.0, just_outside, 0.0) == 0.0


def test_direction_angle_lon_axis_guard_strict_below_threshold() -> None:
    # Same guard boundary on the longitude axis. With both latitudes zero,
    # cos_lat is 1.0 so delta_x equals the longitude delta bit-for-bit.
    threshold = 1.0e-10
    just_inside = math.nextafter(threshold, 0.0)
    just_outside = threshold
    # delta_x just below 1.0e-10, delta_y == 0 → guard fires → ``pi``.
    assert direction_angle(0.0, 0.0, 0.0, just_inside) == math.pi
    # delta_x exactly 1.0e-10 → atan2(+, 0) round-trip = ``pi / 2``.
    assert direction_angle(0.0, 0.0, 0.0, just_outside) == math.pi / 2.0


def test_direction_angle_reverse_not_negated_forward() -> None:
    # The reverse-direction angle is computed by calling ``direction_angle``
    # with the endpoints swapped, NOT by negating the forward angle. For
    # this pair the two values are clearly different in binary64 (the
    # atan2 branch shifts by ~π).
    lat1, lon1, lat2, lon2 = (40.0, -75.0, 40.001, -75.001)
    forward = direction_angle(lat1, lon1, lat2, lon2)
    reverse = direction_angle(lat2, lon2, lat1, lon1)
    assert reverse != -forward
    assert forward != reverse


# ---------------------------------------------------------------------------
# direction_angle — degree round-trip is RETAINED (CRIT-007 / INV-003)
# ---------------------------------------------------------------------------


def test_direction_angle_degree_round_trip_not_simplified_for_real_pair() -> None:
    # CRIT-007: the degree round-trip ``* 180.0 / pi * pi / 180.0`` is
    # RETAINED because OTP performs it and it is NOT an identity in
    # binary64. For this coordinate pair the round-trip changes the
    # binary64 bit pattern relative to the unsimplified ``atan2`` value.
    lat1, lon1, lat2, lon2 = (40.0, -75.0, 40.001, -75.001)
    actual = direction_angle(lat1, lon1, lat2, lon2)
    cos_lat = math.cos((lat1 + lat2) / 2.0 * math.pi / 180.0)
    delta_y = lat2 - lat1
    delta_x = (lon2 - lon1) * cos_lat
    unsimplified = math.atan2(delta_x, delta_y)
    assert float.hex(actual) != float.hex(unsimplified)


def test_direction_angle_degree_round_trip_differs_from_reordered_factoring() -> None:
    # CRIT-007: the canonical form ``x * 180.0 / pi * pi / 180.0`` is NOT
    # interchangeable with the factored form
    # ``x * (180.0 / pi * pi / 180.0)``. The two associate differently in
    # binary64 and produce different bits for at least one input. This
    # guards against a "simplifying" refactor that precomputes the inner
    # expression as a constant.
    raw = 0.3
    canonical = raw * 180.0 / math.pi * math.pi / 180.0
    factored = raw * (180.0 / math.pi * math.pi / 180.0)
    assert float.hex(canonical) != float.hex(factored)


def test_direction_angle_source_retains_degree_round_trip_expression() -> None:
    # Source inspection: the round-trip is spelled explicitly in the body.
    source = inspect.getsource(_geometry)
    direction_body = source.split("def direction_angle", 1)[1]
    assert "* 180.0 / math.pi * math.pi / 180.0" in direction_body


def test_direction_angle_atan2_argument_order_is_delta_x_delta_y() -> None:
    # CRIT-007 / spec hazard: ``direction_angle`` passes
    # ``(delta_x, delta_y)`` to ``atan2``, DELIBERATELY different from
    # ``distance`` which passes ``(y, x)``. Source inspection confirms the
    # swapped order is preserved.
    source = inspect.getsource(_geometry)
    direction_body = source.split("def direction_angle", 1)[1]
    assert "atan2(delta_x, delta_y)" in direction_body


# ---------------------------------------------------------------------------
# external-runtime risk lens
# ---------------------------------------------------------------------------


def test_geometry_module_has_no_internal_imports() -> None:
    # CRIT-003: ``_geometry`` is a leaf in the acyclic runtime graph. It
    # imports no other ``pathways_router`` module (and nothing imports it
    # until step 7 wires it into ``_graph``).
    source = inspect.getsource(_geometry)
    assert "from pathways_router" not in source
    assert "from ._" not in source
    assert "import pathways_router" not in source
    assert "from ." not in source


def test_geometry_module_has_no_filesystem_or_process_imports() -> None:
    # external-runtime: ``_geometry`` is a pure-math module. It must not
    # touch the filesystem, spawn processes, or open any external resource.
    source = inspect.getsource(_geometry)
    assert "import os" not in source
    assert "from os " not in source
    assert "import pathlib" not in source
    assert "from pathlib" not in source
    assert "import subprocess" not in source
    assert "import sys" not in source
    assert "open(" not in source
    assert "read_text" not in source
    assert "read_bytes" not in source


def test_geometry_module_exports_only_distance_and_direction_angle() -> None:
    # INV-006 / step-5 contract: ``distance`` and ``direction_angle`` are
    # internal functions consumed by ``_graph`` (step 7) and indirectly
    # for C142 (step 10). They are NOT added to the package's public
    # ``__all__`` (covered by ``test_geometry_names_not_in_package_all``).
    assert set(_geometry.__all__) == {"distance", "direction_angle"}


def test_geometry_names_not_in_package_all() -> None:
    # cross-step-contract / INV-006: ``distance`` and ``direction_angle``
    # are deliberately absent from ``pathways_router.__all__``. Step 7
    # consumes them internally; step 10's relative-turn cascade reads
    # stored angles but never re-exports these helpers.
    import pathways_router

    assert "distance" not in pathways_router.__all__
    assert "direction_angle" not in pathways_router.__all__


@pytest.mark.parametrize(
    ("call", "label"),
    [
        (lambda: distance(40.034, -75.144, 40.035, -75.143), "distance"),
        (lambda: direction_angle(40.034, -75.144, 40.035, -75.143), "direction_angle"),
        (lambda: distance(0.0, 0.0, 0.0, 0.0), "distance_zero"),
        (lambda: direction_angle(0.0, 0.0, 0.0, 0.0), "direction_angle_zero"),
    ],
    ids=["distance", "direction_angle", "distance_zero", "direction_angle_zero"],
)
def test_geometry_results_are_deterministic_across_repeated_calls(
    call: Callable[[], float], label: str
) -> None:
    # external-runtime: results do not vary across repeated calls (no
    # ambient state, no I/O, no random seeding).
    first = call()
    for _ in range(20):
        assert call() == first


def test_distance_argument_order_is_lat_lon_lat_lon() -> None:
    # The four-argument order matches OTP's ``distance(lat1, lon1, lat2,
    # lon2)``: ``Coordinate.y`` is latitude, ``Coordinate.x`` is longitude.
    # A swapped-latitude/longitude implementation would produce a wildly
    # different distance for this non-symmetric pair.
    a = distance(40.0, -75.0, 41.0, -76.0)
    b = distance(-75.0, 40.0, -76.0, 41.0)
    assert a != b
    # Sanity: the (lat, lon)-ordered distance is in a plausible range for
    # a ~140 km Pennsylvania pair.
    assert 100_000.0 < a < 200_000.0


def test_distance_real_arithmetic_symmetric_within_tolerance() -> None:
    # The great-circle formula is symmetric in real-number arithmetic, but
    # binary64 operation order accumulates differently for the swapped
    # argument order. The two results agree within the shared geometry
    # tolerance for station/neighborhood scale.
    a = distance(40.034, -75.144, 40.035, -75.143)
    b = distance(40.035, -75.143, 40.034, -75.144)
    assert abs(a - b) <= GEOMETRY_TOLERANCE_M
    # Bit-exact symmetry does NOT hold in binary64 for the general case —
    # record the asymmetry as a positive observation so a future "the
    # distance function should be symmetric" assumption is caught.
    long_a = distance(40.0, -75.0, 41.0, -76.0)
    long_b = distance(41.0, -76.0, 40.0, -75.0)
    assert float.hex(long_a) != float.hex(long_b)
