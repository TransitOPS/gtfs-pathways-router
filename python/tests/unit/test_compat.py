"""Unit tests for foundational compatibility constants.

Covers AC-32, INV-001, INV-002, CRIT-001, CRIT-011, CRIT-012 for step 1.
"""

from __future__ import annotations

import inspect
import pathlib

import pytest

from pathways_router import _compat


def test_package_version_is_first_release() -> None:
    assert _compat.PACKAGE_VERSION == "0.1.0"


def test_pinned_otp_commit_identity() -> None:
    # INV-001: the Python port targets exactly this pinned OTP commit.
    assert _compat.OTP_COMMIT == "e72f02dcf071292eb5c82e03eb3613a30cf3a9ed"


def test_pinned_otp_serialization_format_recorded() -> None:
    # AC-32: OTP pin/format versions are recorded independently of checkout paths.
    assert _compat.OTP_SERIALIZATION_VERSION_ID == 244
    assert isinstance(_compat.OTP_REQUIRED_JDK, int)
    assert _compat.OTP_REQUIRED_JDK >= 21


def test_supported_contract_registry_version_recorded() -> None:
    # The library targets the full C1-C152 / D1-D9 registry.
    assert _compat.SUPPORTED_CONTRACT_VERSION == "C1-C152;D1-D9"


def test_supported_corpus_query_version_recorded() -> None:
    # corpus/cases/** carries version-1 queries.
    assert _compat.SUPPORTED_CORPUS_QUERY_VERSION == 1


def test_supported_ordering_version_recorded() -> None:
    # corpus/vectors/ordering-v1.json is the only supported grammar version.
    # The version identifier is the string "ordering-v1", matching the vectors
    # file's ordering_version field (not an int that would never match it).
    assert _compat.SUPPORTED_ORDERING_VERSION == "ordering-v1"
    assert isinstance(_compat.SUPPORTED_ORDERING_VERSION, str)


def test_compat_constants_are_immodule_level_scalars() -> None:
    # CRIT-011 / INV-002: each declared constant is a deeply immutable scalar.
    constants = {
        name: getattr(_compat, name)
        for name in dir(_compat)
        if name.isupper() and not name.startswith("_")
    }
    assert constants, "expected at least one UPPER compatibility constant"
    for name, value in constants.items():
        assert isinstance(value, (str, int)), f"{name}={value!r} is not a scalar"


def test_compat_does_not_resolve_repository_paths() -> None:
    """CRIT-001 / CRIT-011: no runtime path lookup; no parent-file discovery."""
    source = inspect.getsource(_compat)
    forbidden = ["__file__", "os.path", "pathlib.Path", "Path(", "getcwd", "resolve("]
    for token in forbidden:
        assert token not in source, (
            f"_compat.py references forbidden path token {token!r}"
        )


def test_compat_does_not_import_filesystem_modules() -> None:
    source = inspect.getsource(_compat)
    assert "import os" not in source
    assert "from os " not in source
    assert "import pathlib" not in source
    assert "from pathlib" not in source


def test_compat_does_not_open_or_read_files() -> None:
    source = inspect.getsource(_compat)
    assert "open(" not in source
    assert "read_text" not in source
    assert "read_bytes" not in source


def test_repo_contract_pin_matches_python_record() -> None:
    """Cross-step-contract: Python's pinned OTP commit must equal the shared pin.

    The runtime constant must match the value the corpus carries, but the
    library never reads that file at runtime. We read it here only inside the
    test to assert cross-artifact agreement.
    """
    repo_root = pathlib.Path(__file__).resolve().parents[3]
    pin_path = repo_root / "corpus" / "otp-pin.json"
    if not pin_path.exists():
        pytest.skip("corpus/otp-pin.json absent in this checkout")
    import json

    pin = json.loads(pin_path.read_text())
    assert pin["commit"] == _compat.OTP_COMMIT
    assert pin["serialization_version_id"] == _compat.OTP_SERIALIZATION_VERSION_ID
