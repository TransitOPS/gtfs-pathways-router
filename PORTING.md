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

## Ordering (ordering-v1)

Graph planning must be independent of pathway-row insertion order (AC-33). `ordering-v1`
is the immutable, cross-language byte-order contract for every vertex, edge, and
priority-queue tiebreaker. Compare all encoded values by unsigned lexicographic byte
order.

### Grammar and identity fields

```
encode(key)   = concat(frame(field) for field in fields(key))
frame(s)      = escape(utf8(s)) ++ <<0x00>>
escape(bytes) = replace each 0x00 byte with 0x00 0xFF
```

Every field is a well-formed Unicode scalar sequence encoded as UTF-8. The field
sequence has a mandatory leading namespace token:

| Identity | Fields, in order |
| --- | --- |
| Vertex — stop / entrance / pathway node / boarding area | `"v"`, kind token, `id` |
| Vertex — elevator hop | `"v"`, `"elevator_hop"`, element kind token, element id, `pathway_id` |
| Edge — pathway | `"e"`, `"pathway"`, from-vertex fields (without `"v"`), to-vertex fields (without `"v"`), `pathway_id` |
| Edge — elevator board / hop / alight | `"e"`, kind token, from-vertex fields (without `"v"`), to-vertex fields (without `"v"`) |

Kind tokens are the existing ASCII names: `stop`, `entrance`, `pathway_node`,
`boarding_area`, `elevator_hop`, `pathway`, `elevator_board`, and
`elevator_alight`. An empty field is valid: `frame("") = <<0x00>>`.

### Why this framing is the contract

`0x00` is the terminator because it is the only byte below every possible content
byte: content can include `0x00` for U+0000. A proper-prefix field must therefore end
below the longer field's next content byte. Embedded NUL is escaped as `0x00 0xFF`.
`0xFF` is not a valid UTF-8 byte, so for well-formed content that pair is unambiguous,
and its second byte sorts above every valid UTF-8 byte. The escape rule and the
well-formedness requirement are one contract: accepting malformed bytes would break
this proof.

The `"v"` / `"e"` namespace tokens are structural, not decorative. In particular,
`elevator_hop` is both a vertex and edge kind; the namespace prevents injectivity from
depending on an incidental property of the tag set. Edge identities include both
`from` and `to`, plus `pathway_id` for pathway edges. This makes edge identity globally
total; `from` is constant inside one adjacency list, so it does not change traversal
order there. Injectivity follows from terminated fields, arity determined by the
leading namespace and kind tokens, and the fact that no kind token is a prefix of
another token in its namespace.

Do not replace the grammar with field-wise string comparison. Elixir compares UTF-8
binaries by bytes, Python compares `str` by code point, and JavaScript compares UTF-16
code units. For example, JavaScript orders `"\u{10000}"` before `"�"` because
`0xD800 < 0xFFFD`, while UTF-8 byte order gives `"�" < "\u{10000}"`. A single
framed UTF-8 byte representation is what gives all ports the same order.

### Preservation limits and deterministic route choice

`ordering-v1` has the same relative order as the former colon-joined scheme for all
cross-kind comparisons and for comparisons whose first differing field is the final
field of both keys. It can differ only when matching fields precede position *i*, field
*i* in one key is a proper prefix of field *i* in the other, that field is not final,
and the next byte of the longer value is at most `0x3A` (for example digits, `-`, `.`,
`+`, `,`, `/`, or `:` itself).

A next byte strictly below `0x3A` always flips the order: the old scheme compares it
against the separator `:` and ranks the longer value first, while `0x00` ranks the
shorter value first. A next byte *equal* to `0x3A` does not resolve the legacy
comparison at that position at all — it matches the separator, so the old scheme keeps
reading into the following field and may still disagree with this grammar depending on
that content. Treat `0x3A` as part of the divergence class, not as a safe boundary.

For example, `{:elevator_hop, {:stop, "A"}, "x"}` and
`{:elevator_hop, {:stop, "A1"}, "a"}` compare `":"` with `"1"` under the old
scheme, but `0x00` with `"1"` under this grammar.

This class is measured rather than assumed. The generator reserves the first two stop
positions for the proper-prefix pair `P1` / `P1-2` (`Generator.identifier/3`), so the
corpus does contain the pair. **Measured A/B divergence**
(`mix pathways.ordering_ab --seed 1 --feeds 100`): 2627 reachable queries, 0 legacy
collisions, 0 prefix divergences, 0 unclassified.

That zero is the expected result, not a coverage gap. The divergence is real at the key
level — `{:elevator_hop, {:stop, "P1"}, _}` and `{:elevator_hop, {:stop, "P1-2"}, _}` do
rank oppositely under the two schemes, because the element id is non-final there. It
cannot change a route, for a structural reason:

- A hop vertex's only successors belong to its own elevator pathway (the opposite hop, or
  its own element via the alight edge). Two hops at *different* elements therefore never
  contend to be the first arrival at a shared successor, so their flipped queue order does
  not propagate.
- The routes reconverge at `{:stop, id}`, where `id` is the final field — precisely the
  case this section states is order-preserving. Both schemes agree there.
- Two adjacency edges that diverge on a non-final field differ in their `to` element, so
  they lead to different successors; two edges sharing a successor differ only in
  `pathway_id`, which is final.

Evidence: 2627 corpus queries plus 20,000 targeted random feeds built from the prefix-pair
ids with elevator-weighted modes and tie-inducing traversal times, all reporting zero.
`OrderingABTest` pins the reasoning directly — it asserts the pair does reorder the hop
vertices, and that no reachable query changes itinerary. If a future change makes an
element id decisive, that test fails rather than the count silently staying at zero.

Equal-weight arrivals use the encoded vertex bytes as the tiebreaker; the first
canonical arrival wins and a second equal-weight arrival at that vertex is discarded and
marks that vertex as tied. `tie_count` is therefore the number of *vertices* holding at
least one equal-weight alternative, not the number of redundant arrivals, and a vertex
later reached by a strictly cheaper path stops being counted. Consequently, a tie-broken route is a
function of ID spelling: renaming a stop can change which equal-cost itinerary wins.
That result is deterministic and intended. OTP's equal-cost heap order is not part of
its contract; the byte order makes ports agree with one another.

**Measured tie frequency** (`mix pathways.ties --seed 1 --feeds 100`, 3–10 elements per feed): 2627 reachable queries, 97 with at least one equal-cost alternative (3.69%), of which 52 (1.98%) occur in feeds containing elevator pathways. Ties are uncommon but far from negligible; canonical ordering is load-bearing. Re-run this measurement whenever the generator's feed shape or identifier alphabet changes — broadening the identifier alphabet moved these numbers once already.

### Unicode boundary

The loader, not the ordering layer, validates primary stop, pathway, and level entity
identifiers before string normalization. An ill-formed identifier emits warning
`ill_formed_id` and drops that entity, preserving the project's diagnostic-not-build-
abort policy. Invalid reference fields retain their existing missing-reference path
because they never become ordering identity. `ordering-v1` implementations treat
well-formed Unicode as a precondition; direct internal misuse is an invariant violation
and must be rejected rather than silently repaired or substituted.

### Priority-queue key

The priority key is one byte string:

```
queue_key(weight, vertex) = encode_weight(weight) ++ encode_vertex(vertex)
```

Reject NaN and both infinities. Canonicalize both `-0.0` and `+0.0` to `+0.0`, then
write the binary64 bits as eight big-endian bytes. If the sign bit is set, invert all
64 bits; otherwise XOR the bits with `0x8000_0000_0000_0000`. Unsigned byte order now
equals numeric order, so the queue has one comparison primitive. In Elixir,
`:gb_sets` stores `{queue_key_binary, vertex}`; the vertex term cannot be reached as a
tiebreaker because the byte key is unique for `(weight, vertex)`.

### Compatibility policy

The version identifier is exactly `ordering-v1`. Any change to bytes produced for any
input is a new version with a new vectors file (for example, `ordering-v2`); never
amend `ordering-v1` in place. Vector files declare both their format and
`ordering_version`; an implementation that does not declare support for that version
must fail closed. Corpus artifacts record the ordering version that produced their
expectations.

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
- `<>` concatenates invalid bytes silently. Validate identity strings with `String.valid?/1` at the loader boundary; ordering must reject direct invalid input rather than repairing it.
- `:gb_sets` for the priority queue stores `{queue_key_binary, vertex}`. The byte key, not Erlang term order, supplies the complete ordering.

### Python

- `/` is true division (returns float); `//` is floor division. The cost model needs true division followed by `int()` (which truncates toward zero, matching Java). Never use `//` for `time_ms` computation.
- Python integers are arbitrary precision. A `(long)` cast in Java silently truncates at 2^63; Python never does. This is irrelevant for station-scale values but must not mask an overflow bug in a port.
- `math.trunc()` truncates toward zero; `math.floor()` rounds toward negative infinity.
- `str` can hold lone surrogates (for example through `surrogateescape`); `.encode("utf-8")` must surface that failure. Do not use `errors=` or `surrogatepass` for ordering fields.
- Do not push `(weight, bytes, vertex_tuple)` into `heapq`: that reintroduces a runtime fallback and can fail on heterogeneous tuples. Push the single encoded queue key plus payload.

### JavaScript

- A single `number` type (IEEE-754 double) where OTP distinguishes `int`, `long`, and `double`. Integer truncation must be explicit: `Math.trunc()` or `|0` (the latter only for values in int32 range).
- `Math.ceil()` on a float division is not the same as integer `div(n + 999, 1000)` for large values. Use integer arithmetic for duration.
- No `long` type; values above 2^53 lose precision. Station-scale costs are well within range, but elapsed epoch milliseconds are not — keep them as integers via `BigInt` or ensure they never exceed 2^53.
- `TextEncoder` silently replaces unpaired UTF-16 surrogates with U+FFFD. Pre-scan and reject unpaired surrogates before encoding or the encoder is non-injective.
- `Uint8Array` has no lexicographic `<`; write an explicit unsigned bytewise comparator.
- Iterating a JavaScript string by UTF-16 code unit produces the wrong bytes for U+10000 and above; use scalar iteration (`for...of`) when validating strings.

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
