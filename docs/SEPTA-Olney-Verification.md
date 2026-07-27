# SEPTA Olney Verification

This verification uses SEPTA's immutable official
[`v202606282` GTFS release](https://github.com/septadev/GTFS/releases/tag/v202606282),
the `google_bus.zip` member, and Olney Transit Center station root `32095`.
SEPTA data is downloaded to a temporary directory under
[SEPTA's developer terms](https://www3.septa.org/developer/); no publisher bytes
or OSM data are stored in the repository.

## Reproduce

From the repository root:

```bash
septa_tmp="$(mktemp -d)"
./corpus/harness/prepare-septa-olney.sh "$septa_tmp"

cd elixir
SEPTA_OLNEY_CASE_DIR="$septa_tmp/olney" \
  mix test --include external \
  test/corpus_test.exs \
  test/integration/septa_olney_test.exs
```

The preparation command verifies:

| Artifact | SHA-256 |
| --- | --- |
| `gtfs_public.zip` | `c343b768a50670ebf9dab965df30fcc88aa8cf7069f3ed5aa103d21623ad8a64` |
| `google_bus.zip` | `7748b339f02c9f3fa78b732ed50128b70dfe9201176de04a6faadefb44f81dd9` |

The transitive closure contains 87 stops, 112 pathways, and 3 levels. Loading
and building that closure emits zero diagnostics.

## Stop-to-platform parity results

Both routes run from stop `32627` to platform `32156`.

| Mode | Duration | Distance | Generalized cost | Library steps | OTP steps |
| --- | ---: | ---: | ---: | ---: | ---: |
| Walking | 130 s | 171.97 m | 303 | 10 | 6 |
| Wheelchair | 324 s | 115.92 m | 679 | 12 | 12 |

The tests assert:

- exact duration and generalized cost agreement with the pinned OTP build;
- total distance agreement within 0.01 meter;
- every library step's direction, name, and distance;
- that step distances sum to the itinerary distance;
- the exact official release hashes and station-closure counts; and
- absence of `.osm`, `.osm.gz`, and `.pbf` files.

The raw pinned-OTP step lists are retained in the two Olney query JSON files.
The wheelchair sequence agrees exactly, including both derived
`ElevatorBoardEdge` turns and both explicit elevator steps. The walking sequence
has the documented D6/C147 difference: OTP's zag-removal post-processing
coalesces some pathway instructions into 6 steps, while the library preserves
10 deterministic instructions. Route choice, duration, distance, and
generalized cost agree.

## Entrance-to-platform D1 results

The official closure contains seven `location_type=2` entrances. The executable
D1 cases start at accessible Entrance A
`32095_entrance_a_busway_01` and end at platform stop `32156`.

| Mode | Duration | Distance | Generalized cost | Library steps | OTP result |
| --- | ---: | ---: | ---: | ---: | --- |
| Walking | 103 s | 136.82 m | 239 | 9 | `no_route` |
| Wheelchair | 283 s | 61.75 m | 598 | 11 | `no_route` |

The external integration test first proves that the origin loaded from the
official feed is an accessible entrance (`location_type=2`) and the destination
is a platform stop (`location_type=0`). It then asserts both complete
entrance-origin itineraries. Because D1 prevents OTP from producing an
itinerary, these are protected hand-computed goldens rather than parity
captures. The cost formulas and entrance-ID behavior are independently covered
by the synthetic corpus and unit tests.

A separate reference case was captured against the same official GTFS ZIP and
pinned OTP build. It uses the actual Entrance A ID and records OTP's `no_route`
response. No coordinate or OSM workaround is involved.

## Generated differential oracle

The development task is a second, independent OTP seam. With the pinned jar and
Java 21 configured:

```bash
cd elixir
OTP_JAR_PATH=/absolute/path/to/otp-shaded-2.9.0-SNAPSHOT.jar \
OTP_JAVA_HOME=/absolute/path/to/java-21/bin \
mix pathways.diff --seed 1 --count 1
```

The task writes each deterministic random feed as a temporary, valid GTFS ZIP,
builds one pinned OTP graph for that feed, batches all queries through the
capture harness, plans the same queries through the library, and reports
matches, mismatches, D1/D4 skips, and OTP-fewer-step frequency. Temporary feeds
and captured query files are deleted after each batch.

The bounded production-readiness run `--seed 1 --count 5` processed 198 queries:
33 comparable routes matched, 0 mismatched, 109 were skipped because both
implementations reported no route, and 56 were skipped only for OTP's documented
D1 inability to address a non-stop station element. One-sided availability at
ordinary stops, oracle-process failures, and malformed oracle batches are hard
mismatches. The run found and drove corrections to C108 (public cost rounding), C85
(`ElevatorBoardEdge` narrative), and C142 (geometric relative turns) before
reaching zero mismatches.
