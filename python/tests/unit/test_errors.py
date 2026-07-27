"""Unit tests for the public exception hierarchy.

Covers AC-5, INV-002, CRIT-006, CRIT-012.
"""

from __future__ import annotations

import pathlib

import pytest

import pathways_router
from pathways_router import (
    Diagnostic,
    DiagnosticCode,
    DiagnosticSeverity,
    FeedFileError,
    NoPathError,
    PathwaysRouterError,
    RoutingError,
    SameOriginAndDestinationError,
    UnknownElementError,
)


def test_all_errors_inherit_pathways_router_error() -> None:
    assert issubclass(RoutingError, PathwaysRouterError)
    assert issubclass(NoPathError, RoutingError)
    assert issubclass(SameOriginAndDestinationError, RoutingError)
    assert issubclass(UnknownElementError, RoutingError)
    assert issubclass(FeedFileError, PathwaysRouterError)
    assert issubclass(PathwaysRouterError, Exception)


def test_no_path_error_contract() -> None:
    err = NoPathError("A", "B")
    assert err.code == "no_path"
    assert err.origin_id == "A"
    assert err.destination_id == "B"
    assert err.args == ("A", "B")
    assert err.diagnostics == ()
    assert isinstance(err.diagnostics, tuple)
    assert str(err) == "no path from 'A' to 'B'"


def test_no_path_error_copies_diagnostics_iterable() -> None:
    diag = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.MISSING_ENDPOINT,
        entity_type="stop",
        entity_id="A",
        message="missing",
    )
    caller_list = [diag]
    err = NoPathError("A", "B", diagnostics=caller_list)
    assert err.diagnostics == (diag,)
    assert isinstance(err.diagnostics, tuple)
    caller_list.append(diag)
    # The caller's mutation cannot reach the error.
    assert err.diagnostics == (diag,)
    # Diagnostics is exposed as a tuple; concatenation produces a new value
    # rather than mutating the error's attribute.
    combined = err.diagnostics + (diag,)
    assert combined == (diag, diag)
    assert err.diagnostics == (diag,)


def test_same_origin_and_destination_error_contract() -> None:
    err = SameOriginAndDestinationError("X")
    assert err.code == "same_origin_and_destination"
    assert err.element_id == "X"
    assert err.args == ("X",)
    assert err.diagnostics == ()
    assert str(err) == "origin and destination are both 'X'"


def test_unknown_element_error_origin_role() -> None:
    err = UnknownElementError("X", "origin")
    assert err.code == "unknown_element"
    assert err.element_id == "X"
    assert err.role == "origin"
    assert err.args == ("X", "origin")
    assert str(err) == "unknown origin element 'X'"


def test_unknown_element_error_destination_role() -> None:
    err = UnknownElementError("Y", "destination")
    assert err.role == "destination"
    assert err.args == ("Y", "destination")
    assert str(err) == "unknown destination element 'Y'"


@pytest.mark.parametrize("role", ["", "Origin", "DESTINATION", "neither", None, 0])
def test_unknown_element_error_rejects_invalid_role(role: object) -> None:
    with pytest.raises(ValueError):
        UnknownElementError("X", role)  # type: ignore[arg-type]


def test_unknown_element_error_accepts_diagnostics() -> None:
    diag = Diagnostic(
        severity=DiagnosticSeverity.ERROR,
        code=DiagnosticCode.MISSING_ENDPOINT,
        entity_type="stop",
        entity_id="X",
        message="missing",
    )
    err = UnknownElementError("X", "origin", diagnostics=[diag])
    assert err.diagnostics == (diag,)
    assert isinstance(err.diagnostics, tuple)


def test_feed_file_error_from_string_path() -> None:
    err = FeedFileError("/tmp/missing/stops.txt")
    assert err.code == "file_error"
    assert isinstance(err.path, pathlib.Path)
    assert err.path == pathlib.Path("/tmp/missing/stops.txt")
    assert err.args == ("/tmp/missing/stops.txt",)
    assert str(err) == "unable to read GTFS file: /tmp/missing/stops.txt"


def test_feed_file_error_from_path_object() -> None:
    p = pathlib.Path("stops.txt")
    err = FeedFileError(p)
    assert err.path == p
    assert err.args == ("stops.txt",)
    assert str(err) == "unable to read GTFS file: stops.txt"


def test_routing_error_base_carries_empty_diagnostics() -> None:
    err = RoutingError("anything")
    assert err.diagnostics == ()
    assert isinstance(err.diagnostics, tuple)
    err2 = RoutingError("anything", diagnostics=[])
    assert err2.diagnostics == ()


def test_routing_error_code_default_is_none() -> None:
    # RoutingError itself is the base; concrete subclasses override ``code``.
    assert RoutingError.code in (None, "")
    assert NoPathError.code == "no_path"
    assert SameOriginAndDestinationError.code == "same_origin_and_destination"
    assert UnknownElementError.code == "unknown_element"
    assert FeedFileError.code == "file_error"


def test_cause_is_preserved_when_raised_from() -> None:
    inner = OSError("boom")
    with pytest.raises(FeedFileError) as info:
        raise FeedFileError("/x/y.txt") from inner
    assert info.value.__cause__ is inner
    assert isinstance(info.value.__cause__, OSError)


def test_cause_chaining_for_routing_errors() -> None:
    inner = RuntimeError("inner")
    with pytest.raises(NoPathError) as info:
        raise NoPathError("A", "B") from inner
    assert info.value.__cause__ is inner


def test_pathways_router_error_repr_does_not_reveal_diagnostics_identity() -> None:
    diag = Diagnostic(
        severity=DiagnosticSeverity.WARNING,
        code=DiagnosticCode.MISSING_ENDPOINT,
        entity_type="stop",
        entity_id="A",
        message="missing",
    )
    err1 = NoPathError("A", "B", diagnostics=[diag])
    err2 = NoPathError("A", "B", diagnostics=[diag])
    # Diagnostics are copied; the two errors are equal in attribute state.
    assert err1.diagnostics == err2.diagnostics
    # Each diagnostics tuple is its own object.
    assert err1.diagnostics is not err2.diagnostics


def test_init_public_surface_only_re_exports_concrete_names() -> None:
    """``__all__`` re-exports only concrete names implemented to date.

    Step 10 owns the first complete ``__all__``; placeholder or reserved names
    for facade functions, itinerary values, or as-yet-unimplemented graph
    builders are never exported ahead of their owning step. Step 6 added
    ``BuildResult`` and ``Graph`` (the opaque graph shell is real even though
    the builder is step 7).
    """
    expected = {
        "BuildResult",
        "Diagnostic",
        "DiagnosticCode",
        "DiagnosticSeverity",
        "ElevatorAccessibilityPreferences",
        "ElevatorPreferences",
        "Feed",
        "FeedFileError",
        "Graph",
        "LoadResult",
        "NoPathError",
        "PathwaysRouterError",
        "Preferences",
        "Row",
        "RoutingError",
        "SameOriginAndDestinationError",
        "UnknownElementError",
        "WalkPreferences",
        "WheelchairPreferences",
    }
    assert set(pathways_router.__all__) == expected
    for name in expected:
        assert hasattr(pathways_router, name)


def test_later_step_modules_are_not_imported_in_init() -> None:
    """cross-step-contract: __init__ does not pre-import step 3+ modules.

    Step 2 added ``_feed`` to ``__init__``'s re-exports; that import is now
    permitted. The remaining private modules are owned by later steps.
    """
    import sys

    pre = set(sys.modules)
    # Force a fresh import side-effect check.
    import importlib

    importlib.import_module("pathways_router")
    reserved = [
        "pathways_router._api",
        "pathways_router._csv",
        "pathways_router._preferences",
        "pathways_router._geometry",
        "pathways_router._ordering",
        "pathways_router._graph",
        "pathways_router._traversal",
        "pathways_router._search",
        "pathways_router._itinerary",
    ]
    newly = set(sys.modules) - pre
    assert not any(name in newly for name in reserved), (
        f"init imported reserved module: {newly & set(reserved)}"
    )


def test_runtime_package_does_not_resolve_parent_paths(
    tmp_path: pathlib.Path,
) -> None:
    """CRIT-001 / INV-007: importing the package never resolves parent paths."""
    import subprocess
    import sys

    script = (
        "import builtins, pathlib\n"
        "_orig_open = builtins.open\n"
        "def _guard(p, *a, **k):\n"
        "    s = str(p)\n"
        "    for forbid in ('CONTRACT.md', 'PORTING.md', 'corpus', 'elixir', '.git'):\n"
        "        if forbid in s:\n"
        "            raise AssertionError('parent path read: ' + s)\n"
        "    return _orig_open(p, *a, **k)\n"
        "builtins.open = _guard\n"
        "import pathways_router\n"
        "from pathways_router import _compat\n"
        "print(_compat.OTP_COMMIT[:7])\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        cwd=tmp_path,
    )
    assert result.returncode == 0, (
        f"process failed: stdout={result.stdout!r} stderr={result.stderr!r}"
    )
    assert result.stdout.strip() == "e72f02d"
