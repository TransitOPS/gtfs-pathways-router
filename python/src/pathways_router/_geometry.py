"""OTP great-circle distance and edge azimuth.

Architecture §4 "Numeric compatibility matrix" (the ``_geometry.py`` exports
two functions bullet list) is the authority, with the formulas reproduced
verbatim. These functions are internal: they are consumed by ``_graph``
(step 7) and indirectly for C142 (step 10) and are deliberately absent from
the package's public ``__all__``.

- ``distance(lat1, lon1, lat2, lon2)`` — C30's accurate great-circle
  formula, transliterated from the pinned
  :file:`SphericalDistanceLibrary.java` ``distance`` method.
- ``direction_angle(lat1, lon1, lat2, lon2)`` — the edge azimuth in radians
  consumed by C142's relative-turn computation.

Pinned OTP commit: ``e72f02dcf071292eb5c82e03eb3613a30cf3a9ed``.
"""

from __future__ import annotations

import math

__all__ = ["direction_angle", "distance"]

#: Earth radius in meters. Per AC-15 the textual form ``6371.01 * 1000.0``
#: is preserved at the call site; do not simplify to the literal
#: ``6371010.0``. The binary64 identity is pinned by tests.
_RADIUS_OF_EARTH_IN_M: float = 6371.01 * 1000.0


def p2(a: float) -> float:
    """Squared-value helper using multiplication, mirroring OTP's private
    ``p2``.

    ``a * a`` is the exact OTP expression order. ``a ** 2`` and
    :func:`math.pow` produce different binary64 bits for at least one input
    pair and are forbidden by INV-003 / CRIT-007.
    """
    return a * a


def distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """C30 accurate great-circle distance in meters.

    Transliterates ``SphericalDistanceLibrary.distance`` (pinned OTP commit
    ``e72f02dcf071292eb5c82e03eb3613a30cf3a9ed``) in the exact shared
    operation order. ``Coordinate.y`` is latitude; ``Coordinate.x`` is
    longitude; the four-argument order is ``(lat1, lon1, lat2, lon2)``.
    Identical coordinates return exactly positive ``0.0``.

    The conversion uses the spec's ``value * math.pi / 180.0`` form. The
    great-circle body is::

        delta_lon = lon2r - lon1r
        y = sqrt(p2(cos(lat2r) * sin(delta_lon))
                 + p2(cos(lat1r) * sin(lat2r)
                      - sin(lat1r) * cos(lat2r) * cos(delta_lon)))
        x = sin(lat1r) * sin(lat2r)
            + cos(lat1r) * cos(lat2r) * cos(delta_lon)
        radius * atan2(y, x)
    """
    # Theta-s, Lambda-s, Theta-f, Lambda-f (Wikipedia great-circle names).
    lat1r: float = lat1 * math.pi / 180.0
    lon1r: float = lon1 * math.pi / 180.0
    lat2r: float = lat2 * math.pi / 180.0
    lon2r: float = lon2 * math.pi / 180.0

    delta_lon: float = lon2r - lon1r

    y: float = math.sqrt(
        p2(math.cos(lat2r) * math.sin(delta_lon))
        + p2(
            math.cos(lat1r) * math.sin(lat2r)
            - math.sin(lat1r) * math.cos(lat2r) * math.cos(delta_lon),
        ),
    )
    x: float = (
        math.sin(lat1r) * math.sin(lat2r)
        + math.cos(lat1r) * math.cos(lat2r) * math.cos(delta_lon)
    )

    return _RADIUS_OF_EARTH_IN_M * math.atan2(y, x)


def direction_angle(
    lat1: float, lon1: float, lat2: float, lon2: float
) -> float:
    """Edge azimuth in radians, consumed by C142's relative-turn cascade.

    Spec §4 formula (VERBATIM)::

        cos_lat = cos(to_radians((lat1 + lat2) / 2.0))
        delta_y = lat2 - lat1
        delta_x = (lon2 - lon1) * cos_lat
        atan2(delta_x, delta_y) * 180.0 / pi * pi / 180.0

    The degree round-trip (``* 180.0 / pi * pi / 180.0``) is RETAINED
    because OTP performs it and it is NOT an identity in binary64 — do not
    simplify. The ``atan2`` argument order ``(delta_x, delta_y)`` is
    DELIBERATELY different from :func:`distance` which passes ``(y, x)``;
    swapping is a silent wrong answer.

    Coincident coordinates (``abs(delta_x) < 1.0e-10 and
    abs(delta_y) < 1.0e-10``) return exactly :data:`math.pi`, which is also
    the fixed angle of every elevator-board edge.
    """
    cos_lat: float = math.cos((lat1 + lat2) / 2.0 * math.pi / 180.0)
    delta_y: float = lat2 - lat1
    delta_x: float = (lon2 - lon1) * cos_lat
    if abs(delta_x) < 1.0e-10 and abs(delta_y) < 1.0e-10:
        return math.pi
    return math.atan2(delta_x, delta_y) * 180.0 / math.pi * math.pi / 180.0
