"""YAML contract suite for .github/workflows/ci.yml."""

import re
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "ci.yml"

USES_SHA_RE = re.compile(r"^[\w.-]+/[\w.-]+(/[\w.-]+)*@[0-9a-f]{40}$")
USES_COMMENT_RE = re.compile(r"^\s*-?\s*uses:\s*\S+\s+#\s*v\d+\s*$")
SETUP_BEAM_PIN = "erlef/setup-beam@54075bcc5e249e4758d363f27d099f55d843f124"


def load_workflow() -> dict[str, Any]:
    workflow: dict[str, Any] = yaml.safe_load(WORKFLOW_PATH.read_text())
    return workflow


def collect_uses_values(tree: dict[str, Any]) -> list[str]:
    values: list[str] = []
    for job in tree.get("jobs", {}).values():
        for step in job.get("steps", []):
            if "uses" in step:
                values.append(step["uses"])
    return values


def collect_run_bodies(job: dict[str, Any]) -> list[str]:
    bodies: list[str] = []
    for step in job.get("steps", []):
        if "run" in step:
            bodies.append(step["run"])
    return bodies


def get_triggers(workflow: dict[Any, Any]) -> dict[Any, Any]:
    # PyYAML parses an unquoted `on:` key as the boolean True.
    triggers: dict[Any, Any] = workflow.get(True, workflow.get("on", {}))
    return triggers


class TestTriggers:
    def test_pull_request_and_push_present(self) -> None:
        triggers = get_triggers(load_workflow())
        assert "pull_request" in triggers
        assert "push" in triggers

    def test_push_restricted_to_main(self) -> None:
        triggers = get_triggers(load_workflow())
        push = triggers["push"]
        assert push["branches"] == ["main"]

    def test_no_path_filters(self) -> None:
        triggers = get_triggers(load_workflow())
        for name, cfg in triggers.items():
            if cfg is None:
                continue
            assert "paths" not in cfg, f"{name} declares paths"
            assert "paths-ignore" not in cfg, f"{name} declares paths-ignore"


class TestSecurityPosture:
    def test_permissions_exactly_contents_read(self) -> None:
        wf = load_workflow()
        assert wf["permissions"] == {"contents": "read"}

    def test_concurrency_cancel_in_progress(self) -> None:
        wf = load_workflow()
        assert wf["concurrency"]["cancel-in-progress"] is True

    def test_concurrency_group_references_workflow_and_ref(self) -> None:
        wf = load_workflow()
        group = wf["concurrency"]["group"]
        assert "github.workflow" in group
        assert "github.ref" in group


class TestActionPinning:
    def test_all_uses_match_sha_pattern(self) -> None:
        for value in collect_uses_values(load_workflow()):
            assert USES_SHA_RE.match(value), f"unpinned uses: {value}"

    def test_all_uses_lines_have_version_comment(self) -> None:
        raw = WORKFLOW_PATH.read_text()
        for line in raw.splitlines():
            if "uses:" in line and "@" in line:
                assert USES_COMMENT_RE.match(line), f"missing # vN comment: {line}"

    def test_checkout_sets_persist_credentials_false(self) -> None:
        wf = load_workflow()
        for job in wf["jobs"].values():
            for step in job.get("steps", []):
                uses = step.get("uses", "")
                if "actions/checkout" in uses:
                    assert step.get("with", {}).get("persist-credentials") is False


class TestJobStructure:
    def test_every_job_declares_timeout(self) -> None:
        wf = load_workflow()
        for name, job in wf["jobs"].items():
            assert "timeout-minutes" in job, f"job {name} missing timeout-minutes"

    def test_support_job_declares_seven_outputs(self) -> None:
        wf = load_workflow()
        outputs = wf["jobs"]["support"]["outputs"]
        expected_keys = [
            "beam-compat-matrix",
            "beam-primary-elixir",
            "beam-primary-otp",
            "beam-primary-role",
            "python-matrix",
            "python-quality-version",
            "node-matrix",
        ]
        assert sorted(outputs.keys()) == sorted(expected_keys)

    def test_support_outputs_map_to_matrix_step(self) -> None:
        wf = load_workflow()
        outputs = wf["jobs"]["support"]["outputs"]
        for key, expr in outputs.items():
            expected = "${{ steps.matrix.outputs." + key + " }}"
            assert expr == expected, f"{key}: {expr!r} != {expected!r}"


class TestSupportRunSteps:
    def test_includes_support_matrix_check(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["support"])
        assert any("support_matrix.py check" in b for b in bodies)

    def test_includes_check_skips_elixir(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["support"])
        assert any("check_skips.py elixir" in b for b in bodies)

    def test_includes_pytest_ci_tests(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["support"])
        assert any("pytest ci/tests" in b for b in bodies)

    def test_includes_ruff_check(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["support"])
        assert any("ruff check ci" in b for b in bodies)

    def test_includes_mypy_strict(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["support"])
        assert any("mypy --strict ci" in b for b in bodies)

    def test_types_pyyaml_install_uses_constraints(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["support"])
        install = next(body for body in bodies if "pip install" in body)
        assert "--constraint ci/constraints.txt" in install
        assert "types-PyYAML" in install


class TestBeamJobs:
    def test_beam_primary_needs_support(self) -> None:
        wf = load_workflow()
        assert wf["jobs"]["beam-primary"]["needs"] == "support"

    def test_beam_compat_needs_support(self) -> None:
        wf = load_workflow()
        assert wf["jobs"]["beam-compat"]["needs"] == "support"

    def test_beam_compat_fail_fast_false(self) -> None:
        wf = load_workflow()
        strategy = wf["jobs"]["beam-compat"]["strategy"]
        assert strategy["fail-fast"] is False

    def test_beam_compat_matrix_from_json(self) -> None:
        wf = load_workflow()
        matrix = wf["jobs"]["beam-compat"]["strategy"]["matrix"]
        assert matrix == "${{ fromJSON(needs.support.outputs.beam-compat-matrix) }}"

    def test_beam_primary_runs_mix_check(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["beam-primary"])
        assert any("mix check" in b for b in bodies)

    def test_all_beam_jobs_use_current_setup_beam_pin(self) -> None:
        wf = load_workflow()
        for job_name in ("beam-primary", "beam-compat", "beam-perf-advisory"):
            uses = [
                step["uses"]
                for step in wf["jobs"][job_name]["steps"]
                if "setup-beam" in step.get("uses", "")
            ]
            assert uses == [SETUP_BEAM_PIN]

    def test_beam_compat_does_not_run_mix_check(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["beam-compat"])
        assert not any("mix check" in b for b in bodies)

    def test_beam_compat_runs_compile_and_test(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["beam-compat"])
        assert any("mix compile --warnings-as-errors" in b for b in bodies)
        assert any("mix test" in b for b in bodies)

    def test_beam_cache_paths_exclude_build(self) -> None:
        wf = load_workflow()
        for job_name in ("beam-primary", "beam-compat"):
            job = wf["jobs"][job_name]
            for step in job.get("steps", []):
                if "actions/cache" in step.get("uses", ""):
                    path = step["with"]["path"]
                    assert "_build" not in path

    def test_beam_no_forbidden_references(self) -> None:
        wf = load_workflow()
        for job_name in ("beam-primary", "beam-compat"):
            job = wf["jobs"][job_name]
            bodies = collect_run_bodies(job)
            for body in bodies:
                assert "PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR" not in body
                assert "--include external" not in body
                assert "--include jvm" not in body
                assert "--include performance" not in body


class TestPythonJobs:
    def test_python_compat_matrix_from_json(self) -> None:
        wf = load_workflow()
        matrix = wf["jobs"]["python-compat"]["strategy"]["matrix"]
        assert matrix == "${{ fromJSON(needs.support.outputs.python-matrix) }}"

    def test_python_compat_fail_fast_false(self) -> None:
        wf = load_workflow()
        assert wf["jobs"]["python-compat"]["strategy"]["fail-fast"] is False

    def test_python_compat_runs_tox_and_check_skips(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["python-compat"])
        assert any("tox -e ${{ matrix.tox_env }}" in b for b in bodies)
        assert any("check_skips.py junit" in b for b in bodies)

    def test_python_quality_runs_lint_type_package(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["python-quality"])
        assert any("tox -e lint,type,package" in b for b in bodies)

    def test_python_quality_version_from_output(self) -> None:
        wf = load_workflow()
        job = wf["jobs"]["python-quality"]
        for step in job.get("steps", []):
            if "actions/setup-python" in step.get("uses", ""):
                version = step["with"]["python-version"]
                assert version == "${{ needs.support.outputs.python-quality-version }}"

    def test_python_quality_sets_pip_constraint(self) -> None:
        wf = load_workflow()
        env = wf["jobs"]["python-quality"]["env"]
        assert "PIP_CONSTRAINT" in env

    def test_no_tox_release_or_parity(self) -> None:
        wf = load_workflow()
        for job in wf["jobs"].values():
            bodies = collect_run_bodies(job)
            for body in bodies:
                assert "tox -e release" not in body
                assert "tox -e parity" not in body


class TestNodeCompat:
    def test_node_compat_matrix_from_json(self) -> None:
        wf = load_workflow()
        matrix = wf["jobs"]["node-compat"]["strategy"]["matrix"]
        assert matrix == "${{ fromJSON(needs.support.outputs.node-matrix) }}"

    def test_node_compat_fail_fast_false(self) -> None:
        wf = load_workflow()
        assert wf["jobs"]["node-compat"]["strategy"]["fail-fast"] is False

    def test_node_compat_setup_node_params(self) -> None:
        wf = load_workflow()
        job = wf["jobs"]["node-compat"]
        for step in job.get("steps", []):
            if "actions/setup-node" in step.get("uses", ""):
                assert step["with"]["node-version"] == "${{ matrix.setup_version }}"
                assert step["with"]["check-latest"] == "${{ matrix.check_latest }}"

    def test_node_compat_runs_npm_ci_and_test(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["node-compat"])
        assert any("npm ci" in b for b in bodies)
        assert any("npm run test:ci" in b for b in bodies)

    def test_node_compat_sets_shared_mode(self) -> None:
        wf = load_workflow()
        job = wf["jobs"]["node-compat"]
        for step in job.get("steps", []):
            if "run" in step and "npm run test:ci" in step["run"]:
                assert step.get("env", {}).get("PATHWAYS_ROUTER_SHARED_MODE") == "repository"

    def test_node_compat_runs_check_skips(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["node-compat"])
        assert any("check_skips.py junit" in b for b in bodies)

    def test_node_job_summaries_record_resolved_version(self) -> None:
        wf = load_workflow()
        for job_name in ("node-compat", "js-static", "js-browser"):
            bodies = collect_run_bodies(wf["jobs"][job_name])
            summary = next(body for body in bodies if "GITHUB_STEP_SUMMARY" in body)
            assert "$(node --version)" in summary

    def test_no_forbidden_references_workflow_wide(self) -> None:
        wf = load_workflow()
        for job in wf["jobs"].values():
            bodies = collect_run_bodies(job)
            for body in bodies:
                assert "PATHWAYS_ROUTER_NODE_EVIDENCE" not in body
                assert "PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR" not in body
                assert "release:check" not in body


class TestJsStaticAndBrowser:
    def test_js_static_runs_lint_and_typecheck(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["js-static"])
        assert any("npm run lint" in b for b in bodies)
        assert any("npm run typecheck" in b for b in bodies)

    def test_js_static_no_test_command(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["js-static"])
        for body in bodies:
            assert "npm run test" not in body

    def test_js_browser_runs_playwright_then_test(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["js-browser"])
        assert any("playwright install --with-deps chromium" in b for b in bodies)
        assert any("npm run test:browser" in b for b in bodies)

    def test_playwright_install_exactly_one_job(self) -> None:
        wf = load_workflow()
        count = 0
        for job in wf["jobs"].values():
            bodies = collect_run_bodies(job)
            if any("playwright install" in b for b in bodies):
                count += 1
        assert count == 1

    def test_js_jobs_no_matrix(self) -> None:
        wf = load_workflow()
        assert "strategy" not in wf["jobs"]["js-static"]
        assert "strategy" not in wf["jobs"]["js-browser"]


class TestPerfJobs:
    def test_perf_runs_tox_performance_and_npm_test_perf(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["perf"])
        assert any("tox -e performance" in b for b in bodies)
        assert any("npm run test:perf" in b for b in bodies)

    def test_perf_no_continue_on_error(self) -> None:
        wf = load_workflow()
        assert "continue-on-error" not in wf["jobs"]["perf"]

    def test_perf_installs_tox_with_repo_constraint(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["perf"])
        install = next(body for body in bodies if "pip install" in body)
        assert "--constraint ../ci/constraints.txt" in install

    def test_beam_perf_advisory_continue_on_error(self) -> None:
        wf = load_workflow()
        assert wf["jobs"]["beam-perf-advisory"]["continue-on-error"] is True

    def test_beam_perf_advisory_include_performance(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["beam-perf-advisory"])
        assert any("--include performance" in b for b in bodies)

    def test_no_other_job_passes_include_performance(self) -> None:
        wf = load_workflow()
        for name, job in wf["jobs"].items():
            if name == "beam-perf-advisory":
                continue
            bodies = collect_run_bodies(job)
            for body in bodies:
                assert "--include performance" not in body


class TestAggregateGate:
    def test_ci_job_exists_with_if_always(self) -> None:
        wf = load_workflow()
        assert "ci" in wf["jobs"]
        assert wf["jobs"]["ci"]["if"] == "always()"

    def test_ci_needs_equals_all_minus_self_and_advisory(self) -> None:
        wf = load_workflow()
        all_jobs = set(wf["jobs"].keys())
        advisory_jobs = {
            name for name, job in wf["jobs"].items()
            if job.get("continue-on-error") is True
        }
        expected = all_jobs - {"ci"} - advisory_jobs
        actual = set(wf["jobs"]["ci"]["needs"])
        assert actual == expected

    def test_beam_perf_advisory_not_in_ci_needs(self) -> None:
        wf = load_workflow()
        assert "beam-perf-advisory" not in wf["jobs"]["ci"]["needs"]

    def test_ci_step_references_needs_and_success(self) -> None:
        wf = load_workflow()
        bodies = collect_run_bodies(wf["jobs"]["ci"])
        combined = "\n".join(bodies)
        assert "needs" in combined
        assert "success" in combined
        assert 'json.loads(os.environ["NEEDS"])' in combined
        assert 'echo "$NEEDS"' not in combined


COMPAT_WATCH_PATH = REPO_ROOT / ".github" / "workflows" / "compat-watch.yml"


def load_compat_watch() -> dict[str, Any]:
    workflow: dict[str, Any] = yaml.safe_load(COMPAT_WATCH_PATH.read_text())
    return workflow


class TestCompatWatch:
    def test_declares_schedule_and_workflow_dispatch(self) -> None:
        wf = load_compat_watch()
        triggers = get_triggers(wf)
        assert "schedule" in triggers
        assert "workflow_dispatch" in triggers

    def test_permissions_contents_read(self) -> None:
        wf = load_compat_watch()
        assert wf["permissions"] == {"contents": "read"}

    def test_all_uses_sha_pinned_with_comment(self) -> None:
        raw = COMPAT_WATCH_PATH.read_text()
        for line in raw.splitlines():
            if "uses:" in line and "@" in line:
                assert USES_COMMENT_RE.match(line), f"missing # vN comment: {line}"
        for value in collect_uses_values(load_compat_watch()):
            assert USES_SHA_RE.match(value), f"unpinned uses: {value}"

    def test_every_job_declares_timeout(self) -> None:
        wf = load_compat_watch()
        for name, job in wf["jobs"].items():
            assert "timeout-minutes" in job, f"job {name} missing timeout-minutes"

    def test_python_latest_tools_sets_constraints_env(self) -> None:
        wf = load_compat_watch()
        env = wf["jobs"]["python-latest-tools"]["env"]
        assert env["PATHWAYS_ROUTER_CONSTRAINTS"] == "ci/constraints-latest.txt"

    def test_python_latest_tools_cache_tracks_latest_constraints(self) -> None:
        wf = load_compat_watch()
        steps = wf["jobs"]["python-latest-tools"]["steps"]
        setup_python = next(
            step for step in steps if "actions/setup-python" in step.get("uses", "")
        )
        assert setup_python["with"]["cache-dependency-path"] == "ci/constraints-latest.txt"

    def test_beam_latest_uses_current_setup_beam_pin(self) -> None:
        wf = load_compat_watch()
        uses = [
            step["uses"]
            for step in wf["jobs"]["beam-latest"]["steps"]
            if "setup-beam" in step.get("uses", "")
        ]
        assert uses == [SETUP_BEAM_PIN]

    def test_no_compat_watch_job_in_ci_needs(self) -> None:
        ci_wf = load_workflow()
        cw_wf = load_compat_watch()
        ci_needs = set(ci_wf["jobs"]["ci"]["needs"])
        cw_jobs = set(cw_wf["jobs"].keys()) - {"support"}
        assert ci_needs.isdisjoint(cw_jobs)

    def test_no_literal_python_version_list(self) -> None:
        wf = load_compat_watch()
        job = wf["jobs"]["python-latest-tools"]
        matrix = job["strategy"]["matrix"]
        assert "fromJSON" in matrix

    def test_no_literal_node_version_list(self) -> None:
        wf = load_compat_watch()
        job = wf["jobs"]["node-latest"]
        assert job["needs"] == "support"
        matrix = job["strategy"]["matrix"]
        assert matrix == "${{ fromJSON(needs.support.outputs.node-latest-matrix) }}"

    def test_report_failure_job_notifies_on_failure(self) -> None:
        wf = load_compat_watch()
        job = wf["jobs"]["report-failure"]
        assert job["if"] == "failure()"
        assert job["permissions"] == {"contents": "read", "issues": "write"}
        other_jobs = set(wf["jobs"].keys()) - {"report-failure"}
        assert set(job["needs"]) == other_jobs
