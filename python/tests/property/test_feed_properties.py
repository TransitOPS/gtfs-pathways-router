"""Bounded, Python-local feed invariants."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

from hypothesis import given, settings
from hypothesis import strategies as st

from pathways_router import load
from tests._feed_builder import pathway_row, stop_row


def _feed_projection(result: Any) -> tuple[Any, ...]:
    return (
        tuple(sorted(result.feed._stops.items())),
        tuple(sorted(result.feed._pathways.items())),
        tuple(sorted(result.feed._levels.items())),
        result.diagnostics,
    )


class _OnePassRows:
    def __init__(self, rows: list[dict[str, object]]) -> None:
        self._rows = rows
        self.iterations = 0

    def __iter__(self) -> Iterator[dict[str, object]]:
        self.iterations += 1
        if self.iterations > 1:
            raise AssertionError("load consumed an input iterable more than once")
        return iter(self._rows)


@settings(max_examples=25, deadline=None)
@given(st.permutations((0, 1, 2)))
def test_row_permutations_and_caller_mutation_preserve_canonical_feed(
    order: tuple[int, int, int],
) -> None:
    stops = [
        stop_row(stop_id="A", stop_lat=39.95, stop_lon=-75.16),
        stop_row(stop_id="B", stop_lat=39.951, stop_lon=-75.161),
    ]
    pathways = [
        pathway_row(
            pathway_id="AB",
            from_stop_id="A",
            to_stop_id="B",
            traversal_time=7,
            length=12.5,
        )
    ]
    rows = [stops[0], stops[1], pathways[0]]
    permuted_stops = [rows[index] for index in order if index < 2]
    permuted_pathways = [rows[index] for index in order if index == 2]
    one_pass_stops = _OnePassRows(permuted_stops)
    one_pass_pathways = _OnePassRows(permuted_pathways)

    result = load(stops=one_pass_stops, pathways=one_pass_pathways)
    assert one_pass_stops.iterations == 1
    assert one_pass_pathways.iterations == 1
    before = _feed_projection(result)

    stops[0]["stop_name"] = "caller mutation"
    pathways[0]["traversal_time"] = 999
    assert _feed_projection(result) == before

    canonical = load(stops=stops, pathways=pathways)
    assert _feed_projection(canonical) != before
