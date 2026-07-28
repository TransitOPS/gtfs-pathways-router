# GTFS Pathways Router (Python)

Standalone Python port of the GTFS pathways router originally implemented in Elixir.
Zero runtime dependencies. Python 3.11+.

## Install

```bash
cd python
python -m pip install -e .[dev]
```

## Public API

The supported top-level API is `load`, `load_files`, `build`, `plan`, and
`route`, plus the documented immutable result, preference, diagnostic, and
error values. `route` is the one-shot convenience call; retain a graph from
`build(load(...).feed)` when planning repeated routes.

```python
from pathways_router import route

result = route(
    stops=[
        {"stop_id": "A", "stop_lat": 39.9500, "stop_lon": -75.1600},
        {"stop_id": "B", "stop_lat": 39.9501, "stop_lon": -75.1601},
    ],
    pathways=[
        {
            "pathway_id": "A-B", "from_stop_id": "A", "to_stop_id": "B",
            "pathway_mode": 1, "is_bidirectional": 1,
        }
    ],
    origin_id="A",
    destination_id="B",
)
print(result.itinerary.duration_seconds)
```

`load` and `build` retain recoverable feed diagnostics. `route` returns those
diagnostics with a successful result, or attaches the same immutable tuple to
`NoPathError`, `SameOriginAndDestinationError`, and `UnknownElementError`.
`load_files(directory)` reads `stops.txt`, `pathways.txt`, and optional
`levels.txt`; malformed or missing required files raise `FeedFileError`.

## Development

```bash
cd python
python -m pytest -q
```

## Versioning

See `src/pathways_router/_compat.py` for the package version and the pinned OTP
identity the port targets. Both are recorded as literals; the runtime never
reads parent checkout paths.
