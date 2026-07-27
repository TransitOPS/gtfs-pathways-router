# Corpus

Two-tier test corpus for the GTFS Pathways Router parity suite.

## Layout

```
corpus/
  synthetic/       # Tier 1: authored feeds + library queries (parity gate)
  external/        # Tier 2: publisher feeds + reference queries (supplementary)
  harness/         # Capture and fetch scripts
  otp-pin.json     # Immutable oracle identity
```

## Case format (version 1)

Each case directory contains one or more `query.json` files:

```json
{
  "version": 1,
  "id": "case-query-id",
  "execution": "library",
  "request": {"from": "A", "to": "B", "wheelchair": false, "preferences": {}},
  "contract_items": ["C57"],
  "expected": {
    "source": "otp-capture | hand-computed | reference-only",
    "distance_tolerance_meters": 0.0,
    "itinerary": {"duration_seconds": 60, "distance_meters": 100.0, "generalized_cost": 120, "steps": []},
    "error": null
  }
}
```

### Provenance

Every expectation declares its source:

- `hand-computed` — immutable; capture refuses to overwrite.
- `otp-capture` — produced by `harness/capture.sh` against the pinned OTP oracle.
- `reference-only` — external observation; cannot satisfy parity obligations.

### Atomic publication

Expectation files become visible only after the complete capture invocation succeeds.
A failed run leaves all query expectations unchanged.

## Performance budget

Graph build benchmark (`mix test test/pathways_router/performance_test.exs --include performance`):

- Feed: 1000 pathways, 1001 station elements (seed 99)
- Budget: 250 ms
- Measured: 9 ms

## Cache policy

External feed bytes live only in `.cache/` (git-ignored). No publisher feed bytes
are committed to the repository.
