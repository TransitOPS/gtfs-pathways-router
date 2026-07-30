"""Tests for the skip allowlist guard."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from check_skips import (
    ElixirPolicy,
    JUnitAllowance,
    SkippedCase,
    elixir_skip_violations,
    main,
    parse_junit_skips,
    unexpected_skips,
)

REPO_ROOT = Path(__file__).resolve().parents[2]

PYTEST_XML = """\
<?xml version="1.0" encoding="utf-8"?>
<testsuites>
  <testsuite name="pytest" tests="3" errors="0" failures="0" skipped="1">
    <testcase classname="tests.corpus.test_probe" name="test_opt_in">
      <skipped type="pytest.skip" message="set PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR to run SEPTA Olney cases">/abs/path/test_probe.py:13: Skipped</skipped>
    </testcase>
    <testcase classname="tests.corpus.test_probe" name="test_pass_one" time="0.01"/>
    <testcase classname="tests.corpus.test_probe" name="test_pass_two" time="0.02"/>
  </testsuite>
</testsuites>
"""

NODE_XML = """\
<?xml version="1.0" encoding="utf-8"?>
<testsuites>
  <testcase name="skipped one" classname="test">
    <skipped type="skipped" message="PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR is not set"/>
  </testcase>
  <testcase name="passing one" classname="test" time="0.005"/>
</testsuites>
"""

NO_MESSAGE_XML = """\
<?xml version="1.0" encoding="utf-8"?>
<testsuites>
  <testsuite name="pytest" tests="1" errors="0" failures="0" skipped="1">
    <testcase classname="tests.test_foo" name="test_bar">
      <skipped type="pytest.skip">/abs/path/test_foo.py:5: Skipped</skipped>
    </testcase>
  </testsuite>
</testsuites>
"""

TRUNCATED_XML = """\
<?xml version="1.0" encoding="utf-8"?>
<testsuites>
  <testsuite name="pytest" tests="1">
    <testcase classname="tests.test_foo" name="test_bar">
"""


class TestParseJunitSkips:
    def test_pytest_shape_returns_one_skip(self, tmp_path: Path) -> None:
        report = tmp_path / "pytest.xml"
        report.write_text(PYTEST_XML)
        skips = parse_junit_skips([report])
        assert len(skips) == 1
        s = skips[0]
        assert s.classname == "tests.corpus.test_probe"
        assert s.name == "test_opt_in"
        assert "PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR" in s.message
        assert s.source == str(report)

    def test_node_shape_returns_one_skip(self, tmp_path: Path) -> None:
        report = tmp_path / "node.xml"
        report.write_text(NODE_XML)
        skips = parse_junit_skips([report])
        assert len(skips) == 1
        s = skips[0]
        assert s.classname == "test"
        assert s.name == "skipped one"
        assert "PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR" in s.message

    def test_no_message_attribute_returns_empty_string(self, tmp_path: Path) -> None:
        report = tmp_path / "nomsg.xml"
        report.write_text(NO_MESSAGE_XML)
        skips = parse_junit_skips([report])
        assert len(skips) == 1
        assert skips[0].message == ""

    def test_missing_report_raises_file_not_found(self, tmp_path: Path) -> None:
        with pytest.raises(FileNotFoundError):
            parse_junit_skips([tmp_path / "missing.xml"])

    def test_truncated_xml_raises_value_error(self, tmp_path: Path) -> None:
        report = tmp_path / "bad.xml"
        report.write_text(TRUNCATED_XML)
        with pytest.raises(ValueError):
            parse_junit_skips([report])


class TestUnexpectedSkips:
    ALLOWANCE = JUnitAllowance(
        id="septa",
        name_pattern="*",
        message_pattern="*PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR*",
        reason="opt-in",
    )

    def test_matching_skip_is_allowed(self) -> None:
        skip = SkippedCase(
            source="r.xml",
            classname="tests.corpus.test_probe",
            name="test_opt_in",
            message="set PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR to run",
        )
        assert unexpected_skips([skip], [self.ALLOWANCE]) == []

    def test_name_matches_but_message_does_not(self) -> None:
        skip = SkippedCase(
            source="r.xml",
            classname="tests.corpus.test_probe",
            name="test_opt_in",
            message="some other reason",
        )
        result = unexpected_skips([skip], [self.ALLOWANCE])
        assert result == [skip]

    def test_empty_allowances_returns_all(self) -> None:
        skip = SkippedCase(
            source="r.xml",
            classname="a",
            name="b",
            message="c",
        )
        assert unexpected_skips([skip], []) == [skip]


ELIXIR_HELPER_OK = "ExUnit.configure(exclude: [:external, :jvm, :performance])\nExUnit.start()\n"
ELIXIR_HELPER_MISSING_PERF = "ExUnit.configure(exclude: [:external, :jvm])\nExUnit.start()\n"
ELIXIR_HELPER_EXTRA_TAG = "ExUnit.configure(exclude: [:external, :jvm, :performance, :slow])\nExUnit.start()\n"


def _make_elixir_tree(root: Path, helper: str, skip_files: dict[str, str]) -> Path:
    test_dir = root / "test"
    test_dir.mkdir(parents=True)
    (test_dir / "test_helper.exs").write_text(helper)
    for name, content in skip_files.items():
        (test_dir / name).write_text(content)
    return root


class TestElixirSkipViolations:
    POLICY = ElixirPolicy(
        excluded_tags=("external", "jvm", "performance"),
        skip_tag_files=("test/corpus_test.exs",),
    )

    def test_correct_helper_and_allowlisted_file(self, tmp_path: Path) -> None:
        _make_elixir_tree(
            tmp_path,
            ELIXIR_HELPER_OK,
            {"corpus_test.exs": "defmodule X do\n  @tag :skip\nend\n"},
        )
        assert elixir_skip_violations(tmp_path, self.POLICY) == []

    def test_helper_drops_performance(self, tmp_path: Path) -> None:
        _make_elixir_tree(tmp_path, ELIXIR_HELPER_MISSING_PERF, {})
        violations = elixir_skip_violations(tmp_path, self.POLICY)
        assert len(violations) == 1
        assert "excluded_tags" in violations[0] or "exclude" in violations[0]

    def test_helper_adds_fourth_tag(self, tmp_path: Path) -> None:
        _make_elixir_tree(tmp_path, ELIXIR_HELPER_EXTRA_TAG, {})
        violations = elixir_skip_violations(tmp_path, self.POLICY)
        assert len(violations) == 1

    def test_moduletag_skip_in_non_allowlisted_file(self, tmp_path: Path) -> None:
        _make_elixir_tree(
            tmp_path,
            ELIXIR_HELPER_OK,
            {"other_test.exs": "defmodule Y do\n  @moduletag :skip\nend\n"},
        )
        violations = elixir_skip_violations(tmp_path, self.POLICY)
        assert len(violations) == 1
        assert "other_test.exs" in violations[0]
        assert ":2" in violations[0]

    def test_skip_tag_text_in_comments_and_strings_is_ignored(
        self, tmp_path: Path
    ) -> None:
        _make_elixir_tree(
            tmp_path,
            ELIXIR_HELPER_OK,
            {
                "other_test.exs": (
                    "defmodule Y do\n"
                    "  # @tag :skip documents the policy\n"
                    '  @message "@tag :skip is not an annotation"\n'
                    "end\n"
                )
            },
        )
        assert elixir_skip_violations(tmp_path, self.POLICY) == []


class TestMainJunit:
    def test_unmatched_skip_returns_1(self, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
        report = tmp_path / "r.xml"
        report.write_text(
            '<testsuites><testsuite><testcase classname="a.b" name="test_x">'
            '<skipped message="unknown reason"/></testcase></testsuite></testsuites>'
        )
        allowlist = tmp_path / "allow.json"
        allowlist.write_text('{"version":1,"junit":[],"elixir":{"excluded_tags":[],"skip_tag_files":[]}}')
        rc = main(["junit", "--allowlist", str(allowlist), "--report", str(report)])
        assert rc == 1
        assert "a.b::test_x" in capsys.readouterr().out

    def test_all_allowed_returns_0(self, tmp_path: Path) -> None:
        report = tmp_path / "r.xml"
        report.write_text(
            '<testsuites><testsuite><testcase classname="a.b" name="test_x">'
            '<skipped message="PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR not set"/></testcase></testsuite></testsuites>'
        )
        allowlist = tmp_path / "allow.json"
        allowlist.write_text(
            '{"version":1,"junit":[{"id":"s","name_pattern":"*",'
            '"message_pattern":"*PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR*","reason":"r"}],'
            '"elixir":{"excluded_tags":[],"skip_tag_files":[]}}'
        )
        rc = main(["junit", "--allowlist", str(allowlist), "--report", str(report)])
        assert rc == 0

    def test_no_reports_returns_usage_error(
        self, tmp_path: Path, capsys: pytest.CaptureFixture[str]
    ) -> None:
        allowlist = tmp_path / "allow.json"
        allowlist.write_text('{"version":1,"junit":[]}')
        rc = main(["junit", "--allowlist", str(allowlist)])
        assert rc == 2
        assert "--report required" in capsys.readouterr().err

    @pytest.mark.parametrize(
        "argv",
        (
            ["junit", "--allowlist"],
            ["junit", "--report"],
            ["elixir", "--allowlist"],
            ["elixir", "--elixir-root"],
        ),
    )
    def test_option_without_value_returns_usage_error(
        self, argv: list[str], capsys: pytest.CaptureFixture[str]
    ) -> None:
        assert main(argv) == 2
        assert "requires a value" in capsys.readouterr().err


class TestMainElixir:
    def test_policy_violation_returns_1(self, tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
        _make_elixir_tree(tmp_path, ELIXIR_HELPER_MISSING_PERF, {})
        allowlist = tmp_path / "allow.json"
        allowlist.write_text(
            '{"version":1,"junit":[],"elixir":{"excluded_tags":["external","jvm","performance"],"skip_tag_files":[]}}'
        )
        rc = main(["elixir", "--allowlist", str(allowlist), "--elixir-root", str(tmp_path)])
        assert rc == 1
        assert capsys.readouterr().out.strip() != ""

    def test_real_repo_elixir_passes(self) -> None:
        rc = main([
            "elixir",
            "--allowlist", str(REPO_ROOT / "ci" / "expected-skips.json"),
            "--elixir-root", str(REPO_ROOT / "elixir"),
        ])
        assert rc == 0
