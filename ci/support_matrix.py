"""Support-matrix manifest loader, cross-declaration validator, and matrix emitter."""

from __future__ import annotations

import configparser
import json
import re
import subprocess
import sys
import tomllib
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True, slots=True)
class BeamPair:
    role: str
    elixir: str
    otp: str
    primary: bool


@dataclass(frozen=True, slots=True)
class PythonTarget:
    version: str
    tox_env: str
    quality: bool


@dataclass(frozen=True, slots=True)
class NodeRole:
    role: str
    major: int
    floor: str
    exact: bool
    setup_version: str
    check_latest: bool


@dataclass(frozen=True, slots=True)
class Manifest:
    version: int
    beam: tuple[BeamPair, ...]
    python: tuple[PythonTarget, ...]
    node: tuple[NodeRole, ...]


@dataclass(frozen=True, slots=True)
class Declarations:
    python_classifier_versions: tuple[str, ...]
    python_requires: str
    tox_ci_envs: tuple[str, ...]
    node_engines: str
    node_required_roles: tuple[dict[str, object], ...]
    elixir_requirement: str


# A malformed manifest is one failure mode with one exception type: every
# rejection below raises ValueError, including the structural type checks that
# Ruff's TRY004 would rather see as TypeError. Callers catch one class.
_ALLOWED_TOP_LEVEL = frozenset({"version", "beam", "python", "node"})
_REQUIRED_TOP_LEVEL = frozenset({"version", "beam", "python", "node"})


def load_manifest(path: Path) -> Manifest:
    raw = json.loads(path.read_text())

    if not isinstance(raw, dict):
        raise ValueError("manifest must be a JSON object")  # noqa: TRY004

    if raw.get("version") != 1:
        raise ValueError(f"unsupported manifest version: {raw.get('version')}")

    missing = _REQUIRED_TOP_LEVEL - set(raw)
    if missing:
        raise ValueError(f"missing required keys: {sorted(missing)}")

    unexpected = set(raw) - _ALLOWED_TOP_LEVEL
    if unexpected:
        raise ValueError(f"unexpected top-level keys: {sorted(unexpected)}")

    nested_lists: dict[str, list[Any]] = {}
    for section, key in (("beam", "pairs"), ("python", "targets"), ("node", "roles")):
        section_value = raw[section]
        if not isinstance(section_value, dict):
            raise ValueError(f"{section} must be an object")  # noqa: TRY004
        nested_value = section_value.get(key)
        if not isinstance(nested_value, list):
            raise ValueError(f"{section}.{key} must be a list")  # noqa: TRY004
        nested_lists[section] = nested_value

    beam_pairs: list[BeamPair] = []
    beam_roles: set[str] = set()
    for p in nested_lists["beam"]:
        if p["role"] in beam_roles:
            raise ValueError(f"duplicate beam role: {p['role']}")
        beam_roles.add(p["role"])
        beam_pairs.append(BeamPair(role=p["role"], elixir=p["elixir"], otp=p["otp"], primary=p["primary"]))

    python_targets: list[PythonTarget] = []
    python_versions: set[str] = set()
    for t in nested_lists["python"]:
        if t["version"] in python_versions:
            raise ValueError(f"duplicate python version: {t['version']}")
        python_versions.add(t["version"])
        python_targets.append(PythonTarget(version=t["version"], tox_env=t["tox_env"], quality=t["quality"]))

    node_roles: list[NodeRole] = []
    node_role_ids: set[str] = set()
    for r in nested_lists["node"]:
        if r["role"] in node_role_ids:
            raise ValueError(f"duplicate node role: {r['role']}")
        node_role_ids.add(r["role"])
        node_roles.append(
            NodeRole(
                role=r["role"],
                major=r["major"],
                floor=r["floor"],
                exact=r["exact"],
                setup_version=r["setup_version"],
                check_latest=r["check_latest"],
            )
        )

    return Manifest(
        version=1,
        beam=tuple(beam_pairs),
        python=tuple(python_targets),
        node=tuple(node_roles),
    )


def read_node_roles(repo_root: Path) -> tuple[dict[str, object], ...]:
    try:
        result = subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                (
                    "import {REQUIRED_NODE_ROLES} from './javascript/scripts/verify-node-evidence.mjs'; "
                    "process.stdout.write(JSON.stringify(REQUIRED_NODE_ROLES));"
                ),
            ],
            cwd=repo_root,
            capture_output=True,
            text=True,
            check=False,
            timeout=30,
        )
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("node role reader timed out after 30 seconds") from exc
    if result.returncode != 0:
        raise RuntimeError(f"node exited {result.returncode}: {result.stderr}")
    return tuple(json.loads(result.stdout))


def _expand_brace_factors(section_name: str) -> list[str]:
    match = re.search(r"\{([^}]+)\}", section_name)
    if not match:
        return [section_name]
    prefix = section_name[: match.start()]
    suffix = section_name[match.end() :]
    factors = match.group(1).split(",")
    results: list[str] = []
    for factor in factors:
        expanded = prefix + factor + suffix
        results.extend(_expand_brace_factors(expanded))
    return results


def collect_declarations(
    repo_root: Path,
    *,
    node_roles_reader: Callable[[Path], tuple[dict[str, object], ...]] = read_node_roles,
) -> Declarations:
    pyproject_path = repo_root / "python" / "pyproject.toml"
    with open(pyproject_path, "rb") as f:
        pyproject = tomllib.load(f)

    classifiers = pyproject["project"].get("classifiers", [])
    python_classifier_versions: list[str] = []
    for c in classifiers:
        m = re.match(r"^Programming Language :: Python :: (\d+\.\d+)$", c)
        if m:
            python_classifier_versions.append(m.group(1))

    python_requires = pyproject["project"].get("requires-python", "")

    tox_path = repo_root / "python" / "tox.ini"
    parser = configparser.ConfigParser(interpolation=None)
    parser.read(tox_path)

    tox_ci_envs: list[str] = []
    for section in parser.sections():
        if not section.startswith("testenv:"):
            continue
        env_part = section[len("testenv:"):]
        for expanded in _expand_brace_factors(env_part):
            if expanded.startswith("ci-py"):
                tox_ci_envs.append(expanded)

    package_json_path = repo_root / "javascript" / "package.json"
    package_json = json.loads(package_json_path.read_text())
    node_engines = package_json.get("engines", {}).get("node", "")

    mix_exs_path = repo_root / "elixir" / "mix.exs"
    mix_content = mix_exs_path.read_text()
    elixir_match = re.search(r'elixir:\s*"([^"]+)"', mix_content)
    if not elixir_match:
        raise ValueError("no elixir requirement found in elixir/mix.exs")
    elixir_requirement = elixir_match.group(1)

    node_required_roles = node_roles_reader(repo_root)

    return Declarations(
        python_classifier_versions=tuple(python_classifier_versions),
        python_requires=python_requires,
        tox_ci_envs=tuple(sorted(tox_ci_envs)),
        node_engines=node_engines,
        node_required_roles=node_required_roles,
        elixir_requirement=elixir_requirement,
    )


def satisfies_tilde_gt(requirement: str, version: str) -> bool:
    if not requirement.startswith("~> "):
        raise ValueError(f"unsupported requirement operator: {requirement}")

    req_body = requirement[3:]
    req_parts = req_body.split(".")
    if len(req_parts) not in (2, 3):
        raise ValueError(f"unsupported requirement shape: {requirement}")

    try:
        req_nums = [int(p) for p in req_parts]
    except ValueError:
        raise ValueError(f"malformed requirement: {requirement}") from None

    ver_parts = version.split(".")
    if len(ver_parts) != 3:
        raise ValueError(f"malformed version: {version}")
    try:
        ver_nums = [int(p) for p in ver_parts]
    except ValueError:
        raise ValueError(f"malformed version: {version}") from None

    if len(req_nums) == 2:
        lower = (req_nums[0], req_nums[1], 0)
        upper = (req_nums[0] + 1, 0, 0)
    else:
        lower = (req_nums[0], req_nums[1], req_nums[2])
        upper = (req_nums[0], req_nums[1] + 1, 0)

    ver_tuple = (ver_nums[0], ver_nums[1], ver_nums[2])
    return lower <= ver_tuple < upper


def parse_engines_ranges(spec: str) -> tuple[tuple[str, str], ...]:
    alternatives = [s.strip() for s in spec.split("||")]
    ranges: list[tuple[str, str]] = []
    for alt in alternatives:
        parts = alt.split()
        if len(parts) != 2:
            raise ValueError(f"unsupported engines range: {alt!r}")
        low, high = parts
        if not low.startswith(">=") or not high.startswith("<"):
            raise ValueError(f"unsupported engines range: {alt!r}")
        if high.startswith("<="):
            raise ValueError(f"unsupported engines range: {alt!r}")
        ranges.append((low, high))
    return tuple(ranges)


def _version_key(v: str) -> tuple[int, ...]:
    parts = v.split(".")
    result = []
    for p in parts:
        try:
            result.append(int(p))
        except ValueError:
            raise ValueError(f"malformed version in engines spec: {v}") from None
    while len(result) < 3:
        result.append(0)
    return tuple(result)


def engines_admits_major(spec: str, major: int, floor: str) -> bool:
    ranges = parse_engines_ranges(spec)
    floor_key = _version_key(floor)
    if floor_key[0] != major:
        return False
    for low_str, high_str in ranges:
        low_key = _version_key(low_str[2:])
        high_key = _version_key(high_str[1:])
        if low_key <= floor_key < high_key:
            return True
    return False


def diff_manifest(manifest: Manifest, declarations: Declarations) -> list[str]:
    divergences: list[str] = []

    manifest_py_versions = {t.version for t in manifest.python}
    classifier_versions = set(declarations.python_classifier_versions)

    in_classifiers_not_manifest = classifier_versions - manifest_py_versions
    for v in sorted(in_classifiers_not_manifest):
        divergences.append(
            f"pyproject.toml classifiers list Python {v} but manifest omits it"
        )

    in_manifest_not_classifiers = manifest_py_versions - classifier_versions
    for v in sorted(in_manifest_not_classifiers):
        divergences.append(
            f"manifest lists Python {v} but pyproject.toml classifiers omit it"
        )

    if declarations.python_requires:
        floor_match = re.match(r">=\s*(\d+\.\d+)", declarations.python_requires)
        if floor_match:
            floor_ver = _version_key(floor_match.group(1))
            for t in manifest.python:
                target_ver = _version_key(t.version)
                if target_ver < floor_ver:
                    divergences.append(
                        f"manifest Python {t.version} is below requires-python floor {declarations.python_requires}"
                    )

    manifest_tox_envs = {t.tox_env for t in manifest.python}
    declared_tox_envs = set(declarations.tox_ci_envs)

    for t in manifest.python:
        if t.tox_env not in declared_tox_envs:
            divergences.append(
                f"manifest target {t.version} tox_env {t.tox_env} not found in tox.ini"
            )

    for env in sorted(declared_tox_envs - manifest_tox_envs):
        divergences.append(
            f"tox.ini declares {env} but manifest omits it"
        )

    quality_targets = [t for t in manifest.python if t.quality]
    if len(quality_targets) == 0:
        divergences.append("manifest has zero quality targets; exactly one required")
    elif len(quality_targets) > 1:
        divergences.append(
            f"manifest has {len(quality_targets)} quality targets; exactly one required"
        )

    required_roles = declarations.node_required_roles
    manifest_roles = manifest.node

    if len(manifest_roles) != len(required_roles):
        divergences.append(
            f"manifest has {len(manifest_roles)} node roles but REQUIRED_NODE_ROLES has {len(required_roles)}"
        )
    else:
        for i, (mr, rr) in enumerate(zip(manifest_roles, required_roles)):
            if mr.role != rr["role"]:
                divergences.append(
                    f"node role order differs at index {i}: manifest has {mr.role}, REQUIRED_NODE_ROLES has {rr['role']}"
                )
                break
        else:
            for mr, rr in zip(manifest_roles, required_roles):
                if mr.major != rr["major"]:
                    divergences.append(
                        f"node role {mr.role} major differs: manifest {mr.major}, REQUIRED_NODE_ROLES {rr['major']}"
                    )
                if mr.floor != rr["floor"]:
                    divergences.append(
                        f"node role {mr.role} floor differs: manifest {mr.floor}, REQUIRED_NODE_ROLES {rr['floor']}"
                    )
                if mr.exact != rr["exact"]:
                    divergences.append(
                        f"node role {mr.role} exact differs: manifest {mr.exact}, REQUIRED_NODE_ROLES {rr['exact']}"
                    )

    for mr in manifest_roles:
        if mr.exact:
            expected_setup = mr.floor
            expected_check = False
        else:
            expected_setup = f"{mr.major}.x"
            expected_check = True
        if mr.setup_version != expected_setup:
            divergences.append(
                f"node role {mr.role} setup_version should be {expected_setup}, got {mr.setup_version}"
            )
        if mr.check_latest != expected_check:
            divergences.append(
                f"node role {mr.role} check_latest contradicts exact={mr.exact}: got {mr.check_latest}"
            )

    if not declarations.node_engines:
        divergences.append("engines.node is missing or empty")
    else:
        for mr in manifest_roles:
            if not engines_admits_major(declarations.node_engines, mr.major, mr.floor):
                divergences.append(
                    f"engines.node does not admit node role {mr.role} major={mr.major} floor={mr.floor}"
                )

    for pair in manifest.beam:
        if not satisfies_tilde_gt(declarations.elixir_requirement, pair.elixir):
            divergences.append(
                f"beam pair {pair.role} elixir {pair.elixir} does not satisfy {declarations.elixir_requirement}"
            )

    elixir_minors = {".".join(p.elixir.split(".")[:2]) for p in manifest.beam}
    if len(elixir_minors) < 2:
        divergences.append(
            f"beam pairs cover only {len(elixir_minors)} distinct Elixir minor(s); at least two required"
        )

    primary_pairs = [p for p in manifest.beam if p.primary]
    if len(primary_pairs) != 1:
        divergences.append(
            f"manifest has {len(primary_pairs)} primary beam pairs; exactly one required"
        )

    return divergences


def build_matrices(manifest: Manifest) -> dict[str, Any]:
    primary = next(p for p in manifest.beam if p.primary)
    return {
        "beam-compat-matrix": {
            "include": [
                {"role": p.role, "elixir": p.elixir, "otp": p.otp}
                for p in manifest.beam
                if not p.primary
            ]
        },
        "beam-primary-elixir": primary.elixir,
        "beam-primary-otp": primary.otp,
        "beam-primary-role": primary.role,
        "python-matrix": {
            "include": [
                {"version": t.version, "tox_env": t.tox_env}
                for t in manifest.python
            ]
        },
        "python-quality-version": next(t for t in manifest.python if t.quality).version,
        "node-matrix": {
            "include": [
                {"role": r.role, "setup_version": r.setup_version, "check_latest": r.check_latest}
                for r in manifest.node
            ]
        },
        "node-latest-matrix": {
            "include": [
                {"role": r.role, "setup_version": r.setup_version}
                for r in manifest.node
                if r.check_latest
            ]
        },
    }


def main(argv: Sequence[str], *, repo_root: Path | None = None) -> int:
    if repo_root is None:
        repo_root = Path(__file__).resolve().parent.parent

    if not argv:
        return 1

    command = argv[0]

    if command == "check":
        manifest = load_manifest(repo_root / "ci" / "support-matrix.json")
        declarations = collect_declarations(repo_root)
        divergences = diff_manifest(manifest, declarations)
        for d in divergences:
            print(d)
        return 1 if divergences else 0

    if command == "emit":
        output_path: str | None = None
        args = list(argv[1:])
        i = 0
        while i < len(args):
            if args[i] == "--output":
                if i + 1 < len(args):
                    output_path = args[i + 1]
                    i += 2
                else:
                    return 1
            else:
                i += 1
        if output_path is None:
            return 1
        manifest = load_manifest(repo_root / "ci" / "support-matrix.json")
        matrices = build_matrices(manifest)
        with open(output_path, "a") as f:
            for key, value in matrices.items():
                if isinstance(value, dict):
                    f.write(f"{key}={json.dumps(value, separators=(',', ':'))}\n")
                else:
                    f.write(f"{key}={value}\n")
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
