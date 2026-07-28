# ruff: noqa: E501
from __future__ import annotations

from pathlib import Path

from tests._feed_builder import pathway_row, stop_row

from pathways_router import route
from pathways_router._api import plan
from pathways_router._csv import load_files
from pathways_router._graph import build


def test_file_and_row_inputs_produce_same_itinerary(tmp_path: Path) -> None:
    (tmp_path / "stops.txt").write_text(
        "stop_id,stop_lat,stop_lon\nA,0,0\nB,0,0.001\n", encoding="utf-8"
    )
    (tmp_path / "pathways.txt").write_text(
        "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\nP,A,B,1,1\n",
        encoding="utf-8",
    )
    from_files = plan(
        build(load_files(tmp_path).feed).graph, origin_id="A", destination_id="B"
    )
    from_rows = route(
        stops=[
            stop_row(stop_id="A", stop_lat=0.0, stop_lon=0.0),
            stop_row(stop_id="B", stop_lat=0.0, stop_lon=0.001),
        ],
        pathways=[pathway_row(from_stop_id="A", to_stop_id="B")],
        origin_id="A",
        destination_id="B",
    ).itinerary
    assert from_files == from_rows
