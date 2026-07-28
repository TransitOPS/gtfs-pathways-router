"""Python consumer of the common ``ordering-v1`` byte grammar.

The shared cross-language byte grammar that decides deterministic vertex and
edge ordering is owned by ``PORTING.md`` and ``corpus/vectors/ordering-v1.json``.
This module implements only the version declared by ``_compat`` and embeds no
language-specific fallback. ``json.dumps``, Python tuple ordering, locale,
object identity, and insertion counters are forbidden (Architecture §4;
INV-004 / CRIT-005).

Well-formed Unicode is a precondition of every field: the feed boundary drops
ill-formed primary entity IDs with ``ill_formed_id`` diagnostics. Direct
internal misuse raises rather than repairing (PORTING.md Unicode boundary).

Acyclic import graph (CRIT-003):
    _ordering -> _compat
"""

from __future__ import annotations

import math
import struct

from ._compat import SUPPORTED_ORDERING_VERSION as SUPPORTED_ORDERING_VERSION

__all__ = [
    "OrderingGrammarNotPublishedError",
    "SUPPORTED_ORDERING_VERSION",
    "edge_sort_bytes",
    "encode_weight",
    "queue_key",
    "vertex_sort_bytes",
]

_STANDARD_KINDS = frozenset({"stop", "entrance", "pathway_node", "boarding_area"})
_ELEVATOR_EDGE_KINDS = frozenset({"elevator_board", "elevator_hop", "elevator_alight"})

_SIGN_BIT = 1 << 63
_ALL_BITS = (1 << 64) - 1


class OrderingGrammarNotPublishedError(RuntimeError):
    """Compatibility name retained for checkpoint-era private consumers.

    ``ordering-v1`` is now published, so this consumer no longer raises the
    exception.  Keeping the private name avoids a needless import break for
    a downstream module while it removes its former fail-closed branch.
    """


def _kind_token(value: object) -> str:
    token = getattr(value, "value", value)
    if not isinstance(token, str):
        raise ValueError("invalid ordering kind")
    return token


def _require_well_formed(field: str) -> bytes:
    try:
        return field.encode("utf-8")
    except UnicodeEncodeError as exc:
        raise ValueError("ill_formed_unicode") from exc


def _frame(field: str) -> bytes:
    if not isinstance(field, str):
        raise ValueError("invalid ordering field")
    encoded = _require_well_formed(field)
    return encoded.replace(b"\x00", b"\x00\xff") + b"\x00"


def _encode_fields(fields: list[str]) -> bytes:
    return b"".join(_frame(field) for field in fields)


def _element_fields(vertex: object) -> list[str]:
    """Return identity fields for a station element or nested hop vertex.

    Accepts private ``_Vertex`` / ``_ElevatorHopKey`` shapes without importing
    ``_graph`` (CRIT-003).
    """
    element = getattr(vertex, "element", None)
    pathway_id = getattr(vertex, "pathway_id", None)
    if element is not None and isinstance(pathway_id, str):
        return ["elevator_hop", *_element_fields(element), pathway_id]

    kind = getattr(vertex, "kind", None)
    vid = getattr(vertex, "id", None)
    if kind is None or not isinstance(vid, str):
        raise ValueError("invalid vertex identity")
    token = _kind_token(kind)
    if token not in _STANDARD_KINDS:
        raise ValueError("invalid vertex identity")
    return [token, vid]


def _vertex_fields(vertex_key: object) -> list[str]:
    element = getattr(vertex_key, "element", None)
    pathway_id = getattr(vertex_key, "pathway_id", None)
    if element is not None and isinstance(pathway_id, str):
        return ["v", "elevator_hop", *_element_fields(element), pathway_id]

    kind = getattr(vertex_key, "kind", None)
    vid = getattr(vertex_key, "id", None)
    if kind is None or not isinstance(vid, str):
        raise ValueError("invalid vertex identity")
    token = _kind_token(kind)
    if token not in _STANDARD_KINDS:
        raise ValueError("invalid vertex identity")
    return ["v", token, vid]


def vertex_sort_bytes(vertex_key: object) -> bytes:
    """Return the canonical ``ordering-v1`` serialization of ``vertex_key``.

    Architecture §4: Dijkstra queue entries carry common vertex sort bytes as
    the tie-breaker so first-canonical equal-weight retention is independent
    of row order and Python runtime identity.
    """
    if SUPPORTED_ORDERING_VERSION != "ordering-v1":
        raise RuntimeError(
            f"unsupported ordering version {SUPPORTED_ORDERING_VERSION!r}; "
            "only ordering-v1 is implemented"
        )
    return _encode_fields(_vertex_fields(vertex_key))


def edge_sort_bytes(edge_key: object) -> bytes:
    """Return the canonical ``ordering-v1`` serialization of ``edge_key``.

    Architecture §4: outgoing edges are immutable tuples sorted by the common
    key. Pathway edges include ``pathway_id``; elevator edges do not.
    """
    if SUPPORTED_ORDERING_VERSION != "ordering-v1":
        raise RuntimeError(
            f"unsupported ordering version {SUPPORTED_ORDERING_VERSION!r}; "
            "only ordering-v1 is implemented"
        )
    kind = getattr(edge_key, "kind", None)
    from_vertex = getattr(edge_key, "from_vertex", None)
    to_vertex = getattr(edge_key, "to_vertex", None)
    if kind is None or from_vertex is None or to_vertex is None:
        raise ValueError("invalid edge identity")
    token = _kind_token(kind)
    fields = ["e", token, *_element_fields(from_vertex), *_element_fields(to_vertex)]
    if token == "pathway":
        pathway_id = getattr(edge_key, "pathway_id", None)
        if not isinstance(pathway_id, str):
            raise ValueError("invalid edge identity")
        fields.append(pathway_id)
    elif token not in _ELEVATOR_EDGE_KINDS:
        raise ValueError("invalid edge identity")
    return _encode_fields(fields)


def encode_weight(weight: float) -> bytes:
    """Encode a finite binary64 weight for unsigned lexicographic ordering.

    Rejects NaN and both infinities. Canonicalizes ``-0.0`` to ``+0.0``.
    Sign bit set → invert all 64 bits; otherwise XOR the high bit
    (PORTING.md priority-queue key).
    """
    if SUPPORTED_ORDERING_VERSION != "ordering-v1":
        raise RuntimeError(
            f"unsupported ordering version {SUPPORTED_ORDERING_VERSION!r}; "
            "only ordering-v1 is implemented"
        )
    if isinstance(weight, bool) or not isinstance(weight, (int, float)):
        raise ValueError("non_finite_weight")
    value = float(weight)
    if math.isnan(value) or math.isinf(value):
        raise ValueError("non_finite_weight")
    if value == 0.0:
        value = 0.0
    bits = int.from_bytes(struct.pack(">d", value), "big")
    if (bits >> 52) & 0x7FF == 0x7FF:
        raise ValueError("non_finite_weight")
    if bits & _SIGN_BIT:
        bits ^= _ALL_BITS
    else:
        bits ^= _SIGN_BIT
    return bits.to_bytes(8, "big")


def queue_key(weight: float, vertex_bytes: bytes) -> bytes:
    """Return ``encode_weight(weight) ++ vertex_bytes`` for the priority queue."""
    if not isinstance(vertex_bytes, (bytes, bytearray)):
        raise TypeError("vertex_bytes must be bytes")
    return encode_weight(weight) + bytes(vertex_bytes)
