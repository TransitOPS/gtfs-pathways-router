"""Structural assertions over the committed support manifest."""

import configparser
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from support_matrix import (
    BeamPair,
    Declarations,
    Manifest,
    NodeRole,
    PythonTarget,
    build_matrices,
    collect_declarations,
    diff_manifest,
    engines_admits_major,
    load_manifest,
    main,
    parse_engines_ranges,
    satisfies_tilde_gt,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
MANIFEST_PATH = REPO_ROOT / "ci" / "support-matrix.json"

DOTTED_VERSION = re.compile(r"^\d+\.\d+\.\d+$")
# OTP publishes four-component patch releases (for example 26.2.5.21), so the
# BEAM manifest must admit three or four components while still rejecting
# ranges and "latest".
OTP_VERSION = re.compile(r"^\d+\.\d+\.\d+(\.\d+)?$")


def read_manifest_json() -> dict[str, Any]:
    manifest: dict[str, Any] = json.loads(MANIFEST_PATH.read_text())
    return manifest


def test_manifest_parses_with_version_and_sections() -> None:
    m = read_manifest_json()
    assert m["version"] == 1
    assert "beam" in m
    assert "python" in m
    assert "node" in m


def test_exactly_one_primary_beam_pair() -> None:
    pairs = read_manifest_json()["beam"]["pairs"]
    primaries = [p for p in pairs if p["primary"]]
    assert len(primaries) == 1


def test_beam_pairs_cover_at_least_two_elixir_minors() -> None:
    pairs = read_manifest_json()["beam"]["pairs"]
    minors = {".".join(p["elixir"].split(".")[:2]) for p in pairs}
    assert len(minors) >= 2


def test_beam_versions_are_exact_dotted() -> None:
    pairs = read_manifest_json()["beam"]["pairs"]
    for p in pairs:
        assert DOTTED_VERSION.match(p["elixir"]), f"bad elixir: {p['elixir']}"
        assert OTP_VERSION.match(p["otp"]), f"bad otp: {p['otp']}"


def test_exactly_one_python_quality_target_and_it_is_lowest() -> None:
    targets = read_manifest_json()["python"]["targets"]
    quality = [t for t in targets if t["quality"]]
    assert len(quality) == 1
    versions = [tuple(int(x) for x in t["version"].split(".")) for t in targets]
    quality_version = tuple(int(x) for x in quality[0]["version"].split("."))
    assert quality_version == min(versions)


def test_python_tox_env_matches_version() -> None:
    targets = read_manifest_json()["python"]["targets"]
    for t in targets:
        major, minor = t["version"].split(".")
        expected = f"ci-py{major}{minor}"
        assert t["tox_env"] == expected, f"{t['tox_env']} != {expected}"


def test_six_node_roles_with_unique_identifiers() -> None:
    roles = read_manifest_json()["node"]["roles"]
    assert len(roles) == 6
    identifiers = [r["role"] for r in roles]
    assert len(set(identifiers)) == 6


def test_node_role_setup_version_and_check_latest_agree_with_exact() -> None:
    roles = read_manifest_json()["node"]["roles"]
    for r in roles:
        if r["exact"]:
            assert r["setup_version"] == r["floor"]
            assert r["check_latest"] is False
        else:
            assert r["setup_version"] == f"{r['major']}.x"
            assert r["check_latest"] is True


class TestSatisfiesTildeGt:
    def test_two_component_admits_same_minor(self) -> None:
        assert satisfies_tilde_gt("~> 1.19", "1.19.4") is True

    def test_two_component_admits_higher_minor(self) -> None:
        assert satisfies_tilde_gt("~> 1.19", "1.20.2") is True

    def test_two_component_rejects_lower_minor(self) -> None:
        assert satisfies_tilde_gt("~> 1.19", "1.18.4") is False

    def test_two_component_rejects_next_major(self) -> None:
        assert satisfies_tilde_gt("~> 1.19", "2.0.0") is False

    def test_three_component_admits_same_patch(self) -> None:
        assert satisfies_tilde_gt("~> 1.19.0", "1.19.7") is True

    def test_three_component_rejects_next_minor(self) -> None:
        assert satisfies_tilde_gt("~> 1.19.0", "1.20.0") is False

    def test_raises_on_wrong_operator(self) -> None:
        with pytest.raises(ValueError):
            satisfies_tilde_gt(">= 1.19", "1.19.4")

    def test_raises_on_malformed_version(self) -> None:
        with pytest.raises(ValueError):
            satisfies_tilde_gt("~> 1.19", "1.19.x")


class TestParseEnginesRanges:
    def test_three_bounded_ranges(self) -> None:
        spec = ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27"
        ranges = parse_engines_ranges(spec)
        assert ranges == (
            (">=22.13.0", "<23"),
            (">=24.0.0", "<25"),
            (">=26.0.0", "<27"),
        )

    def test_raises_on_unbounded(self) -> None:
        with pytest.raises(ValueError):
            parse_engines_ranges(">=22")

    def test_raises_on_caret(self) -> None:
        with pytest.raises(ValueError):
            parse_engines_ranges("^22.13.0")


class TestEnginesAdmitsMajor:
    def test_admits_major_26_with_floor(self) -> None:
        spec = ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27"
        assert engines_admits_major(spec, 26, "26.0.0") is True

    def test_rejects_major_25(self) -> None:
        spec = ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27"
        assert engines_admits_major(spec, 25, "25.0.0") is False

    def test_rejects_floor_below_range(self) -> None:
        spec = ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27"
        assert engines_admits_major(spec, 22, "22.0.0") is False


class TestLoadManifest:
    def _write_manifest(self, tmp_path: Path, data: dict[str, Any]) -> Path:
        p = tmp_path / "support-matrix.json"
        p.write_text(json.dumps(data))
        return p

    def _valid_manifest(self) -> dict[str, Any]:
        return {
            "version": 1,
            "beam": {
                "provenance": {"source": "x", "resolved_on": "2026-01-01"},
                "pairs": [
                    {"role": "a", "elixir": "1.19.5", "otp": "26.2.5", "primary": False},
                    {"role": "b", "elixir": "1.20.2", "otp": "28.1.2", "primary": True},
                ],
            },
            "python": {
                "policy": "test",
                "targets": [
                    {"version": "3.11", "tox_env": "ci-py311", "quality": True},
                ],
            },
            "node": {
                "roles": [
                    {"role": "r1", "major": 22, "floor": "22.13.0", "exact": True, "setup_version": "22.13.0", "check_latest": False},
                ],
            },
        }

    def test_raises_on_version_2(self, tmp_path: Path) -> None:
        data = self._valid_manifest()
        data["version"] = 2
        with pytest.raises(ValueError, match="version"):
            load_manifest(self._write_manifest(tmp_path, data))

    def test_raises_on_missing_node(self, tmp_path: Path) -> None:
        data = self._valid_manifest()
        del data["node"]
        with pytest.raises(ValueError, match="node"):
            load_manifest(self._write_manifest(tmp_path, data))

    @pytest.mark.parametrize(
        ("section", "key"),
        (("beam", "pairs"), ("python", "targets"), ("node", "roles")),
    )
    def test_raises_on_missing_nested_list(
        self, tmp_path: Path, section: str, key: str
    ) -> None:
        data = self._valid_manifest()
        del data[section][key]
        with pytest.raises(ValueError, match=rf"{section}\.{key}"):
            load_manifest(self._write_manifest(tmp_path, data))

    @pytest.mark.parametrize(
        ("section", "key"),
        (("beam", "pairs"), ("python", "targets"), ("node", "roles")),
    )
    def test_raises_on_wrong_nested_list_type(
        self, tmp_path: Path, section: str, key: str
    ) -> None:
        data = self._valid_manifest()
        data[section][key] = {}
        with pytest.raises(ValueError, match=rf"{section}\.{key}"):
            load_manifest(self._write_manifest(tmp_path, data))

    def test_raises_on_unknown_top_level_key(self, tmp_path: Path) -> None:
        data = self._valid_manifest()
        data["extra"] = True
        with pytest.raises(ValueError, match="extra"):
            load_manifest(self._write_manifest(tmp_path, data))

    def test_raises_on_duplicate_node_role(self, tmp_path: Path) -> None:
        data = self._valid_manifest()
        data["node"]["roles"].append(
            {"role": "r1", "major": 24, "floor": "24.0.0", "exact": False, "setup_version": "24.x", "check_latest": True}
        )
        with pytest.raises(ValueError, match="r1"):
            load_manifest(self._write_manifest(tmp_path, data))


def test_read_node_roles_reports_timeout(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import support_matrix

    def timeout(*args: Any, **kwargs: Any) -> Any:
        raise subprocess.TimeoutExpired(cmd="node", timeout=30)

    monkeypatch.setattr(subprocess, "run", timeout)
    with pytest.raises(RuntimeError, match="timed out after 30 seconds"):
        support_matrix.read_node_roles(tmp_path)


def _agreeing_fixture() -> tuple[Manifest, Declarations]:
    manifest = Manifest(
        version=1,
        beam=(
            BeamPair(role="1.19-otp-min", elixir="1.19.5", otp="26.2.5", primary=False),
            BeamPair(role="1.20-otp-max", elixir="1.20.2", otp="28.1.2", primary=True),
        ),
        python=(
            PythonTarget(version="3.11", tox_env="ci-py311", quality=True),
            PythonTarget(version="3.12", tox_env="ci-py312", quality=False),
        ),
        node=(
            NodeRole(role="22-floor@22.13.0", major=22, floor="22.13.0", exact=True, setup_version="22.13.0", check_latest=False),
            NodeRole(role="22-latest", major=22, floor="22.13.0", exact=False, setup_version="22.x", check_latest=True),
        ),
    )
    declarations = Declarations(
        python_classifier_versions=("3.11", "3.12"),
        python_requires=">=3.11",
        tox_ci_envs=("ci-py311", "ci-py312"),
        node_engines=">=22.13.0 <23 || >=24.0.0 <25",
        node_required_roles=(
            {"role": "22-floor@22.13.0", "major": 22, "floor": "22.13.0", "exact": True},
            {"role": "22-latest", "major": 22, "floor": "22.13.0", "exact": False},
        ),
        elixir_requirement="~> 1.19",
    )
    return manifest, declarations


class TestDiffManifestAgreeing:
    def test_empty_for_agreeing_fixture(self) -> None:
        manifest, declarations = _agreeing_fixture()
        assert diff_manifest(manifest, declarations) == []


class TestDiffManifestDivergences:
    def _base(self) -> tuple[Manifest, Declarations]:
        return _agreeing_fixture()

    def test_classifier_lists_version_manifest_omits(self) -> None:
        manifest, decl = self._base()
        decl = Declarations(
            python_classifier_versions=("3.11", "3.12", "3.15"),
            python_requires=decl.python_requires,
            tox_ci_envs=decl.tox_ci_envs,
            node_engines=decl.node_engines,
            node_required_roles=decl.node_required_roles,
            elixir_requirement=decl.elixir_requirement,
        )
        divergences = diff_manifest(manifest, decl)
        assert any("3.15" in d for d in divergences)

    def test_manifest_version_below_requires_python_floor(self) -> None:
        manifest = Manifest(
            version=1,
            beam=manifest_beam(),
            python=(
                PythonTarget(version="3.10", tox_env="ci-py310", quality=True),
                PythonTarget(version="3.12", tox_env="ci-py312", quality=False),
            ),
            node=manifest_node(),
        )
        _, decl = self._base()
        divergences = diff_manifest(manifest, decl)
        assert any("3.10" in d and "requires-python" in d for d in divergences)

    def test_target_tox_env_absent_from_tox(self) -> None:
        manifest, decl = self._base()
        decl = Declarations(
            python_classifier_versions=decl.python_classifier_versions,
            python_requires=decl.python_requires,
            tox_ci_envs=("ci-py311",),
            node_engines=decl.node_engines,
            node_required_roles=decl.node_required_roles,
            elixir_requirement=decl.elixir_requirement,
        )
        divergences = diff_manifest(manifest, decl)
        assert any("ci-py312" in d and "tox" in d for d in divergences)

    def test_tox_declares_env_manifest_omits(self) -> None:
        manifest, decl = self._base()
        decl = Declarations(
            python_classifier_versions=decl.python_classifier_versions,
            python_requires=decl.python_requires,
            tox_ci_envs=("ci-py311", "ci-py312", "ci-py315"),
            node_engines=decl.node_engines,
            node_required_roles=decl.node_required_roles,
            elixir_requirement=decl.elixir_requirement,
        )
        divergences = diff_manifest(manifest, decl)
        assert any("ci-py315" in d for d in divergences)

    def test_zero_quality_targets(self) -> None:
        manifest = Manifest(
            version=1,
            beam=manifest_beam(),
            python=(
                PythonTarget(version="3.11", tox_env="ci-py311", quality=False),
                PythonTarget(version="3.12", tox_env="ci-py312", quality=False),
            ),
            node=manifest_node(),
        )
        _, decl = self._base()
        divergences = diff_manifest(manifest, decl)
        assert any("quality" in d for d in divergences)

    def test_two_quality_targets(self) -> None:
        manifest = Manifest(
            version=1,
            beam=manifest_beam(),
            python=(
                PythonTarget(version="3.11", tox_env="ci-py311", quality=True),
                PythonTarget(version="3.12", tox_env="ci-py312", quality=True),
            ),
            node=manifest_node(),
        )
        _, decl = self._base()
        divergences = diff_manifest(manifest, decl)
        assert any("quality" in d for d in divergences)

    def test_node_role_order_differs(self) -> None:
        manifest, decl = self._base()
        manifest = Manifest(
            version=1,
            beam=manifest.beam,
            python=manifest.python,
            node=(manifest.node[1], manifest.node[0]),
        )
        divergences = diff_manifest(manifest, decl)
        assert any("order" in d for d in divergences)

    def test_node_role_floor_differs(self) -> None:
        manifest, decl = self._base()
        manifest = Manifest(
            version=1,
            beam=manifest.beam,
            python=manifest.python,
            node=(
                NodeRole(role="22-floor@22.13.0", major=22, floor="22.14.0", exact=True, setup_version="22.14.0", check_latest=False),
                manifest.node[1],
            ),
        )
        divergences = diff_manifest(manifest, decl)
        assert any("floor" in d for d in divergences)

    def test_check_latest_contradicts_exact(self) -> None:
        manifest, decl = self._base()
        manifest = Manifest(
            version=1,
            beam=manifest.beam,
            python=manifest.python,
            node=(
                NodeRole(role="22-floor@22.13.0", major=22, floor="22.13.0", exact=True, setup_version="22.13.0", check_latest=True),
                manifest.node[1],
            ),
        )
        divergences = diff_manifest(manifest, decl)
        assert any("check_latest" in d for d in divergences)

    def test_engines_does_not_admit_role_major(self) -> None:
        manifest, decl = self._base()
        manifest = Manifest(
            version=1,
            beam=manifest.beam,
            python=manifest.python,
            node=(
                NodeRole(role="25-floor@25.0.0", major=25, floor="25.0.0", exact=True, setup_version="25.0.0", check_latest=False),
                manifest.node[1],
            ),
        )
        decl = Declarations(
            python_classifier_versions=decl.python_classifier_versions,
            python_requires=decl.python_requires,
            tox_ci_envs=decl.tox_ci_envs,
            node_engines=">=22.13.0 <23 || >=24.0.0 <25",
            node_required_roles=(
                {"role": "25-floor@25.0.0", "major": 25, "floor": "25.0.0", "exact": True},
                {"role": "22-latest", "major": 22, "floor": "22.13.0", "exact": False},
            ),
            elixir_requirement=decl.elixir_requirement,
        )
        divergences = diff_manifest(manifest, decl)
        assert any("engines" in d for d in divergences)

    def test_missing_engines_node_is_a_divergence(self) -> None:
        manifest, decl = self._base()
        decl = Declarations(
            python_classifier_versions=decl.python_classifier_versions,
            python_requires=decl.python_requires,
            tox_ci_envs=decl.tox_ci_envs,
            node_engines="",
            node_required_roles=decl.node_required_roles,
            elixir_requirement=decl.elixir_requirement,
        )
        divergences = diff_manifest(manifest, decl)
        assert "engines.node is missing or empty" in divergences

    def test_beam_elixir_fails_requirement(self) -> None:
        manifest, decl = self._base()
        manifest = Manifest(
            version=1,
            beam=(
                BeamPair(role="1.18-otp-min", elixir="1.18.4", otp="26.2.5", primary=False),
                BeamPair(role="1.20-otp-max", elixir="1.20.2", otp="28.1.2", primary=True),
            ),
            python=manifest.python,
            node=manifest.node,
        )
        divergences = diff_manifest(manifest, decl)
        assert any("1.18.4" in d for d in divergences)

    def test_all_pairs_share_one_minor(self) -> None:
        manifest, decl = self._base()
        manifest = Manifest(
            version=1,
            beam=(
                BeamPair(role="1.19-otp-min", elixir="1.19.5", otp="26.2.5", primary=False),
                BeamPair(role="1.19-otp-max", elixir="1.19.5", otp="28.1.2", primary=True),
            ),
            python=manifest.python,
            node=manifest.node,
        )
        divergences = diff_manifest(manifest, decl)
        assert any("minor" in d for d in divergences)

    def test_zero_primary_pairs(self) -> None:
        manifest, decl = self._base()
        manifest = Manifest(
            version=1,
            beam=(
                BeamPair(role="1.19-otp-min", elixir="1.19.5", otp="26.2.5", primary=False),
                BeamPair(role="1.20-otp-max", elixir="1.20.2", otp="28.1.2", primary=False),
            ),
            python=manifest.python,
            node=manifest.node,
        )
        divergences = diff_manifest(manifest, decl)
        assert any("primary" in d for d in divergences)

    def test_two_primary_pairs(self) -> None:
        manifest, decl = self._base()
        manifest = Manifest(
            version=1,
            beam=(
                BeamPair(role="1.19-otp-min", elixir="1.19.5", otp="26.2.5", primary=True),
                BeamPair(role="1.20-otp-max", elixir="1.20.2", otp="28.1.2", primary=True),
            ),
            python=manifest.python,
            node=manifest.node,
        )
        divergences = diff_manifest(manifest, decl)
        assert any("primary" in d for d in divergences)


def manifest_beam() -> tuple[BeamPair, ...]:
    return (
        BeamPair(role="1.19-otp-min", elixir="1.19.5", otp="26.2.5", primary=False),
        BeamPair(role="1.20-otp-max", elixir="1.20.2", otp="28.1.2", primary=True),
    )


def manifest_node() -> tuple[NodeRole, ...]:
    return (
        NodeRole(role="22-floor@22.13.0", major=22, floor="22.13.0", exact=True, setup_version="22.13.0", check_latest=False),
        NodeRole(role="22-latest", major=22, floor="22.13.0", exact=False, setup_version="22.x", check_latest=True),
    )


class TestCollectDeclarations:
    def test_expands_brace_factor_in_tox_section(self, tmp_path: Path) -> None:
        (tmp_path / "python").mkdir()
        (tmp_path / "python" / "pyproject.toml").write_text(
            '[project]\nrequires-python = ">=3.11"\nclassifiers = [\n'
            '  "Programming Language :: Python :: 3.11",\n'
            '  "Programming Language :: Python :: 3.12",\n]\n'
        )
        (tmp_path / "python" / "tox.ini").write_text(
            "[tox]\nenvlist = ci-py{311,312}\n\n"
            "[testenv:ci-py{311,312}]\ndeps = pytest>=8\ncommands = pytest\n"
        )
        (tmp_path / "javascript").mkdir()
        (tmp_path / "javascript" / "package.json").write_text(
            json.dumps({"engines": {"node": ">=22.13.0 <23"}})
        )
        (tmp_path / "elixir").mkdir()
        (tmp_path / "elixir" / "mix.exs").write_text('elixir: "~> 1.19"\n')

        def stub_reader(repo_root: Path) -> tuple[dict[str, object], ...]:
            return ({"role": "r1", "major": 22, "floor": "22.13.0", "exact": True},)

        decl = collect_declarations(tmp_path, node_roles_reader=stub_reader)
        assert "ci-py311" in decl.tox_ci_envs
        assert "ci-py312" in decl.tox_ci_envs


def _full_manifest() -> Manifest:
    return Manifest(
        version=1,
        beam=(
            BeamPair(role="1.19-otp-min", elixir="1.19.5", otp="26.2.5", primary=False),
            BeamPair(role="1.19-otp-max", elixir="1.19.5", otp="28.1.2", primary=False),
            BeamPair(role="1.20-otp-min", elixir="1.20.2", otp="27.3.4", primary=False),
            BeamPair(role="1.20-otp-max", elixir="1.20.2", otp="29.0.1", primary=True),
        ),
        python=(
            PythonTarget(version="3.11", tox_env="ci-py311", quality=True),
            PythonTarget(version="3.12", tox_env="ci-py312", quality=False),
            PythonTarget(version="3.13", tox_env="ci-py313", quality=False),
            PythonTarget(version="3.14", tox_env="ci-py314", quality=False),
        ),
        node=(
            NodeRole(role="22-floor@22.13.0", major=22, floor="22.13.0", exact=True, setup_version="22.13.0", check_latest=False),
            NodeRole(role="22-latest", major=22, floor="22.13.0", exact=False, setup_version="22.x", check_latest=True),
            NodeRole(role="24-floor@24.0.0", major=24, floor="24.0.0", exact=True, setup_version="24.0.0", check_latest=False),
            NodeRole(role="24-latest", major=24, floor="24.0.0", exact=False, setup_version="24.x", check_latest=True),
            NodeRole(role="26-floor@26.0.0", major=26, floor="26.0.0", exact=True, setup_version="26.0.0", check_latest=False),
            NodeRole(role="26-latest", major=26, floor="26.0.0", exact=False, setup_version="26.x", check_latest=True),
        ),
    )


class TestBuildMatrices:
    def test_emits_exactly_eight_documented_keys(self) -> None:
        matrices = build_matrices(_full_manifest())
        assert set(matrices.keys()) == {
            "beam-compat-matrix",
            "beam-primary-elixir",
            "beam-primary-otp",
            "beam-primary-role",
            "python-matrix",
            "python-quality-version",
            "node-matrix",
            "node-latest-matrix",
        }

    def test_beam_compat_excludes_primary_and_preserves_order(self) -> None:
        matrices = build_matrices(_full_manifest())
        include = matrices["beam-compat-matrix"]["include"]
        assert [e["role"] for e in include] == ["1.19-otp-min", "1.19-otp-max", "1.20-otp-min"]
        assert matrices["beam-primary-elixir"] == "1.20.2"
        assert matrices["beam-primary-otp"] == "29.0.1"
        assert matrices["beam-primary-role"] == "1.20-otp-max"

    def test_node_matrix_six_entries_with_check_latest(self) -> None:
        matrices = build_matrices(_full_manifest())
        include = matrices["node-matrix"]["include"]
        assert len(include) == 6
        assert [e["role"] for e in include] == [
            "22-floor@22.13.0", "22-latest",
            "24-floor@24.0.0", "24-latest",
            "26-floor@26.0.0", "26-latest",
        ]
        latest_true = [e for e in include if e["check_latest"] is True]
        assert len(latest_true) == 3
        assert all("latest" in e["role"] for e in latest_true)

    def test_node_latest_matrix_contains_only_check_latest_roles(self) -> None:
        matrices = build_matrices(_full_manifest())
        include = matrices["node-latest-matrix"]["include"]
        assert [e["role"] for e in include] == ["22-latest", "24-latest", "26-latest"]
        assert [e["setup_version"] for e in include] == ["22.x", "24.x", "26.x"]
        assert all(set(e.keys()) == {"role", "setup_version"} for e in include)

    def test_python_matrix_and_quality_version(self) -> None:
        matrices = build_matrices(_full_manifest())
        include = matrices["python-matrix"]["include"]
        assert len(include) == 4
        assert include[0] == {"version": "3.11", "tox_env": "ci-py311"}
        assert matrices["python-quality-version"] == "3.11"


def _make_fixture_tree(tmp_path: Path, manifest_data: dict[str, Any], tox_envs: list[str]) -> Path:
    (tmp_path / "ci").mkdir(exist_ok=True)
    (tmp_path / "ci" / "support-matrix.json").write_text(json.dumps(manifest_data))

    (tmp_path / "python").mkdir(exist_ok=True)
    classifiers = ",\n".join(
        f'  "Programming Language :: Python :: {t["version"]}"'
        for t in manifest_data["python"]["targets"]
    )
    (tmp_path / "python" / "pyproject.toml").write_text(
        f'[project]\nrequires-python = ">=3.11"\nclassifiers = [\n{classifiers},\n]\n'
    )
    tox_sections = "\n".join(
        f"[testenv:{env}]\ndeps = pytest>=8\ncommands = pytest\n"
        for env in tox_envs
    )
    (tmp_path / "python" / "tox.ini").write_text(
        f"[tox]\nenvlist = {','.join(tox_envs)}\n\n{tox_sections}"
    )

    (tmp_path / "javascript").mkdir(exist_ok=True)
    (tmp_path / "javascript" / "package.json").write_text(
        json.dumps({"engines": {"node": ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27"}})
    )

    (tmp_path / "elixir").mkdir(exist_ok=True)
    (tmp_path / "elixir" / "mix.exs").write_text('elixir: "~> 1.19"\n')

    (tmp_path / "javascript" / "scripts").mkdir(exist_ok=True)
    roles_json = json.dumps([
        {"role": r["role"], "major": r["major"], "floor": r["floor"], "exact": r["exact"]}
        for r in manifest_data["node"]["roles"]
    ])
    (tmp_path / "javascript" / "scripts" / "verify-node-evidence.mjs").write_text(
        f"export const REQUIRED_NODE_ROLES = {roles_json};\n"
    )
    return tmp_path


def _fixture_manifest_data() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(MANIFEST_PATH.read_text())
    return data


class TestMainCheck:
    def test_returns_zero_for_agreeing_fixture(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        data = _fixture_manifest_data()
        tox_envs = [t["tox_env"] for t in data["python"]["targets"]]
        _make_fixture_tree(tmp_path, data, tox_envs)

        import support_matrix
        monkeypatch.setattr(support_matrix, "read_node_roles", lambda repo_root: tuple(
            {"role": r["role"], "major": r["major"], "floor": r["floor"], "exact": r["exact"]}
            for r in data["node"]["roles"]
        ))

        result = main(["check"], repo_root=tmp_path)
        assert result == 0

    def test_returns_one_for_diverging_fixture(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> None:
        data = _fixture_manifest_data()
        _make_fixture_tree(tmp_path, data, ["ci-py311"])

        import support_matrix
        monkeypatch.setattr(support_matrix, "read_node_roles", lambda repo_root: tuple(
            {"role": r["role"], "major": r["major"], "floor": r["floor"], "exact": r["exact"]}
            for r in data["node"]["roles"]
        ))

        result = main(["check"], repo_root=tmp_path)
        assert result == 1
        captured = capsys.readouterr()
        assert "ci-py312" in captured.out

    def test_unknown_subcommand_returns_nonzero(self, tmp_path: Path) -> None:
        assert main(["bogus"], repo_root=tmp_path) != 0


class TestMainEmit:
    def test_writes_eight_single_line_entries(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        data = _fixture_manifest_data()
        tox_envs = [t["tox_env"] for t in data["python"]["targets"]]
        _make_fixture_tree(tmp_path, data, tox_envs)

        import support_matrix
        monkeypatch.setattr(support_matrix, "read_node_roles", lambda repo_root: tuple(
            {"role": r["role"], "major": r["major"], "floor": r["floor"], "exact": r["exact"]}
            for r in data["node"]["roles"]
        ))

        out_file = tmp_path / "output.txt"
        result = main(["emit", "--output", str(out_file)], repo_root=tmp_path)
        assert result == 0

        lines = out_file.read_text().strip().split("\n")
        assert len(lines) == 8

        keys = []
        for line in lines:
            key, _, value = line.partition("=")
            keys.append(key)
            if key in ("beam-compat-matrix", "python-matrix", "node-matrix", "node-latest-matrix"):
                parsed = json.loads(value)
                assert isinstance(parsed["include"], list)

        assert keys == [
            "beam-compat-matrix",
            "beam-primary-elixir",
            "beam-primary-otp",
            "beam-primary-role",
            "python-matrix",
            "python-quality-version",
            "node-matrix",
            "node-latest-matrix",
        ]

    def test_appends_not_truncates(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        data = _fixture_manifest_data()
        tox_envs = [t["tox_env"] for t in data["python"]["targets"]]
        _make_fixture_tree(tmp_path, data, tox_envs)

        import support_matrix
        monkeypatch.setattr(support_matrix, "read_node_roles", lambda repo_root: tuple(
            {"role": r["role"], "major": r["major"], "floor": r["floor"], "exact": r["exact"]}
            for r in data["node"]["roles"]
        ))

        out_file = tmp_path / "output.txt"
        out_file.write_text("existing=value\n")
        result = main(["emit", "--output", str(out_file)], repo_root=tmp_path)
        assert result == 0
        lines = out_file.read_text().strip().split("\n")
        assert lines[0] == "existing=value"
        assert len(lines) == 9

    def test_missing_output_returns_nonzero(self, tmp_path: Path) -> None:
        assert main(["emit"], repo_root=tmp_path) != 0


TOX_INI_PATH = REPO_ROOT / "python" / "tox.ini"

EXPECTED_TOX_COMMANDS: dict[str, str] = {
    "testenv:py{311,312,313,314}": (
        "pytest tests/unit tests/integration tests/property --shared-mode=standalone -q"
    ),
    "testenv:parity": (
        "pytest tests/unit tests/integration tests/corpus --shared-mode=repository -q"
    ),
    "testenv:release": (
        "python -m build --outdir {envtmpdir}/dist\n"
        "python -m twine check {envtmpdir}/dist/*\n"
        "python -m pip install --force-reinstall --no-deps {envtmpdir}/dist/pathways_router-0.1.0-py3-none-any.whl\n"
        "pytest tests/integration/test_distribution.py --shared-mode=standalone -q\n"
        "mypy --strict tests/integration/typecheck_consumer.py\n"
        "pytest tests/unit tests/integration tests/corpus --shared-mode=repository -q"
    ),
}


def _parse_tox() -> configparser.ConfigParser:
    parser = configparser.ConfigParser(interpolation=None)
    parser.read(TOX_INI_PATH)
    return parser


class TestToxEnvironments:
    def test_ci_env_exists_for_every_manifest_target(self) -> None:
        targets = read_manifest_json()["python"]["targets"]
        parser = _parse_tox()
        envlist = parser.get("tox", "envlist")
        factors = _tox_factors(parser)
        for t in targets:
            env = t["tox_env"]
            assert env.startswith("ci-py")
            factor = env.removeprefix("ci-py")
            assert factor in factors
            assert f"ci-py{{{','.join(factors)}}}" in envlist or env in envlist
            section = f"testenv:ci-py{{{','.join(factors)}}}"
            assert parser.has_section(section), f"missing section {section}"

    def test_ci_env_commands_have_repository_mode_corpus_and_junit(self) -> None:
        parser = _parse_tox()
        section = "testenv:ci-py{311,312,313,314}"
        commands = parser.get(section, "commands")
        assert "--shared-mode=repository" in commands
        assert "tests/corpus" in commands
        assert "--junitxml=" in commands
        assert ".artifacts" in commands

    def test_ci_env_pip_constraint_uses_toxinidir_outside_env_substitution(self) -> None:
        parser = _parse_tox()
        section = "testenv:ci-py{311,312,313,314}"
        setenv = parser.get(section, "setenv")
        assert "PIP_CONSTRAINT" in setenv
        value = setenv.split("=", 1)[1].strip()
        assert value.endswith("{env:PATHWAYS_ROUTER_CONSTRAINTS:ci/constraints.txt}")
        assert value.startswith("{toxinidir}/../")
        assert "{toxinidir}" not in value.split("{env:")[1]

    def test_standalone_environments_byte_identical_to_expected(self) -> None:
        parser = _parse_tox()
        for section, expected in EXPECTED_TOX_COMMANDS.items():
            actual = parser.get(section, "commands").strip()
            assert actual == expected, f"{section} commands drifted"

    def test_passenv_declared_in_quality_environments(self) -> None:
        parser = _parse_tox()
        for section in ("testenv:lint", "testenv:type", "testenv:package", "testenv:performance"):
            passenv = parser.get(section, "passenv")
            assert "PIP_CONSTRAINT" in passenv, f"{section} missing PIP_CONSTRAINT in passenv"


def _tox_factors(parser: configparser.ConfigParser) -> list[str]:
    sections: list[str] = parser.sections()
    for section in sections:
        if section.startswith("testenv:ci-py{"):
            inner = section.split("{")[1].rstrip("}")
            return inner.split(",")
    return []


PACKAGE_JSON_PATH = REPO_ROOT / "javascript" / "package.json"

EXPECTED_UNCHANGED_SCRIPTS: dict[str, str] = {
    "test": "node --test --test-concurrency=1 'test/unit/*.test.js' 'test/distribution/*.test.js'",
    "test:perf": "node --test test/performance/build.test.js",
    "lint": "eslint .",
    "typecheck": "tsc --noEmit",
    "release:check": "node scripts/release-check.mjs",
}


def _load_package_json() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(PACKAGE_JSON_PATH.read_text())
    return data


class TestPackageJsonScripts:
    def test_package_json_test_ci_names_six_directories_as_glob_patterns(self) -> None:
        scripts = _load_package_json()["scripts"]
        cmd = scripts["test:ci"]
        for directory in ("unit", "release", "integration", "property", "corpus", "distribution"):
            assert f"'test/{directory}/**/*.test.js'" in cmd, f"missing glob for {directory}"

    def test_package_json_test_ci_sets_concurrency_one(self) -> None:
        scripts = _load_package_json()["scripts"]
        assert "--test-concurrency=1" in scripts["test:ci"]

    def test_package_json_test_ci_declares_spec_and_junit_reporters(self) -> None:
        scripts = _load_package_json()["scripts"]
        cmd = scripts["test:ci"]
        assert "--test-reporter=spec --test-reporter-destination=stdout" in cmd
        assert (
            "--test-reporter=junit "
            "--test-reporter-destination=.artifacts/junit-node.xml"
        ) in cmd

    def test_package_json_test_ci_contains_no_release_check(self) -> None:
        scripts = _load_package_json()["scripts"]
        cmd = scripts["test:ci"]
        assert "release-check" not in cmd
        assert "release:check" not in cmd

    def test_package_json_test_browser_names_both_browser_test_files(self) -> None:
        scripts = _load_package_json()["scripts"]
        cmd = scripts["test:browser"]
        assert "test/browser/native/native.test.js" in cmd
        assert "test/browser/bundled/bundled.test.js" in cmd

    def test_package_json_existing_scripts_unchanged(self) -> None:
        scripts = _load_package_json()["scripts"]
        for name, expected in EXPECTED_UNCHANGED_SCRIPTS.items():
            assert scripts[name] == expected, f"script {name!r} drifted"


CONSTRAINTS_PATH = REPO_ROOT / "ci" / "constraints.txt"
CONSTRAINTS_LATEST_PATH = REPO_ROOT / "ci" / "constraints-latest.txt"
PIN_RE = re.compile(r"^[A-Za-z0-9_.-]+==[0-9][^\s]*$")
EXPECTED_PINS = {"tox", "pytest", "hypothesis", "build", "twine", "mypy", "ruff", "pyyaml", "types-PyYAML"}


def _requirement_lines(path: Path) -> list[str]:
    return [
        line.strip()
        for line in path.read_text().splitlines()
        if line.strip() and not line.strip().startswith("#")
    ]


class TestConstraints:
    def test_every_line_is_strict_pin(self) -> None:
        for line in _requirement_lines(CONSTRAINTS_PATH):
            assert PIN_RE.match(line), f"not a strict pin: {line!r}"

    def test_pinned_set_equals_expected(self) -> None:
        names = {line.split("==")[0] for line in _requirement_lines(CONSTRAINTS_PATH)}
        assert names == EXPECTED_PINS

    def test_constraints_latest_has_no_requirements(self) -> None:
        assert _requirement_lines(CONSTRAINTS_LATEST_PATH) == []
