# ruff: noqa: E501
"""Distribution and clean-installed-wheel checks for the publishable package."""

from __future__ import annotations

import os
import subprocess
import sys
import tarfile
import venv
import zipfile
from email import message_from_bytes
from pathlib import Path

_PUBLIC_EXPORTS = [
    "Row",
    "DiagnosticSeverity",
    "DiagnosticCode",
    "Diagnostic",
    "RelativeDirection",
    "Step",
    "Itinerary",
    "WalkPreferences",
    "WheelchairPreferences",
    "ElevatorAccessibilityPreferences",
    "ElevatorPreferences",
    "Preferences",
    "Feed",
    "Graph",
    "LoadResult",
    "BuildResult",
    "RouteResult",
    "PathwaysRouterError",
    "RoutingError",
    "NoPathError",
    "SameOriginAndDestinationError",
    "UnknownElementError",
    "FeedFileError",
    "load",
    "load_files",
    "build",
    "plan",
    "route",
]


def _distribution_artifacts(tmp_path: Path) -> tuple[Path, Path]:
    configured_directory = os.environ.get("PATHWAYS_ROUTER_DIST_DIR")
    if configured_directory is None:
        dist_dir = tmp_path / "dist"
        subprocess.run(
            [sys.executable, "-m", "build", "--outdir", str(dist_dir)],
            check=True,
            cwd=Path(__file__).resolve().parents[2],
        )
    else:
        dist_dir = Path(configured_directory)
    wheels = list(dist_dir.glob("pathways_router-0.1.0-*.whl"))
    sdists = list(dist_dir.glob("pathways_router-0.1.0.tar.gz"))
    assert len(wheels) == 1
    assert len(sdists) == 1
    return wheels[0], sdists[0]


def test_archives_contain_only_the_publishable_project(tmp_path: Path) -> None:
    wheel, sdist = _distribution_artifacts(tmp_path)
    with zipfile.ZipFile(wheel) as archive:
        members = set(archive.namelist())
        metadata_name = "pathways_router-0.1.0.dist-info/METADATA"
        assert "pathways_router/py.typed" in members
        assert metadata_name in members
        assert all(
            member.startswith(
                ("pathways_router/", "pathways_router-0.1.0.dist-info/")
            )
            for member in members
        )
        public_modules = {
            Path(member).name
            for member in members
            if member.startswith("pathways_router/") and member.endswith(".py")
        }
        assert public_modules == {"__init__.py"} | {
            f"_{name}.py"
            for name in (
                "api",
                "compat",
                "csv",
                "diagnostics",
                "errors",
                "feed",
                "geometry",
                "graph",
                "itinerary",
                "ordering",
                "preferences",
                "search",
                "traversal",
            )
        }
        metadata = message_from_bytes(archive.read(metadata_name))
        assert metadata["Name"] == "pathways-router"
        assert metadata["Version"] == "0.1.0"
        assert metadata["Requires-Python"] == ">=3.11"
        requirements = metadata.get_all("Requires-Dist") or []
        assert all("extra == 'dev'" in requirement for requirement in requirements)

    with tarfile.open(sdist, "r:gz") as archive:
        sdist_members = [
            member.name for member in archive.getmembers() if member.isfile()
        ]
    root = "pathways_router-0.1.0/"
    assert sdist_members
    assert all(member.startswith(root) for member in sdist_members)
    allowed = (
        "src/pathways_router/",
        "tests/",
        "README.md",
        "LICENSE",
        ".gitignore",
        "PKG-INFO",
        "pyproject.toml",
        "tox.ini",
    )
    relative_members = [member.removeprefix(root) for member in sdist_members]
    assert all(member.startswith(allowed) for member in relative_members)
    assert "CONTRACT.md" not in relative_members
    assert "PORTING.md" not in relative_members
    assert not any(
        {".artifacts", "__pycache__", ".tox"}.intersection(Path(member).parts)
        for member in relative_members
    )


def test_clean_installed_wheel_runs_public_and_file_facades(tmp_path: Path) -> None:
    wheel, _ = _distribution_artifacts(tmp_path)
    environment = tmp_path / "installed"
    venv.create(environment, with_pip=True)
    executable = environment / "bin" / "python"
    assert executable.exists()
    install_environment = {
        key: value for key, value in os.environ.items() if key != "PYTHONPATH"
    }
    subprocess.run(
        [
            str(executable),
            "-m",
            "pip",
            "install",
            "--disable-pip-version-check",
            "--no-deps",
            "--no-index",
            str(wheel),
        ],
        check=True,
        cwd=tmp_path,
        env=install_environment,
    )
    smoke = f'''\\
import importlib.metadata
import importlib.resources
import pathlib
import sys
import tempfile
import pathways_router as router

assert router.__all__ == {_PUBLIC_EXPORTS!r}
assert pathlib.Path(router.__file__).resolve().is_relative_to(pathlib.Path(sys.prefix).resolve())
assert importlib.resources.files("pathways_router").joinpath("py.typed").is_file()
requirements = importlib.metadata.requires("pathways-router") or []
assert all("extra == 'dev'" in requirement for requirement in requirements)
result = router.route(
    stops=[
        {{"stop_id": "A", "stop_lat": 0.0, "stop_lon": 0.0}},
        {{"stop_id": "B", "stop_lat": 0.0, "stop_lon": 0.001}},
    ],
    pathways=[{{"pathway_id": "A-B", "pathway_mode": 1, "from_stop_id": "A", "to_stop_id": "B", "is_bidirectional": 1}}],
    origin_id="A",
    destination_id="B",
)
assert result.itinerary.duration_seconds >= 0
with tempfile.TemporaryDirectory() as temporary:
    directory = pathlib.Path(temporary)
    (directory / "stops.txt").write_text("stop_id,stop_lat,stop_lon\\nA,0,0\\nB,0,0.001\\n", encoding="utf-8")
    (directory / "pathways.txt").write_text("pathway_id,pathway_mode,from_stop_id,to_stop_id,is_bidirectional\\nA-B,1,A,B,1\\n", encoding="utf-8")
    loaded = router.load_files(directory)
    graph = router.build(loaded.feed).graph
    assert router.plan(graph, origin_id="A", destination_id="B").duration_seconds >= 0
'''
    subprocess.run(
        [str(executable), "-I", "-c", smoke],
        check=True,
        cwd=tmp_path,
        env=install_environment,
    )
