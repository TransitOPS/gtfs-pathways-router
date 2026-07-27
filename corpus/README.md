# Corpus

Two-tier test corpus for the GTFS Pathways Router parity suite.

## Layout

```
corpus/
  cases/synthetic/ # Tier 1: authored feeds + library queries (parity gate)
  cases/external/  # Tier 2: publisher metadata + executable/reference queries
  harness/         # Capture and fetch scripts
  vectors/         # Versioned ordering conformance vectors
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
    "source": "otp-capture | hand-computed | official-septa-gtfs+pinned-otp | reference-only",
    "distance_tolerance_meters": 0.0,
    "itinerary": {"duration_seconds": 60, "distance_meters": 100.0, "generalized_cost": 120, "steps": []},
    "error": null
  }
}
```

### Provenance

Every expectation declares its source:

- `hand-computed` — immutable; capture refuses to overwrite. This includes D1
  entrance-origin goldens over the hash-pinned official feed, because OTP
  cannot address the same entrance ID.
- `otp-capture` — produced by `harness/capture.sh` against the pinned OTP oracle.
- `official-septa-gtfs+pinned-otp` — exact library steps over an official,
  hash-pinned SEPTA feed, with pinned-OTP totals and raw OTP steps retained in
  `otp_observation`.
- `reference-only` — external observation; cannot satisfy parity obligations.

### Atomic publication

Expectation files become visible only after the complete capture invocation succeeds.
A failed run leaves all query expectations unchanged.

## Performance budget

Graph build benchmark (`mix test test/pathways_router/performance_test.exs --include performance`):

- Feed: 1000 pathways, 1001 station elements (seed 99)
- Budget: 250 ms
- Measured: 9.3 ms

## Official SEPTA Olney verification

The executable external case uses SEPTA's immutable official
[`v202606282` GTFS release](https://github.com/septadev/GTFS/releases/tag/v202606282)
and the Olney Transit Center station closure rooted at GTFS stop `32095`.
SEPTA's [developer terms and license](https://www3.septa.org/developer/) apply to
the downloaded data.

Download and prepare it only in a temporary directory:

```bash
septa_tmp="$(mktemp -d)"
./corpus/harness/prepare-septa-olney.sh "$septa_tmp"
```

The preparation command:

1. downloads the official `gtfs_public.zip` release;
2. verifies both the outer archive and `google_bus.zip` SHA-256 hashes from
   `cases/external/olney/source.json`;
3. creates the transitive station closure containing the root, descendants,
   parents, and connected pathway endpoints;
4. writes `stops.txt`, `pathways.txt`, and `levels.txt` under
   `$septa_tmp/olney/feed`; and
5. retains the verified bus GTFS ZIP under `$septa_tmp/olney/gtfs` for optional
   pinned-OTP capture.

It downloads no OSM data. The prepared manifest must report 87 stops, 112
pathways, 3 levels, and `"osm_downloaded": false`.

Run the external evidence:

```bash
cd elixir
SEPTA_OLNEY_CASE_DIR="$septa_tmp/olney" \
  mix test --include external \
  test/corpus_test.exs \
  test/integration/septa_olney_test.exs
```

The external suite executes four exact library routes: stop-to-platform and
real Entrance A-to-platform, each in walking and wheelchair modes. It also
retains a pinned-OTP reference capture showing `no_route` for that actual
`location_type=2` entrance ID.

Remove the temporary directory when finished:

```bash
rm -rf "$septa_tmp"
```

See [SEPTA Olney verification](../docs/SEPTA-Olney-Verification.md) for the
captured results and parity interpretation.

## Publisher-data policy

External feed bytes live only outside the repository in a caller-supplied
temporary directory. The preparation script refuses a destination inside the
repository, and the external-data guard rejects GTFS, archive, and OSM file
types under `corpus/cases/external/`. No publisher feed bytes are committed.
