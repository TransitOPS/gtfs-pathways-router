# GTFS Pathways Router (Python)

Standalone Python port of the GTFS pathways router originally implemented in Elixir.
Zero runtime dependencies. Python 3.11+.

## Install

```bash
cd python
python -m pip install -e .[dev]
```

## Public API

The package re-exports the foundational diagnostic, error, and compatibility
values today. The complete routing facade is introduced in step 10.

```python
import pathways_router

print(pathways_router.__all__)
```

## Development

```bash
cd python
python -m pytest -q
```

## Versioning

See `src/pathways_router/_compat.py` for the package version and the pinned OTP
identity the port targets. Both are recorded as literals; the runtime never
reads parent checkout paths.
