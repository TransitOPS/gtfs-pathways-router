"""Shared corpus fixtures with explicit repository and standalone postures.

Repository parity intentionally resolves its inputs from ``python/`` rather than
the process working directory.  Standalone collection exits before calculating
that parent path so an extracted wheel cannot accidentally acquire repository
coverage from its build environment.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest

_PINNED_OTP_COMMIT = "e72f02dcf071292eb5c82e03eb3613a30cf3a9ed"
_ORDERING_VERSION = "ordering-v1"
_CORPUS_TEST_DIRECTORY = Path("tests") / "corpus"
_CONTRACT_ID = re.compile(r"^C([1-9]|[1-9][0-9]|1[0-4][0-9]|15[0-2])$")
_DIVERGENCE_ID = re.compile(r"^D[1-9]$")
_REFERENCE = re.compile(r"^(C[0-9]+)(?:\.[0-9]+)?$")


@dataclass(frozen=True, slots=True)
class SharedPaths:
    root: Path
    contract: Path
    porting: Path
    pin: Path
    vectors: Path
    cases: Path


@dataclass(frozen=True, slots=True)
class ContractRow:
    identifier: str
    scope: str
    verified: str


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--shared-mode",
        choices=("repository", "standalone"),
        default="repository",
        help="repository parity (default) or an extracted-package standalone run",
    )


def pytest_configure(config: pytest.Config) -> None:
    config.addinivalue_line(
        "markers", "contract(*ids): literal C1-C152 or D1-D9 contract references"
    )


def _is_corpus_item(item: pytest.Item) -> bool:
    try:
        return (
            _CORPUS_TEST_DIRECTORY
            in Path(str(item.fspath))
            .relative_to(Path(str(item.config.rootpath)))
            .parents
            or Path(str(item.fspath)).relative_to(Path(str(item.config.rootpath)))
            == _CORPUS_TEST_DIRECTORY
        )
    except ValueError:
        return False


def pytest_collection_modifyitems(
    config: pytest.Config, items: list[pytest.Item]
) -> None:
    """Represent standalone parity as one honest skip, never many skips."""
    if config.getoption("--shared-mode") != "standalone":
        return
    corpus_items = [item for item in items if _is_corpus_item(item)]
    sentinel = next(
        (
            item
            for item in corpus_items
            if item.name == "test_standalone_parity_is_unavailable"
        ),
        None,
    )
    if sentinel is None:
        return
    deselected = [item for item in corpus_items if item is not sentinel]
    if deselected:
        config.hook.pytest_deselected(items=deselected)
        items[:] = [item for item in items if item not in deselected]
    sentinel.add_marker(
        pytest.mark.skip(
            reason="shared corpus parity requires --shared-mode=repository; "
            "standalone packages do not probe a repository parent"
        )
    )


def shared_paths(config: pytest.Config) -> SharedPaths:
    """Resolve and validate all canonical repository inputs fail-closed."""
    if config.getoption("--shared-mode") != "repository":
        raise RuntimeError("standalone mode must not resolve repository parent paths")
    project = Path(str(config.rootpath)).resolve()
    root = project.parent
    paths = SharedPaths(
        root=root,
        contract=root / "CONTRACT.md",
        porting=root / "PORTING.md",
        pin=root / "corpus" / "otp-pin.json",
        vectors=root / "corpus" / "vectors" / "ordering-v1.json",
        cases=root / "corpus" / "cases",
    )
    required_paths = (
        paths.contract,
        paths.porting,
        paths.pin,
        paths.vectors,
        paths.cases,
    )
    missing = [
        str(path) for path in required_paths if not path.is_file() and not path.is_dir()
    ]
    if missing:
        raise pytest.UsageError(
            "repository parity shared input missing: " + ", ".join(missing)
        )
    pin = _read_json(paths.pin)
    if pin.get("commit") != _PINNED_OTP_COMMIT:
        raise pytest.UsageError("repository parity OTP pin commit is unsupported")
    if pin.get("ordering_version") != _ORDERING_VERSION:
        raise pytest.UsageError(
            "repository parity OTP pin ordering version is unsupported"
        )
    vectors = _read_json(paths.vectors)
    if (
        vectors.get("format") != 1
        or vectors.get("ordering_version") != _ORDERING_VERSION
    ):
        raise pytest.UsageError(
            "repository parity ordering vectors are missing or unsupported"
        )
    normative = vectors.get("normative")
    conformance = vectors.get("conformance")
    if not isinstance(normative, dict) or not isinstance(conformance, dict):
        raise pytest.UsageError("repository parity ordering vectors are incomplete")
    if (
        any(
            not isinstance(normative.get(key), list) or not normative[key]
            for key in ("encode", "reject", "order", "weight_encode")
        )
        or not isinstance(conformance.get("generator"), dict)
        or any(
            not isinstance(conformance.get(key), list) or not conformance[key]
            for key in ("encode", "order")
        )
    ):
        raise pytest.UsageError("repository parity ordering vectors are incomplete")
    if "## Ordering (ordering-v1)" not in paths.porting.read_text(encoding="utf-8"):
        raise pytest.UsageError("repository parity porting guide lacks ordering-v1")
    parse_contract_registry(paths.contract.read_text(encoding="utf-8"))
    return paths


@pytest.fixture(scope="session")
def repository_paths(pytestconfig: pytest.Config) -> SharedPaths:
    return shared_paths(pytestconfig)


def _read_json(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise pytest.UsageError(f"invalid shared JSON {path}: {exc}") from exc
    if not isinstance(value, dict):
        raise pytest.UsageError(f"shared JSON root must be an object: {path}")
    return value


def parse_contract_registry(text: str) -> dict[str, ContractRow]:
    """Parse claim rows without treating claim-text pipes as table columns."""
    rows: dict[str, ContractRow] = {}
    divergences: set[str] = set()
    in_divergences = False
    for raw in text.splitlines():
        if raw == "## Divergences":
            in_divergences = True
            continue
        if not raw.startswith("|"):
            continue
        parts = [part.strip() for part in raw.strip().strip("|").split("|")]
        if not parts or parts[0] in {"id", "ID", "---"}:
            continue
        identifier = parts[0]
        if _CONTRACT_ID.fullmatch(identifier):
            if len(parts) < 4:
                raise ValueError(f"malformed contract row: {identifier}")
            if identifier in rows:
                raise ValueError(f"duplicate contract row: {identifier}")
            rows[identifier] = ContractRow(identifier, parts[-3], parts[-2])
        elif in_divergences and _DIVERGENCE_ID.fullmatch(identifier):
            divergences.add(identifier)
    expected = {f"C{number}" for number in range(1, 153)}
    if set(rows) != expected:
        raise ValueError("contract registry must contain exactly C1-C152")
    if divergences != {f"D{number}" for number in range(1, 10)}:
        raise ValueError("contract registry must contain exactly D1-D9")
    return rows


def normalize_contract_reference(identifier: str) -> str:
    if _DIVERGENCE_ID.fullmatch(identifier):
        return identifier
    match = _REFERENCE.fullmatch(identifier)
    if match is None:
        raise ValueError(f"unknown contract reference: {identifier}")
    return match.group(1)


def validate_contract_references(
    identifiers: set[str], rows: dict[str, ContractRow]
) -> None:
    unknown = {identifier for identifier in identifiers if identifier.startswith("C")}
    unknown.difference_update(rows)
    if unknown:
        raise ValueError(f"unknown contract reference(s): {sorted(unknown)}")


def collected_contract_ids(items: list[pytest.Item]) -> set[str]:
    """Read literal markers only from runnable collected tests."""
    identifiers: set[str] = set()
    for item in items:
        if item.get_closest_marker("skip") or item.get_closest_marker("skipif"):
            continue
        for marker in item.iter_markers("contract"):
            for value in marker.args:
                if not isinstance(value, str):
                    raise ValueError("contract marker IDs must be strings")
                identifiers.add(normalize_contract_reference(value))
    return identifiers


def load_query(path: Path) -> dict[str, Any]:
    query = _read_json(path)
    required = {"version", "id", "execution", "request", "contract_items", "expected"}
    missing = required.difference(query)
    if missing:
        raise ValueError(f"query {path} missing required member(s): {sorted(missing)}")
    if query["version"] != 1:
        raise ValueError(f"query {path} has unsupported version")
    if not isinstance(query["id"], str) or not query["id"]:
        raise ValueError(f"query {path} has invalid id")
    if query["execution"] not in {"library", "reference-only"}:
        raise ValueError(f"query {path} has invalid execution")
    request = query["request"]
    expected = query["expected"]
    if not isinstance(request, dict) or not isinstance(expected, dict):
        raise ValueError(f"query {path} has invalid request or expected object")
    if not {"from", "to", "wheelchair", "preferences"}.issubset(request):
        raise ValueError(f"query {path} has malformed request")
    if not isinstance(request["from"], str) or not isinstance(request["to"], str):
        raise ValueError(f"query {path} has invalid request endpoints")
    if not isinstance(request["wheelchair"], bool) or not isinstance(
        request["preferences"], dict
    ):
        raise ValueError(f"query {path} has invalid request preferences")
    if expected.get("source") not in {
        "otp-capture",
        "hand-computed",
        "official-septa-gtfs+pinned-otp",
        "reference-only",
    }:
        raise ValueError(f"query {path} has invalid expectation provenance")
    if not {"source", "distance_tolerance_meters", "itinerary", "error"}.issubset(
        expected
    ):
        raise ValueError(f"query {path} has malformed expected shape")
    tolerance = expected["distance_tolerance_meters"]
    if not isinstance(tolerance, (int, float)) or isinstance(tolerance, bool):
        raise ValueError(f"query {path} has invalid distance tolerance")
    if query["execution"] == "library":
        if expected["error"] is not None or not isinstance(expected["itinerary"], dict):
            raise ValueError(f"library query {path} has impossible expected shape")
    elif expected["error"] != "no_route" or expected["itinerary"] is not None:
        raise ValueError(f"reference-only query {path} has impossible expected shape")
    if not isinstance(query["contract_items"], list):
        raise ValueError(f"query {path} has invalid contract items")
    for identifier in query["contract_items"]:
        if not isinstance(identifier, str):
            raise ValueError(f"query {path} has invalid contract item")
        normalize_contract_reference(identifier)
    return query


def pytest_generate_tests(metafunc: pytest.Metafunc) -> None:
    if "corpus_query_path" not in metafunc.fixturenames:
        return
    if metafunc.config.getoption("--shared-mode") != "repository":
        metafunc.parametrize("corpus_query_path", [])
        return
    paths = shared_paths(metafunc.config)
    query_paths = sorted(paths.cases.glob("synthetic/*/queries/*.json"))
    if not query_paths:
        raise pytest.UsageError("repository parity has no synthetic query files")
    for path in query_paths:
        load_query(path)
    metafunc.parametrize(
        "corpus_query_path",
        query_paths,
        ids=[path.stem for path in query_paths],
    )
