"""Python consumer of the common versioned ordering byte grammar.

The shared cross-language byte grammar that decides deterministic vertex and
edge ordering is owned by ``PORTING.md`` and ``corpus/vectors/ordering-v1.json``.
Python consumes the published grammar verbatim and embeds no language-specific
fallback. ``json.dumps``, Python tuple ordering, locale, object identity, and
insertion counters are forbidden (Architecture §4 "Sources of authority and
prerequisite"; INV-004 / CRIT-005).

State of the prerequisite
-------------------------

This module currently fails closed because the common owner has not yet
published the versioned byte grammar in ``PORTING.md`` (only a prose
tie-breaking rule is present today) and ``corpus/vectors/ordering-v1.json`` is
absent. The fail-closed behavior IS the spec-compliant behavior given the
absent prerequisite (Architecture §4: "If either input is missing, malformed,
or unsupported, the ordering test and repository/release parity modes fail
before graph/search conformance is claimed. Runtime-default JSON serialization
is not an ordering primitive.").

Steps 7 and 9 cannot complete their sorting-dependent work until the grammar
is published; both will call ``vertex_sort_bytes`` / ``edge_sort_bytes`` and
will fail closed until the prerequisite arrives. Step 11 makes shared vector
presence fail closed in repository mode.

Architecture §4 "Graph, search, and itinerary":
    Graph/order code delegates every vertex and edge sort key to ``_ordering``.
    Outgoing edges are immutable tuples sorted by the common key. Dijkstra
    queue entries contain ``(weight, common_vertex_sort_bytes, vertex_key)``.

Acyclic import graph (CRIT-003):
    _ordering -> _compat
"""

from __future__ import annotations

from typing import NoReturn

from ._compat import SUPPORTED_ORDERING_VERSION as SUPPORTED_ORDERING_VERSION

__all__ = [
    "OrderingGrammarNotPublishedError",
    "SUPPORTED_ORDERING_VERSION",
    "edge_sort_bytes",
    "vertex_sort_bytes",
]


class OrderingGrammarNotPublishedError(RuntimeError):
    """Raised when ordering is invoked before the common grammar is published.

    The common versioned byte grammar at ``PORTING.md`` and
    ``corpus/vectors/ordering-v{SUPPORTED_ORDERING_VERSION}.json`` is a
    prerequisite for any cross-language deterministic ordering. Until it is
    published, every ordering entry point fails closed rather than selecting a
    Python-specific fallback encoding (INV-004 / CRIT-005).

    This is a programmer/setup error, not a routing failure, so it inherits
    ``RuntimeError`` rather than the public ``PathwaysRouterError`` hierarchy.
    """


_ABSENT_PREREQUISITE_MESSAGE = (
    f"common ordering-v{SUPPORTED_ORDERING_VERSION} byte grammar is not published; "
    "PORTING.md must define the versioned grammar and "
    f"corpus/vectors/ordering-v{SUPPORTED_ORDERING_VERSION}.json must carry its "
    "vectors before any vertex or edge ordering is computed. Python does not "
    "provide a fallback encoding (INV-004 / CRIT-005)."
)


def _fail_closed(name: str) -> NoReturn:
    raise OrderingGrammarNotPublishedError(
        f"pathways_router._ordering.{name}: {_ABSENT_PREREQUISITE_MESSAGE}"
    )


def vertex_sort_bytes(vertex_key: object) -> bytes:
    """Return the canonical common byte grammar serialization of ``vertex_key``.

    Architecture §4: outgoing edges are immutable tuples sorted by the common
    edge key, and Dijkstra queue entries carry ``common_vertex_sort_bytes`` as
    the tie-breaker so first-canonical equal-weight retention is independent
    of row order and Python runtime identity.

    The common owner publishes the exact byte grammar in ``PORTING.md`` and
    its vectors at ``corpus/vectors/ordering-v{SUPPORTED_ORDERING_VERSION}.json``.

    Until the grammar is published, this function fails closed. Python does not
    implement a JSON, tuple-order, locale, object-identity, or
    insertion-counter fallback (INV-004 / CRIT-005).

    Args:
        vertex_key: a private ``_graph._Vertex`` or ``_graph._ElevatorHopKey``
            instance. The argument is typed ``object`` because ``_ordering``
            sits upstream of ``_graph`` in the acyclic import graph.

    Raises:
        OrderingGrammarNotPublishedError: always, until the common grammar is
            published.
    """
    return _fail_closed("vertex_sort_bytes")


def edge_sort_bytes(edge_key: object) -> bytes:
    """Return the canonical common byte grammar serialization of ``edge_key``.

    Architecture §4: outgoing edges are immutable tuples sorted by the common
    key. The common owner publishes the exact byte grammar in ``PORTING.md``
    and its vectors at ``corpus/vectors/ordering-v{SUPPORTED_ORDERING_VERSION}.json``.

    Until the grammar is published, this function fails closed. Python does not
    implement a JSON, tuple-order, locale, object-identity, or
    insertion-counter fallback (INV-004 / CRIT-005).

    Args:
        edge_key: a private ``_graph._Edge`` instance. The argument is typed
            ``object`` because ``_ordering`` sits upstream of ``_graph`` in
            the acyclic import graph.

    Raises:
        OrderingGrammarNotPublishedError: always, until the common grammar is
            published.
    """
    return _fail_closed("edge_sort_bytes")
