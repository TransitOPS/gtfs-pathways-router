"""Atomic Python-local property reproducer publication.

This test helper owns only ``python/.artifacts/property``.  It neither invokes
an external oracle nor writes any repository-shared corpus input.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from pathways_router._compat import PACKAGE_VERSION

__all__ = ["write_property_reproducer"]

_SAFE_FILE_COMPONENT = re.compile(r"[^A-Za-z0-9_.-]+")


def _default_artifact_directory() -> Path:
    return Path(__file__).resolve().parents[2] / ".artifacts" / "property"


def _artifact_name(nodeid: str) -> str:
    safe = _SAFE_FILE_COMPONENT.sub("_", nodeid).strip("._")
    if not safe:
        safe = hashlib.sha256(nodeid.encode("utf-8")).hexdigest()
    return f"{safe}.json"


def _fsync_directory(directory: Path) -> None:
    """Persist the rename where the platform supports directory fsync."""
    try:
        descriptor = os.open(directory, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(descriptor)
    except OSError:
        pass
    finally:
        os.close(descriptor)


def write_property_reproducer(
    *,
    nodeid: str,
    drawn_input: Mapping[str, Any],
    expected: Mapping[str, Any],
    reproduce: str,
    artifact_directory: Path | None = None,
) -> Path:
    """Atomically replace one complete local final-example JSON artifact.

    Callers invoke this only after Hypothesis has completed shrinking.  The
    optional directory is a test seam for the filesystem boundary; production
    calls use the package-local artifact directory.
    """
    if not nodeid:
        raise ValueError("nodeid must not be empty")
    if not reproduce:
        raise ValueError("reproduce must not be empty")
    directory = artifact_directory or _default_artifact_directory()
    directory.mkdir(parents=True, exist_ok=True)
    destination = directory / _artifact_name(nodeid)
    payload = {
        "package_version": PACKAGE_VERSION,
        "test_nodeid": nodeid,
        "drawn_input": dict(drawn_input),
        "expected": dict(expected),
        "hypothesis_reproduce": reproduce,
    }
    encoded = (json.dumps(payload, sort_keys=True, ensure_ascii=True) + "\n").encode(
        "utf-8"
    )
    descriptor, temporary_name = tempfile.mkstemp(
        prefix=f".{destination.name}.", suffix=".tmp", dir=directory
    )
    temporary = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(encoded)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, destination)
        _fsync_directory(directory)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise
    return destination
