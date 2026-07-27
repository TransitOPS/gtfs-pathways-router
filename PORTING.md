# Porting Guide

Invariants every implementation of the pathways-router cost model must hold identically. This is the only artifact a future Python or JavaScript port needs; the reasoning behind the parity bar is expensive to reconstruct later.

Contract IDs (C1–C152) reference `CONTRACT.md` and are permanent.

## Parity Bar

The original claim — bit-exact IEEE-754 agreement with OTP — is not achievable and is retired. `SphericalDistanceLibrary.distance` statically imports `java.lang.Math.{sin, cos, atan2}`, whose JDK contract permits 1 ulp error on `sin`/`cos`, 2 ulp on `atan2`, and explicitly permits divergence from `StrictMath`; HotSpot substitutes platform intrinsics. OTP's own geometric distance is not bit-reproducible across JVMs and CPU architectures, and C29 routes through it whenever `length` is absent or zero, which C32 says is common.

The binding claim is:

> **Exact agreement on discrete outputs** — duration, generalized cost, and step sequence — for identical inputs. Reported distance and step distances agree exactly when GTFS supplies `length`; geometry-derived distances use an absolute tolerance of `1.0e-9` meters. Float intermediates agree bit-for-bit across BEAM, CPython, and V8 for the four basic operations and `sqrt`, which IEEE 754 requires to be correctly rounded. They are subject to 1–2 ulp platform variation wherever `sin`, `cos`, or `atan2` participate.

This holds because `time_ms = trunc(1000.0 * distance / speed)` quantizes to integer milliseconds: a 1-ulp perturbation in `distance` (~1e-14 relative) moves `time_ms` by ~1e-9 and is absorbed unless the exact quotient sits within 1e-9 of an integer. Transcendental noise is therefore invisible except at discontinuities, which are enumerable and tested directly (step 15).

### Cost-Exactness Is a Test Technique

Exact generalized cost is a test technique for detecting a wrong constant, not a product requirement. No consumer displays it. Route parity is what the product needs; cost parity is how a wrong constant is caught early.

## Truncation Points

All truncation is toward zero (Java `(long)` and `(int)` casts).

| Site | Contract | Expression |
| --- | --- | --- |
| `time_ms` from distance | C57.2, C58 | `(long)((1000.0 * distance) / walk.speed())` |
| `time_ms` from stairs | C57.3, C58 | `(long)((1000.0 * 0.4 * |steps|) / walk.speed())` |
| Elevator hop time | C80 | `(int)(elevator.hopTime().toSeconds() * levels)` |
| Public direct-itinerary generalized cost | C108 | `centiseconds = Math.round(lastWeight × 100)`; then integer `(centiseconds + 50) / 100` |

Truncation is never applied per-edge to weight; weight accumulates as a `double` and is truncated exactly once at the reporting boundary.

## Ceiling

Duration is integer ceiling division, not a float ceiling:

```
duration_seconds = div(elapsed_ms + 999, 1000)
```

(C89). This is integer arithmetic on non-negative values; do not use `ceil(elapsed_ms / 1000.0)`.

## Multiplication Order

### Non-Wheelchair Reluctance (C63)

1. `reluctance = walk.reluctance()`
2. If `isStairs()`: `reluctance *= walk.stairsReluctance()`

### Wheelchair Reluctance (C64)

1. `reluctance = accessible ? 1.0 : inaccessibleStreetReluctance`
2. `reluctance *= walk.reluctance()`
3. If `isStairs()`: `reluctance *= wheelchair.stairsReluctance()`
4. If `|edgeSlope| - wheelchair.maxSlope() > 0` and `slopeExceededReluctance > 0`:
   `reluctance *= (1.0 + 100.0 * slopeExceededBy * slopeExceededReluctance)`

Then: `weight = time_seconds * reluctance` (C62).

The slope test uses `abs(edgeSlope)` (C66), so a reverse edge with negated slope is penalised identically. `slopeExceededReluctance == 0` disables the slope term entirely (C67).

## Tie-breaking

Graph planning must be independent of row insertion order (AC-33).

- **Vertex keys**: every vertex key serializes to a canonical string via `sort_key/1`. The key scheme is `{:stop | :entrance | :pathway_node | :boarding_area, id}` and `{:elevator_hop, element_key, pathway_id}`.
- **Outgoing edges**: visited in a documented canonical edge order (sorted by edge `sort_key/1`).
- **Priority queue**: ordered by `{weight, vertex_sort_key}`.
- **Equal-weight arrivals**: a second equal-weight arrival at the same vertex increments the tie measurement counter and is discarded. The first canonical arrival wins. Duplicate queue keys cannot reintroduce row order.

OTP's heap order under equal cost is not part of its contract; fixing ours makes all implementations agree with each other. Step 18 measures how often it matters.

**Measured tie frequency** (`mix pathways.ties --seed 1 --feeds 100`, 3–10 elements per feed): 2771 reachable queries, 29 with at least one equal-cost alternative (1.05%), of which 22 (0.79%) occur in feeds containing elevator pathways. Ties are rare but non-negligible; canonical ordering is load-bearing.

## Step Dispatch Order

The C140 chain, in evaluation order. Arms marked **unreachable** never fire for GTFS pathways (they require OSM street edges):

| Order | Match | Outcome |
| --- | --- | --- |
| 1 | `FreeEdge` | no step (skip) |
| 2 | `StreetTransitEntranceLink` | step with entrance metadata |
| 3 | `backMode == null` | no step (skip) |
| 4 | `getGeometry() == null` | no step — why `ElevatorHopEdge` is silent |
| 5 | `ElevatorAlightEdge` | step, `:elevator` direction (C146) |
| 6 | `EscalatorEdge` | **unreachable** (OSM only) |
| 7 | `StreetEdge` with `isStairs()` | **unreachable** (OSM only) — C144 |
| 8 | back vertex is `StationEntranceVertex` | **unreachable** (OSM only) |
| 9 | `PathwayEdge` with signpost | step, `:follow_signs`, name = signpost (C141) |
| — | fallthrough | generic street logic, name `"pathway"` (C142) |

Consequences:
- `ElevatorBoardEdge` has coincident geometry and falls through to a derived
  generic step named `"ElevatorBoardEdge"`; `ElevatorHopEdge` alone is silent
  (C84, C85).
- An elevator always yields `:elevator`, never `:follow_signs` (C146).
- A GTFS `STAIRS` pathway never produces a stairs step (C144).
- A GTFS `ESCALATOR` pathway never produces an escalator step (C144).
- Consecutive unsignposted pathways merge into one step named `"pathway"` (C142).
- A new generic pathway step computes the same geometric relative turn as OTP
  (`:hard_left` through `:hard_right`); `:depart` applies only when there is no
  previous visible geometry (C142).
- The `:elevator` step reports zero distance (C145).

## Verified Constant Identities

| Identity | Value | Notes |
| --- | --- | --- |
| `6371.01 * 1000` | `6_371_010.0` | Same double; hex `41584db080000000`. Write as the product to match OTP textually (C30). |
| `p2(a)` | `a * a` | Not `pow(a, 2)`. Multiplication is correctly rounded; `pow` is not guaranteed to be. |
| `to_radians(d)` | `d * pi / 180.0` | Multiplication then division, in that order. |

## Per-Language Traps

### Elixir

- `trunc/1` truncates toward zero (matches Java `(long)`/`(int)`). `Float.floor/1` rounds toward negative infinity. On negative values they diverge. All cost-path casts must use `trunc/1`.
- Erlang `:math.pow/2` is not the same as `a * a`; use multiplication directly.
- `:gb_sets` for the priority queue; ordering is term-order on tuples, which gives `{weight, sort_key}` the right semantics.

### Python

- `/` is true division (returns float); `//` is floor division. The cost model needs true division followed by `int()` (which truncates toward zero, matching Java). Never use `//` for `time_ms` computation.
- Python integers are arbitrary precision. A `(long)` cast in Java silently truncates at 2^63; Python never does. This is irrelevant for station-scale values but must not mask an overflow bug in a port.
- `math.trunc()` truncates toward zero; `math.floor()` rounds toward negative infinity.

### JavaScript

- A single `number` type (IEEE-754 double) where OTP distinguishes `int`, `long`, and `double`. Integer truncation must be explicit: `Math.trunc()` or `|0` (the latter only for values in int32 range).
- `Math.ceil()` on a float division is not the same as integer `div(n + 999, 1000)` for large values. Use integer arithmetic for duration.
- No `long` type; values above 2^53 lose precision. Station-scale costs are well within range, but elapsed epoch milliseconds are not — keep them as integers via `BigInt` or ensure they never exceed 2^53.

## Smoke Values

A new port must reproduce these before touching the corpus.

### C86 — Default 1-Level Elevator, Walking

| Edge | Time (s) | Weight |
| --- | --- | --- |
| `ElevatorBoardEdge` | 90 | 195 (`15 + 2.0 * 90`) |
| `ElevatorHopEdge` | 20 | 40 (`2.0 * 20`) |
| `ElevatorAlightEdge` | 0 | 1 |
| **Total** | **110** | **236** |

### C106 — Slope Penalty Table

Configuration: `traversalTime=60`, `maxSlope=0.08`, `slopeExceededReluctance=1`, `walk.reluctance=2.0`, accessible.

| `slope` | Expected `(int) weight` |
| --- | --- |
| 0.07 | 120 |
| 0.08 | 120 |
| 0.09 | 239 |
| 0.091 | 251 |
| 0.0915 | 257 |
| 0.11 | 480 |

The "one below" values (239, 251, 257) are artefacts of binary representation of decimal slopes (C107), not of any rounding policy. They are the primary diagnostic for multiplication-order errors.
