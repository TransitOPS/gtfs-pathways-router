"""Unit tests for diagnostic enums and the immutable ``Diagnostic`` value.

Covers AC-4, AC-5, INV-002, CRIT-006, CRIT-012.
"""

from __future__ import annotations

import dataclasses
from types import MappingProxyType
from typing import Any

import pytest

from pathways_router import Diagnostic, DiagnosticCode, DiagnosticSeverity


def test_severity_is_closed_error_warning_pair() -> None:
    assert DiagnosticSeverity.ERROR.value == "error"
    assert DiagnosticSeverity.WARNING.value == "warning"
    assert {member.value for member in DiagnosticSeverity} == {"error", "warning"}


def test_diagnostic_code_enum_has_exactly_nine_closed_values() -> None:
    expected = {
        "blank_pathway_id",
        "invalid_endpoint_location_type",
        "missing_endpoint",
        "unknown_pathway_mode",
        "invalid_wheelchair_boarding",
        "missing_coordinate",
        "unresolvable_level",
        "orphan_boarding_area",
        "ill_formed_id",
    }
    actual = {member.name: member.value for member in DiagnosticCode}
    assert set(actual) == {
        "BLANK_PATHWAY_ID",
        "INVALID_ENDPOINT_LOCATION_TYPE",
        "MISSING_ENDPOINT",
        "UNKNOWN_PATHWAY_MODE",
        "INVALID_WHEELCHAIR_BOARDING",
        "MISSING_COORDINATE",
        "UNRESOLVABLE_LEVEL",
        "ORPHAN_BOARDING_AREA",
        "ILL_FORMED_ID",
    }
    assert set(actual.values()) == expected


def test_ill_formed_id_code_value_and_message_contract() -> None:
    """ILL_FORMED_ID is WARNING severity with the fixed message from the
    ordering-v1 feed-boundary rule (D5: diagnostics, not build abort)."""
    assert DiagnosticCode.ILL_FORMED_ID.value == "ill_formed_id"
    diag = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.ILL_FORMED_ID,
        entity_type="stop",
        entity_id="\ud800",
        message="Entity id is not valid UTF-8",
    )
    assert diag.severity is DiagnosticSeverity.WARNING
    assert diag.message == "Entity id is not valid UTF-8"


def test_diagnostic_dataclass_is_frozen_and_slotted() -> None:
    fields = {f.name for f in dataclasses.fields(Diagnostic)}
    assert fields == {
        "severity",
        "code",
        "entity_type",
        "entity_id",
        "message",
        "detail",
    }
    # frozen=True is enforced by dataclass; verify behavior empirically below.
    diag = Diagnostic(
        severity=DiagnosticSeverity.ERROR,
        code=DiagnosticCode.MISSING_ENDPOINT,
        entity_type="stop",
        entity_id="S1",
        message="missing endpoint",
    )
    with pytest.raises(dataclasses.FrozenInstanceError):
        diag.message = "changed"  # type: ignore[misc]
    with pytest.raises(dataclasses.FrozenInstanceError):
        diag.detail = {}  # type: ignore[misc]
    assert hasattr(Diagnostic, "__slots__")
    assert "message" in Diagnostic.__slots__


def test_diagnostic_detail_defaults_to_none() -> None:
    diag = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.BLANK_PATHWAY_ID,
        entity_type="pathway",
        entity_id=None,
        message="blank id",
    )
    assert diag.detail is None
    assert diag.entity_id is None


def test_diagnostic_detail_is_frozen_mapping_proxy_with_strings() -> None:
    source = {"count": 3, "label": "stop"}
    diag = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.ORPHAN_BOARDING_AREA,
        entity_type="boarding_area",
        entity_id="BA1",
        message="orphan",
        detail=source,
    )
    assert isinstance(diag.detail, MappingProxyType)
    assert diag.detail == {"count": 3, "label": "stop"}


def test_diagnostic_detail_is_deeply_frozen_against_caller_mutation() -> None:
    nested_mapping: dict[str, Any] = {"inner": {"deep": "value"}}
    inner_tuple = ({"k": "v"},)
    source: dict[str, Any] = {"a": nested_mapping, "t": inner_tuple}
    diag = Diagnostic(
        severity=DiagnosticSeverity.ERROR,
        code=DiagnosticCode.UNRESOLVABLE_LEVEL,
        entity_type="level",
        entity_id="L1",
        message="bad",
        detail=source,
    )
    # Mutating the caller-owned mappings cannot change the diagnostic.
    nested_mapping["inner"]["added"] = True
    nested_mapping["new"] = "x"
    source["brand_new"] = "x"
    assert diag.detail is not None
    assert dict(diag.detail) == {"a": {"inner": {"deep": "value"}}, "t": ({"k": "v"},)}
    # The inner mappings must themselves be MappingProxyType, not dict aliases.
    inner_a = diag.detail["a"]
    assert isinstance(inner_a, MappingProxyType)
    inner_a_inner = inner_a["inner"]
    assert isinstance(inner_a_inner, MappingProxyType)
    t_value = diag.detail["t"]
    assert isinstance(t_value, tuple)
    assert isinstance(t_value[0], MappingProxyType)


def test_diagnostic_detail_tuples_are_copied_not_aliased() -> None:
    source_tuple = ({"x": 1}, {"y": 2})
    diag = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.MISSING_COORDINATE,
        entity_type="stop",
        entity_id="S2",
        message="no coord",
        detail={"coords": source_tuple},
    )
    assert diag.detail is not None
    coords = diag.detail["coords"]
    assert isinstance(coords, tuple)
    # Each nested mapping is rebuilt as an immutable proxy.
    for item in coords:
        assert isinstance(item, MappingProxyType)


def test_diagnostic_detail_with_none_passthrough() -> None:
    diag = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.INVALID_WHEELCHAIR_BOARDING,
        entity_type="stop",
        entity_id="S3",
        message="bad boarding",
        detail={"reason": None, "value_count": 2},
    )
    assert diag.detail is not None
    assert diag.detail["reason"] is None
    assert diag.detail["value_count"] == 2
    # Mutable nested values are rejected even when other entries are valid.
    with pytest.raises(TypeError):
        Diagnostic(
            severity=DiagnosticSeverity.WARNING,
            code=DiagnosticCode.INVALID_WHEELCHAIR_BOARDING,
            entity_type="stop",
            entity_id="S3",
            message="bad boarding",
            detail={"values": [1, 2]},
        )


def test_scalar_detail_values_round_trip() -> None:
    diag = Diagnostic(
        severity=DiagnosticSeverity.ERROR,
        code=DiagnosticCode.UNKNOWN_PATHWAY_MODE,
        entity_type="pathway",
        entity_id="P1",
        message="bad mode",
        detail={"mode": 99, "name": "walk", "flag": True, "ratio": 0.5},
    )
    assert diag.detail is not None
    assert diag.detail["mode"] == 99
    assert diag.detail["name"] == "walk"
    assert diag.detail["flag"] is True
    assert diag.detail["ratio"] == 0.5


@pytest.mark.parametrize(
    "bad_detail",
    [
        {"k": [1, 2, 3]},
        {"k": {1, 2, 3}},
        {"k": object()},
        [1, 2, 3],
        {1, 2},
        object(),
    ],
)
def test_unsupported_mutable_or_custom_detail_raises_type_error(
    bad_detail: object,
) -> None:
    with pytest.raises(TypeError):
        Diagnostic(
            severity=DiagnosticSeverity.ERROR,
            code=DiagnosticCode.BLANK_PATHWAY_ID,
            entity_type="pathway",
            entity_id=None,
            message="bad detail",
            detail=bad_detail,  # type: ignore[arg-type]
        )


def test_non_string_key_in_detail_mapping_raises_type_error() -> None:
    with pytest.raises(TypeError):
        Diagnostic(
            severity=DiagnosticSeverity.ERROR,
            code=DiagnosticCode.BLANK_PATHWAY_ID,
            entity_type="pathway",
            entity_id=None,
            message="bad key",
            detail={1: "one"},  # type: ignore[dict-item]
        )


def test_nested_unsupported_value_raises_type_error() -> None:
    with pytest.raises(TypeError):
        Diagnostic(
            severity=DiagnosticSeverity.ERROR,
            code=DiagnosticCode.BLANK_PATHWAY_ID,
            entity_type="pathway",
            entity_id=None,
            message="nested bad",
            detail={"outer": {"inner": [1, 2]}},  # inner list is mutable
        )


def test_diagnostic_equality_compares_frozen_state() -> None:
    diag1 = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.MISSING_ENDPOINT,
        entity_type="stop",
        entity_id="S4",
        message="x",
        detail={"a": 1, "b": (1, 2)},
    )
    diag2 = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.MISSING_ENDPOINT,
        entity_type="stop",
        entity_id="S4",
        message="x",
        detail={"a": 1, "b": (1, 2)},
    )
    assert diag1 == diag2
    # The detail attribute of each is its own immutable proxy, not an alias.
    assert diag1.detail is not diag2.detail
    assert diag1.detail is not None
    assert diag2.detail is not None
    assert diag1.detail == diag2.detail
