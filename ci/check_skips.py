"""Skip allowlist guard: fails CI on any skipped test outside the documented opt-in set."""

from __future__ import annotations

import fnmatch
import json
import re
import sys
import xml.etree.ElementTree as ET
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True, slots=True)
class SkippedCase:
    source: str
    classname: str
    name: str
    message: str


@dataclass(frozen=True, slots=True)
class JUnitAllowance:
    id: str
    name_pattern: str
    message_pattern: str
    reason: str


@dataclass(frozen=True, slots=True)
class ElixirPolicy:
    excluded_tags: tuple[str, ...]
    skip_tag_files: tuple[str, ...]


def parse_junit_skips(paths: Sequence[Path]) -> list[SkippedCase]:
    results: list[SkippedCase] = []
    for path in paths:
        if not path.exists():
            raise FileNotFoundError(path)
        try:
            tree = ET.parse(path)
        except ET.ParseError as exc:
            raise ValueError(f"unparseable XML in {path}: {exc}") from exc
        root = tree.getroot()
        for tc in root.iter("testcase"):
            skipped_el = tc.find("skipped")
            if skipped_el is None:
                continue
            results.append(
                SkippedCase(
                    source=str(path),
                    classname=tc.get("classname", ""),
                    name=tc.get("name", ""),
                    message=skipped_el.get("message", ""),
                )
            )
    return results


def unexpected_skips(
    skips: Sequence[SkippedCase], allowances: Sequence[JUnitAllowance]
) -> list[SkippedCase]:
    result: list[SkippedCase] = []
    for skip in skips:
        qualified = f"{skip.classname}::{skip.name}"
        if not any(
            fnmatch.fnmatch(qualified, a.name_pattern)
            and fnmatch.fnmatch(skip.message, a.message_pattern)
            for a in allowances
        ):
            result.append(skip)
    return result


_EXCLUDE_RE = re.compile(r"ExUnit\.configure\(exclude:\s*\[([^\]]*)\]")
_ATOM_RE = re.compile(r":(\w+)")
_SKIP_TAG_RE = re.compile(r"^\s*@(?:module)?tag\s+:skip\b", re.MULTILINE)


def elixir_skip_violations(elixir_root: Path, policy: ElixirPolicy) -> list[str]:
    violations: list[str] = []
    helper = elixir_root / "test" / "test_helper.exs"
    helper_text = helper.read_text()
    m = _EXCLUDE_RE.search(helper_text)
    if m:
        found_tags = tuple(_ATOM_RE.findall(m.group(1)))
    else:
        found_tags = ()
    if set(found_tags) != set(policy.excluded_tags):
        violations.append(
            f"test_helper.exs exclude mismatch: found {list(found_tags)}, "
            f"expected {list(policy.excluded_tags)}"
        )

    test_dir = elixir_root / "test"
    for exs in sorted(test_dir.rglob("*.exs")):
        relpath = exs.relative_to(elixir_root)
        rel_str = str(relpath)
        if rel_str in policy.skip_tag_files:
            continue
        for lineno, line in enumerate(exs.read_text().splitlines(), start=1):
            if _SKIP_TAG_RE.search(line):
                violations.append(f"{rel_str}:{lineno}")
    return violations


def _load_allowlist(path: Path) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(path.read_text())
    return data


def main(argv: Sequence[str]) -> int:
    args = list(argv)
    if not args:
        print("usage: check_skips.py {junit|elixir} ...", file=sys.stderr)
        return 2

    subcommand = args[0]
    rest = args[1:]

    if subcommand == "junit":
        allowlist_path: Path | None = None
        reports: list[Path] = []
        i = 0
        while i < len(rest):
            if rest[i] == "--allowlist":
                if i + 1 >= len(rest):
                    print("--allowlist requires a value", file=sys.stderr)
                    return 2
                allowlist_path = Path(rest[i + 1])
                i += 2
            elif rest[i] == "--report":
                if i + 1 >= len(rest):
                    print("--report requires a value", file=sys.stderr)
                    return 2
                reports.append(Path(rest[i + 1]))
                i += 2
            else:
                i += 1
        if allowlist_path is None:
            print("--allowlist required", file=sys.stderr)
            return 2
        if not reports:
            print("--report required", file=sys.stderr)
            return 2
        data = _load_allowlist(allowlist_path)
        allowances = [
            JUnitAllowance(
                id=a["id"],
                name_pattern=a["name_pattern"],
                message_pattern=a["message_pattern"],
                reason=a["reason"],
            )
            for a in data.get("junit", [])
        ]
        skips = parse_junit_skips(reports)
        violations = unexpected_skips(skips, allowances)
        for v in violations:
            print(f"{v.classname}::{v.name}")
        return 1 if violations else 0

    if subcommand == "elixir":
        allowlist_path = None
        elixir_root: Path | None = None
        i = 0
        while i < len(rest):
            if rest[i] == "--allowlist":
                if i + 1 >= len(rest):
                    print("--allowlist requires a value", file=sys.stderr)
                    return 2
                allowlist_path = Path(rest[i + 1])
                i += 2
            elif rest[i] == "--elixir-root":
                if i + 1 >= len(rest):
                    print("--elixir-root requires a value", file=sys.stderr)
                    return 2
                elixir_root = Path(rest[i + 1])
                i += 2
            else:
                i += 1
        if allowlist_path is None or elixir_root is None:
            print("--allowlist and --elixir-root required", file=sys.stderr)
            return 2
        data = _load_allowlist(allowlist_path)
        elixir_data = data.get("elixir", {})
        policy = ElixirPolicy(
            excluded_tags=tuple(elixir_data.get("excluded_tags", [])),
            skip_tag_files=tuple(elixir_data.get("skip_tag_files", [])),
        )
        violations_strs = elixir_skip_violations(elixir_root, policy)
        for violation in violations_strs:
            print(violation)
        return 1 if violations_strs else 0

    print(f"unknown subcommand: {subcommand}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
