"""Unit tests for ``pathways_router._ordering``.

Step 6 checkpoint: the common versioned byte grammar at ``PORTING.md`` and
``corpus/vectors/ordering-v1.json`` is not yet published. The fail-closed
behavior asserted here IS the spec-compliant behavior given the absent
prerequisite (Architecture §4 "Sources of authority and prerequisite":
"If either input is missing, malformed, or unsupported, the ordering test and
repository/release parity modes fail before graph/search conformance is
claimed").

Covers: AC-17 (Python ordering tests consume the common grammar and every
``ordering-v1.json`` vector byte-for-byte; missing/unsupported common ordering
inputs fail rather than selecting a Python fallback) — the fail-closed portion.
Establishes CRIT-005 (common ordering has no Python fallback) as fail-closed.
Preserves CRIT-003 (``_ordering → _compat`` only), CRIT-004 (read-only shared
inputs), CRIT-007 (no numeric work in ordering), INV-001 (shared contract
identity — ordering consumes ``_compat.SUPPORTED_ORDERING_VERSION``), INV-004
(common canonical ordering — currently unmet, recorded here), INV-007 (shared
parity inputs remain read-only — ``_ordering`` does not create vectors).
Risk lenses: ``cross-step-contract``, ``external-runtime``,
``filesystem-snapshot``.
"""

from __future__ import annotations

import inspect

import pytest

from pathways_router import _compat, _ordering
from pathways_router._ordering import (
    OrderingGrammarNotPublishedError,
    edge_sort_bytes,
    vertex_sort_bytes,
)


def _strip_docstrings(source: str) -> str:
    """Strip triple-quoted docstrings from ``source`` so source-inspection
    checks do not trip on prose that *documents* forbidden spellings.

    Mirrors the docstring-aware inspection pattern in
    ``test_distance_source_uses_p2_multiply_only`` (step 5).
    """
    lines: list[str] = []
    in_docstring = False
    for line in source.splitlines():
        stripped = line.strip()
        if '"""' in stripped:
            count = stripped.count('"""')
            if count == 1:
                in_docstring = not in_docstring
            # A line with two fences opens and closes on the same line; the
            # line itself is a docstring literal, so skip it either way.
            continue
        if not in_docstring:
            lines.append(line)
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Fail-closed behavior: every public entry point raises when the common
# grammar prerequisite is absent. (AC-17, CRIT-005, INV-004)
# ---------------------------------------------------------------------------


def test_vertex_sort_bytes_fails_closed_pre_grammar() -> None:
    """``vertex_sort_bytes`` raises rather than selecting a Python fallback."""
    with pytest.raises(OrderingGrammarNotPublishedError) as excinfo:
        vertex_sort_bytes(object())
    msg = str(excinfo.value)
    # The message must name the missing prerequisite so callers can act.
    assert "PORTING.md" in msg
    assert "corpus/vectors/ordering-v" in msg
    assert "not published" in msg


def test_edge_sort_bytes_fails_closed_pre_grammar() -> None:
    """``edge_sort_bytes`` raises rather than selecting a Python fallback."""
    with pytest.raises(OrderingGrammarNotPublishedError) as excinfo:
        edge_sort_bytes(object())
    msg = str(excinfo.value)
    assert "PORTING.md" in msg
    assert "corpus/vectors/ordering-v" in msg
    assert "not published" in msg


def test_vertex_sort_bytes_fails_closed_for_none_input() -> None:
    with pytest.raises(OrderingGrammarNotPublishedError):
        vertex_sort_bytes(None)


def test_edge_sort_bytes_fails_closed_for_none_input() -> None:
    with pytest.raises(OrderingGrammarNotPublishedError):
        edge_sort_bytes(None)


def test_vertex_sort_bytes_fails_closed_for_already_published_version_input() -> None:
    """Even a real-looking vertex-like input fails closed: no encoding exists.

    The grammar is absent, so no input shape can produce bytes. This is the
    spec-mandated behavior (AC-17: "missing/unsupported common ordering inputs
    fail rather than selecting a Python fallback").
    """
    with pytest.raises(OrderingGrammarNotPublishedError):

        class _StubVertex:  # noqa: E501 - structural stand-in, never read
            kind = "stop"
            id = "S1"

        vertex_sort_bytes(_StubVertex())


def test_edge_sort_bytes_fails_closed_for_already_published_version_input() -> None:
    with pytest.raises(OrderingGrammarNotPublishedError):

        class _StubEdge:  # noqa: E501 - structural stand-in, never read
            kind = "pathway"

        edge_sort_bytes(_StubEdge())


def test_fail_closed_exception_is_runtime_error_subtype() -> None:
    """The fail-closed exception is a ``RuntimeError`` (programmer error to
    call before the prerequisite is published), not a public
    ``PathwaysRouterError``."""
    assert issubclass(OrderingGrammarNotPublishedError, RuntimeError)


def test_fail_closed_exception_message_records_supported_version() -> None:
    """INV-001: the fail-closed path names the version declared by
    ``_compat``, so a future grammar bump is visible at the failure site."""
    with pytest.raises(OrderingGrammarNotPublishedError) as excinfo:
        vertex_sort_bytes(object())
    assert _compat.SUPPORTED_ORDERING_VERSION in str(excinfo.value)


def test_ordering_module_reexports_supported_version_from_compat() -> None:
    """INV-001 / cross-step-contract: ``_ordering`` consumes the shared
    version declared by ``_compat``, never a private copy."""
    assert _ordering.SUPPORTED_ORDERING_VERSION == _compat.SUPPORTED_ORDERING_VERSION
    assert _ordering.SUPPORTED_ORDERING_VERSION == "ordering-v1"


# ---------------------------------------------------------------------------
# Source inspection: no fallback encoding exists. (CRIT-005, INV-004)
# ---------------------------------------------------------------------------


def test_ordering_source_has_no_json_import_or_dumps() -> None:
    """Runtime-default JSON serialization is not an ordering primitive
    (Architecture §4). ``json.dumps`` and ``import json`` are forbidden."""
    source = _strip_docstrings(inspect.getsource(_ordering))
    assert "import json" not in source, (
        "_ordering must not import json: runtime-default JSON is not an "
        "ordering primitive (Architecture §4, CRIT-005)."
    )
    assert "json.dumps" not in source
    assert "json.loads" not in source


def test_ordering_source_has_no_locale_dependency() -> None:
    """Locale-based comparison is forbidden (CRIT-005)."""
    source = _strip_docstrings(inspect.getsource(_ordering))
    assert "import locale" not in source
    assert "from locale" not in source
    assert "locale." not in source


def test_ordering_source_has_no_insertion_counter() -> None:
    """Insertion-order counters are forbidden (CRIT-005)."""
    source = _strip_docstrings(inspect.getsource(_ordering))
    assert "itertools.count" not in source
    assert "_counter" not in source
    assert "next(_" not in source


def test_ordering_source_has_no_object_identity_or_tuple_fallback() -> None:
    """``id(...)`` (object identity), explicit tuple-order ``__lt__``/``__gt__``
    definitions, and ``sorted(...)`` over Python-native tuples are forbidden
    as fallback orderings (CRIT-005)."""
    source = _strip_docstrings(inspect.getsource(_ordering))
    # `id(` is only reached in this module if someone calls the builtin; the
    # fail-closed body never does.
    assert " id(" not in source
    assert "(id(" not in source
    # No rich-comparison method definitions to encode tuple ordering.
    assert "def __lt__" not in source
    assert "def __gt__" not in source
    assert "def __le__" not in source
    assert "def __ge__" not in source


def test_ordering_source_has_no_byte_encoding_implementations() -> None:
    """Until the common grammar is published, no byte encoding machinery
    (struct, bytearray, encode calls used to build keys) exists in source."""
    source = _strip_docstrings(inspect.getsource(_ordering))
    assert "import struct" not in source
    assert "from struct" not in source
    assert ".encode(" not in source
    assert "bytearray(" not in source


# ---------------------------------------------------------------------------
# Acyclic import graph: ``_ordering → _compat`` only. (CRIT-003)
# ---------------------------------------------------------------------------


def test_ordering_internal_dependency_graph_acyclic() -> None:
    """CRIT-003: ``_ordering`` imports only ``_compat``."""
    source = inspect.getsource(_ordering)
    assert "from ._compat import" in source
    for forbidden in (
        "from . import",
        "from ._api",
        "from ._diagnostics",
        "from ._errors",
        "from ._preferences",
        "from ._geometry",
        "from ._feed",
        "from ._graph",
        "from ._traversal",
        "from ._search",
        "from ._itinerary",
        "from ._csv",
        "import pathways_router",
    ):
        assert forbidden not in source, (
            f"_ordering references forbidden import: {forbidden!r}"
        )


def test_ordering_does_not_resolve_repository_paths() -> None:
    """INV-007 / CRIT-004: ``_ordering`` does not read ``PORTING.md`` or
    ``corpus/vectors/**`` at runtime; those are verification inputs only.
    The module *names* those files in its fail-closed error message (so a
    caller knows what is missing), but it never opens or resolves them."""
    source = _strip_docstrings(inspect.getsource(_ordering))
    # Forbidden: runtime path resolution / I/O primitives. The literal
    # strings "PORTING.md" and "ordering-v" are NOT forbidden because the
    # error message intentionally names the missing files.
    forbidden = [
        "__file__",
        "os.path",
        "import os",
        "from os ",
        "import pathlib",
        "from pathlib",
        "Path(",
        "getcwd",
        "resolve(",
        "open(",
        "read_text",
        "read_bytes",
    ]
    for token in forbidden:
        assert token not in source, (
            f"_ordering references forbidden path/IO token {token!r}"
        )
