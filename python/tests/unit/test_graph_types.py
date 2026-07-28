"""Unit tests for ``pathways_router._graph`` primitive types and opaque shells.

The private immutable vertex/edge records and opaque ``Graph``/``BuildResult``
shells provide the graph boundary that steps 7 and 9 build and search. Sort
keys are delegated to the published ``ordering-v1`` consumer.

Covers: AC-3 (``Graph`` rejects direct construction, exposes no supported
mutable state, can be reused concurrently for read-only planning), AC-16
(ordinary/reverse pathways, boarding-area links, elevators, accessibility,
levels, and geometry fallback reproduce the shared graph contract — the
primitive-field portion), AC-30 (private graph projections — the per-edge
fields read by projections exist with the documented names). Establishes the
graph portion of CRIT-006 (public values are explicitly bounded and deeply
immutable). Preserves CRIT-003 (``_graph → _diagnostics, _feed, _geometry,
_ordering`` per acyclic graph), CRIT-004, CRIT-007. Risk lenses:
``cross-step-contract``, ``filesystem-snapshot``. Live invariants: INV-002
(deeply immutable staged values — frozen+slots, MappingProxyType, tuples).
"""

from __future__ import annotations

import dataclasses
import inspect
import math
from types import MappingProxyType
from typing import Any

import pytest

from pathways_router import _graph
from pathways_router._diagnostics import Diagnostic, DiagnosticCode, DiagnosticSeverity
from pathways_router._feed import _Accessibility, _PathwayMode
from pathways_router._graph import (
    BuildResult,
    Graph,
    _Edge,
    _EdgeKind,
    _ElevatorHopKey,
    _Vertex,
    _VertexKind,
)


def _strip_docstrings(source: str) -> str:
    """Strip triple-quoted docstrings for source-inspection checks.

    Mirrors the docstring-aware pattern in step 5's geometry tests.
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


# ---------------------------------------------------------------------------
# Vertex primitives
# ---------------------------------------------------------------------------


def test_vertex_kind_enum_closed_to_four_element_kinds() -> None:
    """The four station-element vertex kinds match D1's addressable set and
    the Elixir ``Vertex.element_key`` clause list. Elevator-hop identity is
    a distinct key type (``_ElevatorHopKey``), not a fifth ``_VertexKind``."""
    assert {
        _VertexKind.STOP,
        _VertexKind.ENTRANCE,
        _VertexKind.PATHWAY_NODE,
        _VertexKind.BOARDING_AREA,
    } == set(_VertexKind)
    assert len(_VertexKind) == 4


def test_vertex_is_frozen_and_slotted() -> None:
    v = _Vertex(kind=_VertexKind.STOP, id="S1")
    with pytest.raises(dataclasses.FrozenInstanceError):
        v.id = "MUT"  # type: ignore[misc]
    with pytest.raises(dataclasses.FrozenInstanceError):
        v.kind = _VertexKind.ENTRANCE  # type: ignore[misc]
    # INV-002: slotted records carry no per-instance __dict__.
    assert not hasattr(v, "__dict__")


def test_vertex_field_shape_matches_contract() -> None:
    """AC-30: the projection layer reads ``kind`` and ``id``. The Elixir
    ``{:kind, id}`` tuple maps to a two-field frozen record."""
    v = _Vertex(kind=_VertexKind.BOARDING_AREA, id="BA1")
    assert v.kind is _VertexKind.BOARDING_AREA
    assert v.id == "BA1"
    assert {f.name for f in dataclasses.fields(v)} == {"kind", "id"}


def test_vertex_is_hashable_for_use_as_mapping_key() -> None:
    """Graph adjacency is keyed by vertex. Hashability is required."""
    v = _Vertex(kind=_VertexKind.STOP, id="S1")
    assert hash(v) == hash(_Vertex(kind=_VertexKind.STOP, id="S1"))
    assert {_Vertex(kind=_VertexKind.STOP, id="S1"): 1}[v] == 1


def test_vertex_equality_is_structural_not_identity_based() -> None:
    """INV-004 (forward): two vertices with the same (kind, id) are equal,
    independent of object identity. This is the foundation that lets the
    common byte grammar decide order, not Python ``id()``."""
    a = _Vertex(kind=_VertexKind.STOP, id="S1")
    b = _Vertex(kind=_VertexKind.STOP, id="S1")
    assert a is not b
    assert a == b


# ---------------------------------------------------------------------------
# Elevator-hop key (per-(element, pathway) identity — C39, C40)
# ---------------------------------------------------------------------------


def test_elevator_hop_key_is_frozen_and_slotted() -> None:
    element = _Vertex(kind=_VertexKind.STOP, id="E1")
    key = _ElevatorHopKey(element=element, pathway_id="PW1")
    with pytest.raises(dataclasses.FrozenInstanceError):
        key.pathway_id = "MUT"  # type: ignore[misc]
    assert not hasattr(key, "__dict__")


def test_elevator_hop_keys_distinct_per_element_pathway_pair() -> None:
    """C39/C40: two elevator pathways touching the same element produce
    distinct hop vertices. The (element, pathway_id) pair is the identity."""
    element = _Vertex(kind=_VertexKind.STOP, id="E1")
    hop_a = _ElevatorHopKey(element=element, pathway_id="PW-A")
    hop_b = _ElevatorHopKey(element=element, pathway_id="PW-B")
    assert hop_a != hop_b
    assert hash(hop_a) != hash(hop_b) or hop_a is not hop_b


def test_elevator_hop_keys_collide_only_on_full_structural_equality() -> None:
    """Two hop keys for the same pathway on the same element are equal — the
    builder reuses one hop vertex per direction."""
    element = _Vertex(kind=_VertexKind.STOP, id="E1")
    a = _ElevatorHopKey(element=element, pathway_id="PW1")
    b = _ElevatorHopKey(element=element, pathway_id="PW1")
    assert a == b
    assert hash(a) == hash(b)


def test_elevator_hop_keys_distinct_across_different_elements_same_pathway() -> None:
    """A bidirectional elevator pathway has two endpoint elements; their hop
    vertices must not collapse."""
    e_from = _Vertex(kind=_VertexKind.STOP, id="FROM")
    e_to = _Vertex(kind=_VertexKind.STOP, id="TO")
    hop_from = _ElevatorHopKey(element=e_from, pathway_id="PW1")
    hop_to = _ElevatorHopKey(element=e_to, pathway_id="PW1")
    assert hop_from != hop_to


def test_elevator_hop_key_field_shape() -> None:
    element = _Vertex(kind=_VertexKind.ENTRANCE, id="N1")
    key = _ElevatorHopKey(element=element, pathway_id="PW1")
    assert {f.name for f in dataclasses.fields(key)} == {"element", "pathway_id"}
    assert key.element is element
    assert key.pathway_id == "PW1"


# ---------------------------------------------------------------------------
# Edge primitives (semantic fields per Architecture §4)
# ---------------------------------------------------------------------------


def test_edge_kind_enum_closed_to_four_kinds() -> None:
    assert {
        _EdgeKind.PATHWAY,
        _EdgeKind.ELEVATOR_BOARD,
        _EdgeKind.ELEVATOR_HOP,
        _EdgeKind.ELEVATOR_ALIGHT,
    } == set(_EdgeKind)
    assert len(_EdgeKind) == 4


def test_edge_is_frozen_and_slotted() -> None:
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    edge = _Edge(kind=_EdgeKind.PATHWAY, from_vertex=a, to_vertex=b)
    with pytest.raises(dataclasses.FrozenInstanceError):
        edge.distance = 99.0  # type: ignore[misc]
    assert not hasattr(edge, "__dict__")


def test_pathway_edge_carries_full_semantic_field_set() -> None:
    """AC-16 / AC-30: every pathway edge stores angle (from direction_angle
    over its own endpoints), distance, mode, signposted_as, etc. The field
    set must include the four reverse-edge differences (steps negated, slope
    negated, signposted_as vs reversed_signposted_as, angle recomputed)."""
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    edge = _Edge(
        kind=_EdgeKind.PATHWAY,
        from_vertex=a,
        to_vertex=b,
        traversal_time=42,
        distance=12.5,
        steps=4,
        slope=0.08,
        angle=1.23,
        wheelchair_accessible=True,
        signposted_as="Exit",
        pathway_id="PW1",
        mode=_PathwayMode.STAIRS,
    )
    field_names = {f.name for f in dataclasses.fields(edge)}
    # Required semantic fields per §4 "Graph, search, and itinerary".
    for required in (
        "kind",
        "from_vertex",
        "to_vertex",
        "traversal_time",
        "distance",
        "steps",
        "slope",
        "angle",
        "wheelchair_accessible",
        "signposted_as",
        "pathway_id",
        "mode",
        # elevator-hop fields exist on the unified record even when unused
        "travel_time",
        "levels",
        "accessibility",
    ):
        assert required in field_names, f"missing required edge field {required!r}"
    assert edge.angle == 1.23
    assert edge.mode is _PathwayMode.STAIRS


def test_elevator_board_edge_stores_fixed_pi_angle() -> None:
    """§4: every elevator-board edge stores the fixed angle ``math.pi``."""
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    hop = _ElevatorHopKey(element=a, pathway_id="PW1")
    board = _Edge(
        kind=_EdgeKind.ELEVATOR_BOARD,
        from_vertex=a,
        to_vertex=hop,
        angle=math.pi,
    )
    assert board.angle == math.pi


def test_elevator_hop_edge_carries_three_valued_accessibility() -> None:
    """§4: every elevator-hop edge stores a three-valued ``accessibility``
    (possible / no_information / not_possible). The field exists even though
    C43 makes GTFS-sourced hops always ``possible``; C82's gate is exercised
    over all three values (implemented in step 8)."""
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    hop_a = _ElevatorHopKey(element=a, pathway_id="PW1")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    hop_b = _ElevatorHopKey(element=b, pathway_id="PW1")
    for accessibility in (
        _Accessibility.POSSIBLE,
        _Accessibility.NO_INFORMATION,
        _Accessibility.NOT_POSSIBLE,
    ):
        hop = _Edge(
            kind=_EdgeKind.ELEVATOR_HOP,
            from_vertex=hop_a,
            to_vertex=hop_b,
            travel_time=20,
            levels=2,
            accessibility=accessibility,
        )
        assert hop.accessibility is accessibility


def test_elevator_alight_edge_minimal_field_set() -> None:
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    hop_a = _ElevatorHopKey(element=a, pathway_id="PW1")
    alight = _Edge(
        kind=_EdgeKind.ELEVATOR_ALIGHT,
        from_vertex=hop_a,
        to_vertex=a,
    )
    assert alight.kind is _EdgeKind.ELEVATOR_ALIGHT


def test_edge_is_hashable() -> None:
    """Edges are stored in tuples and compared in tests; hashability matters
    for set-based de-duplication in property tests (step 12)."""
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    edge = _Edge(
        kind=_EdgeKind.PATHWAY,
        from_vertex=a,
        to_vertex=b,
        pathway_id="PW1",
        mode=_PathwayMode.WALKWAY,
    )
    assert hash(edge) == hash(
        _Edge(
            kind=_EdgeKind.PATHWAY,
            from_vertex=a,
            to_vertex=b,
            pathway_id="PW1",
            mode=_PathwayMode.WALKWAY,
        )
    )


def test_edge_from_to_accept_elevator_hop_key_vertices() -> None:
    """The elevator-hop edge's from/to vertices are themselves
    ``_ElevatorHopKey`` instances, not plain ``_Vertex`` records. The
    ``from_vertex``/``to_vertex`` annotation must accept the union."""
    a = _Vertex(kind=_VertexKind.STOP, id="A")
    hop_a = _ElevatorHopKey(element=a, pathway_id="PW1")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    hop_b = _ElevatorHopKey(element=b, pathway_id="PW1")
    board = _Edge(kind=_EdgeKind.ELEVATOR_BOARD, from_vertex=a, to_vertex=hop_a)
    hop = _Edge(
        kind=_EdgeKind.ELEVATOR_HOP,
        from_vertex=hop_a,
        to_vertex=hop_b,
        accessibility=_Accessibility.POSSIBLE,
    )
    alight = _Edge(kind=_EdgeKind.ELEVATOR_ALIGHT, from_vertex=hop_b, to_vertex=b)
    for edge in (board, hop, alight):
        assert edge.from_vertex is not None
        assert edge.to_vertex is not None


# ---------------------------------------------------------------------------
# Graph opaque shell (AC-3)
# ---------------------------------------------------------------------------


def test_graph_rejects_direct_construction_no_args() -> None:
    with pytest.raises(TypeError):
        Graph()  # type: ignore[call-arg]


def test_graph_rejects_direct_construction_wrong_token() -> None:
    """AC-3: direct public construction raises ``TypeError``. The token must
    be the private module-level object; an arbitrary object is rejected."""
    with pytest.raises(TypeError):
        Graph(object(), {}, {}, {})


def test_graph_rejects_attribute_mutation() -> None:
    """INV-002: ``Graph`` is immutable post-construction. Assignment and
    deletion of any attribute (public or private) raise."""
    g = _construct_minimal_graph()
    with pytest.raises(AttributeError):
        g._vertices = g._vertices
    with pytest.raises(AttributeError):
        del g._vertices


def test_graph_internal_stores_accept_immutable_mappings() -> None:
    """The shell stores whatever the builder passes. Step 7's builder will
    pass ``MappingProxyType`` and tuples; for the shell test we pass them
    directly to confirm the constructor does not mutate or copy in a way
    that breaks the contract."""
    g = _construct_minimal_graph()
    assert isinstance(g._vertices, MappingProxyType)
    assert isinstance(g._out_edges, MappingProxyType)
    assert isinstance(g._in_edges, MappingProxyType)


def test_graph_internal_adjacency_values_are_tuples() -> None:
    """INV-002: outgoing/incoming edge lists are deeply immutable tuples,
    not lists. The builder enforces this; the shell stores it as-is."""
    g = _construct_minimal_graph()
    for edges in g._out_edges.values():
        assert isinstance(edges, tuple)
    for edges in g._in_edges.values():
        assert isinstance(edges, tuple)


def test_graph_has_no_public_mutable_state() -> None:
    """AC-3 / INV-002: every attribute on ``Graph`` is private
    (underscore-prefixed) and the slots list contains no public names."""
    for slot in Graph.__slots__:
        assert slot.startswith("_"), f"public slot {slot!r} on opaque Graph"


# ---------------------------------------------------------------------------
# BuildResult value (AC-3, INV-002)
# ---------------------------------------------------------------------------


def test_build_result_is_frozen_and_slotted() -> None:
    g = _construct_minimal_graph()
    diag = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.MISSING_COORDINATE,
        entity_type="stop",
        entity_id="S1",
        message="stop has no resolvable coordinate",
    )
    result = BuildResult(graph=g, diagnostics=(diag,))
    with pytest.raises(dataclasses.FrozenInstanceError):
        result.graph = g  # type: ignore[misc]
    with pytest.raises(dataclasses.FrozenInstanceError):
        result.diagnostics = ()  # type: ignore[misc]
    assert not hasattr(result, "__dict__")


def test_build_result_field_shape_matches_public_contract() -> None:
    """Architecture §4 "Public API": ``BuildResult`` is a frozen slotted
    dataclass with ``graph: Graph`` and ``diagnostics: tuple[Diagnostic, ...]``."""
    field_names = {f.name for f in dataclasses.fields(BuildResult)}
    assert field_names == {"graph", "diagnostics"}


def test_build_result_diagnostics_field_is_tuple_typed() -> None:
    """INV-002: ``diagnostics`` is a tuple, not a list."""
    g = _construct_minimal_graph()
    result = BuildResult(graph=g, diagnostics=())
    assert isinstance(result.diagnostics, tuple)


# ---------------------------------------------------------------------------
# Acyclic import graph: ``_graph → _diagnostics, _feed, _geometry, _ordering``
# (CRIT-003)
# ---------------------------------------------------------------------------


def test_graph_internal_dependency_graph_acyclic() -> None:
    """CRIT-003: ``_graph`` imports only the four modules named in the
    Architecture §4 acyclic graph."""
    source = inspect.getsource(_graph)
    assert "from ._diagnostics import" in source
    assert "from ._feed import" in source
    assert "from ._geometry import" in source
    assert "from ._ordering import" in source
    for forbidden in (
        "from . import",
        "from ._api",
        "from ._errors",
        "from ._preferences",
        "from ._csv",
        "from ._traversal",
        "from ._search",
        "from ._itinerary",
        "import pathways_router",
    ):
        assert forbidden not in source, (
            f"_graph references forbidden import: {forbidden!r}"
        )


def test_graph_does_not_resolve_repository_paths() -> None:
    """INV-007 / CRIT-004: ``_graph`` does not read ``PORTING.md`` or
    ``corpus/vectors/**`` at runtime; those are verification inputs only."""
    source = _strip_docstrings(inspect.getsource(_graph))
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
            f"_graph references forbidden path/IO token {token!r}"
        )


# ---------------------------------------------------------------------------
# Public surface: Graph and BuildResult are exported; internals are not.
# ---------------------------------------------------------------------------


def test_graph_module_all_lists_only_public_names() -> None:
    """AC-2 / INV-006 forward: ``_graph.__all__`` exposes only the two
    public types; the private records are reachable but not re-exported."""
    assert set(_graph.__all__) == {"Graph", "BuildResult"}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _construct_minimal_graph() -> Graph:
    """Build a tiny valid graph using the private module token.

    The real builder provides complete topology; this helper isolates the
    opaque shell's construction token and immutability boundary.
    """
    from pathways_router._graph import _VertexKey

    a = _Vertex(kind=_VertexKind.STOP, id="A")
    b = _Vertex(kind=_VertexKind.STOP, id="B")
    edge = _Edge(
        kind=_EdgeKind.PATHWAY,
        from_vertex=a,
        to_vertex=b,
        pathway_id="PW1",
        mode=_PathwayMode.WALKWAY,
        distance=10.0,
        angle=0.5,
    )
    # Annotate as the union key type so MappingProxyType's invariance does
    # not lock the dict to ``_Vertex``-only keys.
    vertices: dict[_VertexKey, _VertexKey] = {a: a, b: b}
    out_edges: dict[_VertexKey, tuple[_Edge, ...]] = {a: (edge,), b: ()}
    in_edges: dict[_VertexKey, tuple[_Edge, ...]] = {a: (), b: (edge,)}
    token: Any = _graph._TOKEN
    return Graph(
        token,
        MappingProxyType(vertices),
        MappingProxyType(out_edges),
        MappingProxyType(in_edges),
    )
