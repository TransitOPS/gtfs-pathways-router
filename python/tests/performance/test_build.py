"""Advisory, fixed-shape graph-build benchmark.

The 250 ms reference target is reported as a development-laptop signal only.
The separate 2.5 s ceiling is intentionally very loose for CPython while still
making an accidental quadratic graph construction visible.
"""

from __future__ import annotations

import os
import platform
import statistics
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from time import perf_counter

import pytest

from pathways_router import BuildResult, LoadResult, build, load

pytestmark = pytest.mark.performance


ELEMENT_COUNT = 1_001
PATHWAY_COUNT = 1_000
WARMUP_RUNS = 3
MEASURED_REPETITIONS = 10
ADVISORY_TARGET_MILLISECONDS = 250.0
# This is ten times the cross-port development signal. It is deliberately far
# above any plausible correct CPython median, rather than a portable speed SLA.
REGRESSION_CEILING_MILLISECONDS = 2_500.0


@dataclass(frozen=True, slots=True)
class _BenchmarkReport:
    warmup_runs: int
    repetitions: int
    samples_milliseconds: tuple[float, ...]
    median_milliseconds: float
    under_advisory_target: bool
    python_implementation: str
    python_version: str
    optimization_level: int
    operating_system: str
    machine: str
    processor: str
    logical_cpus: int


@pytest.fixture(scope="module")
def benchmark_rows() -> tuple[
    tuple[dict[str, object], ...], tuple[dict[str, object], ...]
]:
    """Return the fixed 1,001-element / 1,000-pathway reference graph shape."""
    stops = tuple(
        {
            "stop_id": f"S{index:04d}",
            "stop_name": f"Benchmark Stop {index}",
            "stop_lat": 39.95,
            "stop_lon": -75.16 + (index * 0.00001),
            "location_type": 0,
            "wheelchair_boarding": 0,
        }
        for index in range(ELEMENT_COUNT)
    )
    pathways = tuple(
        {
            "pathway_id": f"P{index:04d}",
            "pathway_mode": 1,
            "from_stop_id": f"S{index:04d}",
            "to_stop_id": f"S{index + 1:04d}",
            "is_bidirectional": 1,
        }
        for index in range(PATHWAY_COUNT)
    )
    return stops, pathways


def _report(samples_milliseconds: Sequence[float]) -> _BenchmarkReport:
    samples = tuple(samples_milliseconds)
    if len(samples) < MEASURED_REPETITIONS:
        raise ValueError(f"expected at least {MEASURED_REPETITIONS} samples")
    median_milliseconds = statistics.median(samples)
    return _BenchmarkReport(
        warmup_runs=WARMUP_RUNS,
        repetitions=len(samples),
        samples_milliseconds=samples,
        median_milliseconds=median_milliseconds,
        under_advisory_target=median_milliseconds < ADVISORY_TARGET_MILLISECONDS,
        python_implementation=platform.python_implementation(),
        python_version=platform.python_version(),
        optimization_level=sys.flags.optimize,
        operating_system=platform.platform(),
        machine=platform.machine(),
        processor=platform.processor(),
        logical_cpus=os.cpu_count() or 0,
    )


def _assert_under_regression_ceiling(median_milliseconds: float) -> None:
    assert median_milliseconds < REGRESSION_CEILING_MILLISECONDS, (
        "graph-build median exceeded the deliberately loose regression ceiling: "
        f"{median_milliseconds:.3f} ms >= {REGRESSION_CEILING_MILLISECONDS:.1f} ms"
    )


def _assert_expected_graph_shape(result: BuildResult) -> None:
    assert len(result.graph._vertices) == ELEMENT_COUNT
    assert sum(len(edges) for edges in result.graph._out_edges.values()) == (
        PATHWAY_COUNT * 2
    )


def test_fixed_fixture_has_reference_shape_and_builds_graph(
    benchmark_rows: tuple[tuple[dict[str, object], ...], tuple[dict[str, object], ...]],
) -> None:
    stops, pathways = benchmark_rows
    assert len(stops) == ELEMENT_COUNT
    assert len(pathways) == PATHWAY_COUNT

    loaded: LoadResult = load(stops=stops, pathways=pathways)
    assert loaded.diagnostics == ()
    built = build(loaded.feed)
    assert built.diagnostics == ()
    _assert_expected_graph_shape(built)


def test_report_uses_fixed_samples_and_reports_complete_runtime_context() -> None:
    samples = tuple(float(sample) for sample in range(10, 20))
    report = _report(samples)

    assert report.warmup_runs == WARMUP_RUNS
    assert report.repetitions == MEASURED_REPETITIONS
    assert report.samples_milliseconds == samples
    assert report.median_milliseconds == 14.5
    assert report.under_advisory_target is True
    assert report.python_implementation
    assert report.python_version
    assert isinstance(report.optimization_level, int)
    assert report.operating_system
    assert report.machine
    assert isinstance(report.processor, str)
    assert report.logical_cpus >= 0


def test_advisory_signal_does_not_gate_the_report() -> None:
    report = _report((260.0,) * MEASURED_REPETITIONS)

    assert report.under_advisory_target is False


def test_regression_ceiling_rejects_injected_slow_build_samples() -> None:
    slow_report = _report((REGRESSION_CEILING_MILLISECONDS,) * MEASURED_REPETITIONS)

    with pytest.raises(AssertionError, match="regression ceiling"):
        _assert_under_regression_ceiling(slow_report.median_milliseconds)


def test_graph_build_benchmark_reports_advisory_signal(
    benchmark_rows: tuple[tuple[dict[str, object], ...], tuple[dict[str, object], ...]],
) -> None:
    stops, pathways = benchmark_rows
    loaded = load(stops=stops, pathways=pathways)
    assert loaded.diagnostics == ()
    _assert_expected_graph_shape(build(loaded.feed))

    for _ in range(WARMUP_RUNS):
        build(loaded.feed)

    samples_milliseconds: list[float] = []
    for _ in range(MEASURED_REPETITIONS):
        started_at = perf_counter()
        build(loaded.feed)
        samples_milliseconds.append((perf_counter() - started_at) * 1_000.0)

    report = _report(samples_milliseconds)
    print(report)
    _assert_under_regression_ceiling(report.median_milliseconds)
    assert report.under_advisory_target == (
        report.median_milliseconds < ADVISORY_TARGET_MILLISECONDS
    )
