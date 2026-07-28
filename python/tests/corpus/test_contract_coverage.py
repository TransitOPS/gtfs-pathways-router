"""Contract-registry and marker/corpus coverage accounting."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from tests.conftest import (
    ContractRow,
    SharedPaths,
    collected_contract_ids,
    load_query,
    normalize_contract_reference,
    parse_contract_registry,
    validate_contract_references,
)


def _query_contract_ids(paths: SharedPaths) -> set[str]:
    identifiers: set[str] = set()
    for path in sorted(paths.cases.glob("synthetic/*/queries/*.json")):
        query = load_query(path)
        if query["execution"] == "library":
            identifiers.update(
                normalize_contract_reference(identifier)
                for identifier in query["contract_items"]
            )
    return identifiers


def _parity_ids(rows: dict[str, ContractRow]) -> set[str]:
    return {identifier for identifier, row in rows.items() if row.scope == "parity"}


def test_real_registry_is_exact_and_handles_claim_pipes(
    repository_paths: SharedPaths,
) -> None:
    rows = parse_contract_registry(
        repository_paths.contract.read_text(encoding="utf-8")
    )
    assert len(rows) == 152
    assert rows["C57"].scope == "parity"


def test_subreferences_normalize_and_unknown_ids_fail(
    repository_paths: SharedPaths,
) -> None:
    assert normalize_contract_reference("C57.1") == "C57"
    assert normalize_contract_reference("C57.2") == "C57"
    rows = parse_contract_registry(
        repository_paths.contract.read_text(encoding="utf-8")
    )
    with pytest.raises(ValueError, match="unknown contract reference"):
        validate_contract_references({normalize_contract_reference("C999")}, rows)


def test_registry_parser_rejects_missing_rows() -> None:
    with pytest.raises(ValueError, match="exactly C1-C152"):
        parse_contract_registry("| C1 | claim | parity | source | |\n")


@pytest.mark.parametrize(
    "mutation",
    [
        {"version": 2},
        {"execution": "unknown"},
        {"request": {"from": "A"}},
        {"request": {"from": "A", "to": "B", "wheelchair": 1, "preferences": {}}},
        {"expected": {"source": "unknown"}},
        {"contract_items": ["not-a-contract-id"]},
    ],
)
def test_local_malformed_query_shapes_fail_closed(
    tmp_path: Path, mutation: dict[str, object]
) -> None:
    query: dict[str, object] = {
        "version": 1,
        "id": "local",
        "execution": "library",
        "request": {"from": "A", "to": "B", "wheelchair": False, "preferences": {}},
        "contract_items": ["C57"],
        "expected": {
            "source": "hand-computed",
            "distance_tolerance_meters": 0.0,
            "itinerary": {},
            "error": None,
        },
    }
    query.update(mutation)
    path = tmp_path / "malformed.json"
    path.write_text(json.dumps(query), encoding="utf-8")
    with pytest.raises(ValueError):
        load_query(path)


def test_repository_parity_coverage_is_complete(
    repository_paths: SharedPaths, request: pytest.FixtureRequest
) -> None:
    rows = parse_contract_registry(
        repository_paths.contract.read_text(encoding="utf-8")
    )
    covered = _query_contract_ids(repository_paths) | collected_contract_ids(
        request.session.items
    )
    required = _parity_ids(rows)
    validate_contract_references(covered, rows)
    assert required.issubset(covered), (
        f"uncovered parity contract IDs: {sorted(required.difference(covered))}"
    )
    assert len(required) == 96


def test_reference_only_queries_do_not_contribute_coverage(
    repository_paths: SharedPaths,
) -> None:
    reference = next(repository_paths.cases.glob("external/*/queries/*failure*.json"))
    query = load_query(reference)
    assert query["execution"] == "reference-only"
