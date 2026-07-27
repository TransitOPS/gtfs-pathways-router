"""Explicit string-keyed row factories for feed tests.

No shared graph fixtures — each test constructs fresh rows so caller-mutation
assertions are not affected by inter-test coupling. Factories return plain
``dict[str, object]`` values that satisfy the public ``Row`` alias.
"""

from __future__ import annotations

from typing import Any

__all__ = ["level_row", "pathway_row", "stop_row"]


def stop_row(**overrides: Any) -> dict[str, Any]:
    """Build a string-keyed stop row with sensible defaults.

    The default row is a regular stop (``location_type=0``) named ``"S1"``
    with finite coordinates and ``wheelchair_boarding=0``.
    """
    row: dict[str, Any] = {
        "stop_id": "S1",
        "stop_name": "Stop One",
        "stop_lat": 39.95,
        "stop_lon": -75.16,
        "location_type": 0,
        "wheelchair_boarding": 0,
    }
    row.update(overrides)
    return row


def pathway_row(**overrides: Any) -> dict[str, Any]:
    """Build a string-keyed pathway row with sensible defaults.

    The default row is a walkway (``pathway_mode=1``) named ``"PW1"`` between
    ``"S1"`` and ``"S2"`` that is bidirectional.
    """
    row: dict[str, Any] = {
        "pathway_id": "PW1",
        "pathway_mode": 1,
        "from_stop_id": "S1",
        "to_stop_id": "S2",
        "is_bidirectional": 1,
    }
    row.update(overrides)
    return row


def level_row(**overrides: Any) -> dict[str, Any]:
    """Build a string-keyed level row with sensible defaults.

    The default row is a street-level ``"L1"`` row at index ``0.0``.
    """
    row: dict[str, Any] = {
        "level_id": "L1",
        "level_index": 0.0,
        "level_name": "Street",
    }
    row.update(overrides)
    return row
