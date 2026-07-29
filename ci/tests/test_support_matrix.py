"""Structural assertions over the committed support manifest."""

import json
import re
from pathlib import Path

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
