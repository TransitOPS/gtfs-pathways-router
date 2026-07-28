"""Vector-driven tests for the common ``ordering-v1`` byte grammar.

The root-owned ``PORTING.md`` grammar and
``corpus/vectors/ordering-v1.json`` are verification inputs.  The runtime
consumer must implement their exact bytes without resolving either path at
runtime.  This test intentionally reads both normative and conformance vector
sets from the canonical root path, so repository verification fails closed if
the published artifact is absent, malformed, or changes version.

Covers: AC-17. Establishes CRIT-005 and the ordering portion of CRIT-006.
Preserves CRIT-003, CRIT-004, CRIT-007, and INV-001 / INV-004 / INV-007.
Risk lenses: ``cross-step-contract``, ``external-runtime``, and
``filesystem-snapshot``.
"""

from __future__ import annotations

import inspect
import json
import math
import struct
from pathlib import Path
from typing import Any, cast

import pytest

from pathways_router import _compat, _ordering
from pathways_router._graph import (
    _Edge,
    _EdgeKind,
    _ElevatorHopKey,
    _Vertex,
    _VertexKey,
    _VertexKind,
)
from pathways_router._ordering import (
    edge_sort_bytes,
    encode_weight,
    queue_key,
    vertex_sort_bytes,
)

_VECTOR_PATH = (
    Path(__file__).resolve().parents[3] / "corpus" / "vectors" / "ordering-v1.json"
)
_VECTOR_GROUPS = ("normative", "conformance")


def _strip_docstrings(source: str) -> str:
    """Remove triple-quoted prose before inspecting executable source."""
    lines: list[str] = []
    in_docstring = False
    for line in source.splitlines():
        quote_count = line.count('"""')
        if quote_count:
            if quote_count % 2:
                in_docstring = not in_docstring
            continue
        if not in_docstring:
            lines.append(line)
    return "\n".join(lines)


def _read_vectors() -> dict[str, Any]:
    """Read the published root-owned vector file without a fallback path."""
    return cast(dict[str, Any], json.loads(_VECTOR_PATH.read_text(encoding="utf-8")))


def _group(vectors: dict[str, Any], name: str) -> dict[str, Any]:
    group = vectors.get(name)
    assert isinstance(group, dict), f"missing or malformed {name!r} vector group"
    return cast(dict[str, Any], group)


def _items(
    vectors: dict[str, Any], group_name: str, field: str
) -> list[dict[str, Any]]:
    values = _group(vectors, group_name).get(field, [])
    assert isinstance(values, list), f"malformed {group_name}.{field} vectors"
    assert all(isinstance(value, dict) for value in values)
    return cast(list[dict[str, Any]], values)


def _validate_vector_metadata(vectors: dict[str, Any]) -> None:
    """Reject a missing, malformed, or unsupported published artifact."""
    assert vectors.get("format") == 1
    assert vectors.get("ordering_version") == _compat.SUPPORTED_ORDERING_VERSION
    for group_name in _VECTOR_GROUPS:
        group = _group(vectors, group_name)
        assert isinstance(group.get("encode"), list)
        assert isinstance(group.get("order"), list)
    normative = _group(vectors, "normative")
    assert isinstance(normative.get("reject"), list)
    assert isinstance(normative.get("weight_encode"), list)


@pytest.fixture(scope="module")
def ordering_vectors() -> dict[str, Any]:
    vectors = _read_vectors()
    _validate_vector_metadata(vectors)
    return vectors


def _string(key: dict[str, Any], name: str) -> str:
    value = key.get(name)
    assert isinstance(value, str), f"vector field {name!r} must be a string"
    return value


def _object(key: dict[str, Any], name: str) -> dict[str, Any]:
    value = key.get(name)
    assert isinstance(value, dict), f"vector field {name!r} must be an object"
    return cast(dict[str, Any], value)


def _element_from_vector(key: dict[str, Any]) -> _Vertex:
    return _Vertex(
        kind=_VertexKind(_string(key, "kind")),
        id=_string(key, "id"),
    )


def _vertex_key_from_vector(key: dict[str, Any]) -> _VertexKey:
    kind = _string(key, "kind")
    if kind != "elevator_hop":
        return _element_from_vector(key)
    return _ElevatorHopKey(
        element=_element_from_vector(_object(key, "element")),
        pathway_id=_string(key, "pathway_id"),
    )


def _edge_from_vector(key: dict[str, Any]) -> _Edge:
    pathway_id = key.get("pathway_id")
    assert pathway_id is None or isinstance(pathway_id, str)
    return _Edge(
        kind=_EdgeKind(_string(key, "kind")),
        from_vertex=_vertex_key_from_vector(_object(key, "from")),
        to_vertex=_vertex_key_from_vector(_object(key, "to")),
        pathway_id=pathway_id,
    )


def _encoded_key(vector: dict[str, Any]) -> bytes:
    key = _object(vector, "key")
    space = _string(key, "space")
    if space == "v":
        return vertex_sort_bytes(_vertex_key_from_vector(key))
    assert space == "e", f"unexpected vector namespace {space!r}"
    return edge_sort_bytes(_edge_from_vector(key))


def test_every_published_encoding_vector_matches_byte_for_byte(
    ordering_vectors: dict[str, Any],
) -> None:
    """Both published arrays are executable authority, not sample inputs."""
    for group_name in _VECTOR_GROUPS:
        for vector in _items(ordering_vectors, group_name, "encode"):
            expected = _string(vector, "bytes_hex")
            assert _encoded_key(vector).hex() == expected, vector["id"]


def test_every_published_order_vector_is_unsigned_bytewise(
    ordering_vectors: dict[str, Any],
) -> None:
    encoded: dict[str, bytes] = {}
    for group_name in _VECTOR_GROUPS:
        for vector in _items(ordering_vectors, group_name, "encode"):
            encoded[_string(vector, "id")] = _encoded_key(vector)
    for group_name in _VECTOR_GROUPS:
        for order_vector in _items(ordering_vectors, group_name, "order"):
            ascending = order_vector.get("ascending")
            assert isinstance(ascending, list) and all(
                isinstance(vector_id, str) for vector_id in ascending
            )
            actual = [encoded[cast(str, vector_id)] for vector_id in ascending]
            assert actual == sorted(actual), order_vector["id"]


def test_every_published_finite_weight_vector_matches_byte_for_byte(
    ordering_vectors: dict[str, Any],
) -> None:
    for vector in _items(ordering_vectors, "normative", "weight_encode"):
        weight = vector.get("weight")
        assert isinstance(weight, (int, float)) and not isinstance(weight, bool)
        assert encode_weight(float(weight)).hex() == _string(vector, "bytes_hex")


@pytest.mark.parametrize(
    ("value", "reason"),
    [
        ("\ud800", "ill_formed_unicode"),
        ("\udc00", "ill_formed_unicode"),
        (
            bytes.fromhex("c080").decode("utf-8", errors="surrogateescape"),
            "ill_formed_unicode",
        ),
    ],
    ids=("lone-high-surrogate", "lone-low-surrogate", "invalid-utf8-overlong-nul"),
)
def test_every_published_ill_formed_identity_is_rejected(
    value: str, reason: str
) -> None:
    with pytest.raises(ValueError, match=reason):
        vertex_sort_bytes(_Vertex(_VertexKind.STOP, value))


@pytest.mark.parametrize(
    "bits_hex",
    ("7ff0000000000000", "fff0000000000000", "7ff8000000000000"),
    ids=("weight-positive-infinity", "weight-negative-infinity", "weight-nan"),
)
def test_every_published_non_finite_weight_is_rejected(bits_hex: str) -> None:
    weight = struct.unpack(">d", bytes.fromhex(bits_hex))[0]
    with pytest.raises(ValueError, match="non_finite_weight"):
        encode_weight(weight)


def test_queue_key_is_one_homogeneous_byte_string() -> None:
    """The priority queue key has no vertex tuple or identity tie-breaker."""
    vertex_bytes = vertex_sort_bytes(_Vertex(_VertexKind.STOP, "é:🚇"))
    assert queue_key(-0.0, vertex_bytes) == encode_weight(0.0) + vertex_bytes
    with pytest.raises(TypeError, match="vertex_bytes"):
        queue_key(1.0, "not-bytes")  # type: ignore[arg-type]


def test_unsupported_runtime_version_fails_without_a_private_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(_ordering, "SUPPORTED_ORDERING_VERSION", "ordering-v2")
    with pytest.raises(RuntimeError, match="unsupported ordering version"):
        vertex_sort_bytes(_Vertex(_VertexKind.STOP, "S1"))


def test_vector_metadata_rejects_unsupported_versions(
    ordering_vectors: dict[str, Any],
) -> None:
    incompatible = dict(ordering_vectors)
    incompatible["ordering_version"] = "ordering-v2"
    with pytest.raises(AssertionError):
        _validate_vector_metadata(incompatible)


def test_ordering_module_consumes_compat_version_and_has_no_runtime_io() -> None:
    """Shared files are test inputs; the installed package stays standalone."""
    assert _ordering.SUPPORTED_ORDERING_VERSION == _compat.SUPPORTED_ORDERING_VERSION
    source = _strip_docstrings(inspect.getsource(_ordering))
    assert "from ._compat import" in source
    for forbidden in (
        "import json",
        "json.dumps",
        "import locale",
        "itertools.count",
        "from ._graph",
        "__file__",
        "import pathlib",
        "Path(",
        "open(",
        "read_text",
    ):
        assert forbidden not in source


def test_finite_weight_boundary_preserves_negative_zero_and_rejects_bool() -> None:
    """The vectors establish the binary64 mapping; these guard its boundary."""
    assert encode_weight(-0.0) == encode_weight(0.0)
    assert encode_weight(-1.0) < encode_weight(-math.nextafter(0.0, -1.0))
    with pytest.raises(ValueError, match="non_finite_weight"):
        encode_weight(True)
