"""Structural assertions over the committed support manifest."""

import json
import re
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from support_matrix import (
    BeamPair,
    Declarations,
    Manifest,
    NodeRole,
    PythonTarget,
    collect_declarations,
    diff_manifest,
    engines_admits_major,
    load_manifest as load_manifest_validated,
    parse_engines_ranges,
    satisfies_tilde_gt,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
MANIFEST_PATH = REPO_ROOT / "ci" / "support-matrix.json"

DOTTED_VERSION = re.compile(r"^\d+\.\d+\.\d+$")


def load_manifest() -> dict:
    return json.loads(MANIFEST_PATH.read_text())


def test_manifest_parses_with_version_and_sections():
    m = load_manifest()
    assert m["version"] == 1
    assert "beam" in m
    assert "python" in m
    assert "node" in m


def test_exactly_one_primary_beam_pair():
    pairs = load_manifest()["beam"]["pairs"]
    primaries = [p for p in pairs if p["primary"]]
    assert len(primaries) == 1


def test_beam_pairs_cover_at_least_two_elixir_minors():
    pairs = load_manifest()["beam"]["pairs"]
    minors = {".".join(p["elixir"].split(".")[:2]) for p in pairs}
    assert len(minors) >= 2


def test_beam_versions_are_exact_dotted():
    pairs = load_manifest()["beam"]["pairs"]
    for p in pairs:
        assert DOTTED_VERSION.match(p["elixir"]), f"bad elixir: {p['elixir']}"
        assert DOTTED_VERSION.match(p["otp"]), f"bad otp: {p['otp']}"


def test_exactly_one_python_quality_target_and_it_is_lowest():
    targets = load_manifest()["python"]["targets"]
    quality = [t for t in targets if t["quality"]]
    assert len(quality) == 1
    versions = [tuple(int(x) for x in t["version"].split(".")) for t in targets]
    quality_version = tuple(int(x) for x in quality[0]["version"].split("."))
    assert quality_version == min(versions)


def test_python_tox_env_matches_version():
    targets = load_manifest()["python"]["targets"]
    for t in targets:
        major, minor = t["version"].split(".")
        expected = f"ci-py{major}{minor}"
        assert t["tox_env"] == expected, f"{t['tox_env']} != {expected}"


def test_six_node_roles_with_unique_identifiers():
    roles = load_manifest()["node"]["roles"]
    assert len(roles) == 6
    identifiers = [r["role"] for r in roles]
    assert len(set(identifiers)) == 6


def test_node_role_setup_version_and_check_latest_agree_with_exact():
    roles = load_manifest()["node"]["roles"]
    for r in roles:
        if r["exact"]:
            assert r["setup_version"] == r["floor"]
            assert r["check_latest"] is False
        else:
            assert r["setup_version"] == f"{r['major']}.x"
            assert r["check_latest"] is True


class TestSatisfiesTildeGt:
    def test_two_component_admits_same_minor(self):
        assert satisfies_tilde_gt("~> 1.19", "1.19.4") is True

    def test_two_component_admits_higher_minor(self):
        assert satisfies_tilde_gt("~> 1.19", "1.20.2") is True

    def test_two_component_rejects_lower_minor(self):
        assert satisfies_tilde_gt("~> 1.19", "1.18.4") is False

    def test_two_component_rejects_next_major(self):
        assert satisfies_tilde_gt("~> 1.19", "2.0.0") is False

    def test_three_component_admits_same_patch(self):
        assert satisfies_tilde_gt("~> 1.19.0", "1.19.7") is True

    def test_three_component_rejects_next_minor(self):
        assert satisfies_tilde_gt("~> 1.19.0", "1.20.0") is False

    def test_raises_on_wrong_operator(self):
        with pytest.raises(ValueError):
            satisfies_tilde_gt(">= 1.19", "1.19.4")

    def test_raises_on_malformed_version(self):
        with pytest.raises(ValueError):
            satisfies_tilde_gt("~> 1.19", "1.19.x")


class TestParseEnginesRanges:
    def test_three_bounded_ranges(self):
        spec = ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27"
        ranges = parse_engines_ranges(spec)
        assert ranges == (
            (">=22.13.0", "<23"),
            (">=24.0.0", "<25"),
            (">=26.0.0", "<27"),
        )

    def test_raises_on_unbounded(self):
        with pytest.raises(ValueError):
            parse_engines_ranges(">=22")

    def test_raises_on_caret(self):
        with pytest.raises(ValueError):
            parse_engines_ranges("^22.13.0")


class TestEnginesAdmitsMajor:
    def test_admits_major_26_with_floor(self):
        spec = ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27"
        assert engines_admits_major(spec, 26, "26.0.0") is True

    def test_rejects_major_25(self):
        spec = ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27"
        assert engines_admits_major(spec, 25, "25.0.0") is False

    def test_rejects_floor_below_range(self):
        spec = ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27"
        assert engines_admits_major(spec, 22, "22.0.0") is False


class TestLoadManifest:
    def _write_manifest(self, tmp_path: Path, data: dict) -> Path:
        p = tmp_path / "support-matrix.json"
        p.write_text(json.dumps(data))
        return p

    def _valid_manifest(self) -> dict:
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

    def test_raises_on_version_2(self, tmp_path):
        data = self._valid_manifest()
        data["version"] = 2
        with pytest.raises(ValueError, match="version"):
            load_manifest_validated(self._write_manifest(tmp_path, data))

    def test_raises_on_missing_node(self, tmp_path):
        data = self._valid_manifest()
        del data["node"]
        with pytest.raises(ValueError, match="node"):
            load_manifest_validated(self._write_manifest(tmp_path, data))

    def test_raises_on_unknown_top_level_key(self, tmp_path):
        data = self._valid_manifest()
        data["extra"] = True
        with pytest.raises(ValueError, match="extra"):
            load_manifest_validated(self._write_manifest(tmp_path, data))

    def test_raises_on_duplicate_node_role(self, tmp_path):
        data = self._valid_manifest()
        data["node"]["roles"].append(
            {"role": "r1", "major": 24, "floor": "24.0.0", "exact": False, "setup_version": "24.x", "check_latest": True}
        )
        with pytest.raises(ValueError, match="r1"):
            load_manifest_validated(self._write_manifest(tmp_path, data))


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
    def test_empty_for_agreeing_fixture(self):
        manifest, declarations = _agreeing_fixture()
        assert diff_manifest(manifest, declarations) == []


class TestDiffManifestDivergences:
    def _base(self) -> tuple[Manifest, Declarations]:
        return _agreeing_fixture()

    def test_classifier_lists_version_manifest_omits(self):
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

    def test_manifest_version_below_requires_python_floor(self):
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

    def test_target_tox_env_absent_from_tox(self):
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

    def test_tox_declares_env_manifest_omits(self):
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

    def test_zero_quality_targets(self):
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

    def test_two_quality_targets(self):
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

    def test_node_role_order_differs(self):
        manifest, decl = self._base()
        manifest = Manifest(
            version=1,
            beam=manifest.beam,
            python=manifest.python,
            node=(manifest.node[1], manifest.node[0]),
        )
        divergences = diff_manifest(manifest, decl)
        assert any("order" in d for d in divergences)

    def test_node_role_floor_differs(self):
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

    def test_check_latest_contradicts_exact(self):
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

    def test_engines_does_not_admit_role_major(self):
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

    def test_beam_elixir_fails_requirement(self):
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

    def test_all_pairs_share_one_minor(self):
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

    def test_zero_primary_pairs(self):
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

    def test_two_primary_pairs(self):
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
    def test_expands_brace_factor_in_tox_section(self, tmp_path):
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

        def stub_reader(repo_root: Path):
            return ({"role": "r1", "major": 22, "floor": "22.13.0", "exact": True},)

        decl = collect_declarations(tmp_path, node_roles_reader=stub_reader)
        assert "ci-py311" in decl.tox_ci_envs
        assert "ci-py312" in decl.tox_ci_envs
