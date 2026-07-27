# OpenStationTripPlanner

When a transit agency produces GTFS Pathways data, the team that made it wants to see it work: plan trips through the station, check the signage steps and elevator routing, edit the data, look again. OpenTripPlanner contains the right routing logic for those trips. It is also built to serve one finished feed per process, which makes it hard to check in-progress work or to compare multiple GTFS versions.

`gtfs-pathways-router` extracts OTP's in-station routing into small standalone libraries. Load three GTFS files, ask for a trip between any two station elements, get an itinerary with turn-by-turn signage steps.

Three implementations are planned:

| Language | Reason |
| --- | --- |
| Elixir | Integration into Pathways Studio, an Elixir GTFS Pathways editing tool |
| Python | In-station planning for the transit-data community without a Java service |
| JavaScript | Same, in the browser and in Node |

Related documents in this folder:

- `docs/GTFS-Pathways-in-OTP.md`: field-by-field account of how OTP handles each pathway field.
- `docs/OpenStationTripPlanner-Analysis.md`: deep guide to the OTP code paths, with full cost formulas.
- `docs/OpenStationTripPlanner-Verification.md`: the claims below, tested live against a real agency's published pathways data.

---

## 1. Why not just use OTP?

Three reasons, most important first.

### Testing a data edit should not require a service restart

OTP builds or loads a graph, then serves it (`OTPMain.startOTPServer`). There is no reload endpoint. `ConfigModel.java` states the position directly: config "is cached, and not reloaded even if it is changed on the filesystem." Changing GTFS data means rebuilding the graph and restarting the process. Realtime updaters do not help: GTFS-RT and SIRI overlay trip-time changes on a snapshot and never touch pathways, stops, or levels.

Versions compound the problem. Multiple different feeds coexist fine (entity IDs are feed-scoped), but two versions of the same feed cross-contaminate one graph: transfer generation links elements across both, and both are live by calendar date. Comparing "before edit" and "after edit" means two instances or a restart between builds.

For an editor where a user tweaks `pathways.txt` and wants to see the effect, a rebuild and restart between every edit makes the tool unusable. In a library, a feed version is just an argument: build the station graph in memory, per call, from whichever version the user is inspecting.

### Most of OTP is not involved in these trips

For a walk-only in-station query, OTP bypasses most of itself. Transit routing short-circuits immediately (`TransitRouter.route()` returns empty when transit is disabled). OSM is unused; pathway edges come from GTFS. Realtime is unused. What remains is a small graph and a shortest-path search.

The unused parts cannot be skipped. The OneBusAway reader requires agency, routes, trips, stop_times, and calendar files before it will load anything, so testing one station's pathway data means fabricating and maintaining a complete feed, then building a graph and running a JVM service.

### The logic is small enough to reimplement and verify

What remains after the bypass is a closed set of rules: three input files, explicit graph-construction rules, a cost model built from published constants, and a shortest-path search. That is small enough to implement as a library in any language, and, more importantly, testable: run the same queries against a pinned OTP build and assert the outputs match (section 4). Stop-to-stop routing, signage steps, elevator decomposition, and wheelchair rerouting have already been verified this way against a real agency's published station data.

### A smaller point: OTP cannot plan from an entrance

OTP's stop-ID index contains only `location_type=0` stops (see `StreetIndex.java`: the `stopVertices` map is built exclusively from `TransitStopVertex`). Entrances, pathway nodes, and boarding areas cannot be named as an origin or destination; a query by entrance ID returns `LOCATION_NOT_FOUND`. The fallback is coordinates, and coordinate linking snaps only to street edges, never to pathways, so the workaround for "plan from this entrance" is loading an OpenStreetMap extract for the entire surrounding area. We verified this: the entrance ID fails identically with and without OSM loaded, while the entrance's coordinates work only when a 44 MB citywide street network is present.

This is a known, fixable limitation rather than a reason to leave OTP. But it blocks the query an in-station tool asks most, entrance to platform, so the libraries make every station element addressable from day one.

---

## 2. The data: three files

GTFS only. No OSM.

**`stops.txt`**: `stop_id`, `location_type` (0–4), `parent_station`, `level_id`, `wheelchair_boarding`, `stop_lat`, `stop_lon`, `stop_name`.

**`pathways.txt`**: every field except `min_width` and `wheelchair_traversal_time`, which OTP does not read. `PathwayMapper` maps mode, from/to stop, `signposted_as`, `reverse_signposted_as`, `is_bidirectional`, and the four optional numerics (`traversal_time`, `length`, `stair_count`, `max_slope`), each only when the source marks it as set.

**`levels.txt`**: `level_index` and `level_name`, joined via `level_id`. Consulted only to count elevator hops.

The extracted libraries need these three files. OTP needs a complete valid feed to build at all.

### Default preferences are part of the data contract

Output only matches OTP if the defaults match:

| Setting | Default | Source |
| --- | --- | --- |
| Walk speed | 1.33 m/s | `WalkPreferences` |
| Walk reluctance | 2.0 | `WalkPreferences` |
| Stairs reluctance | 2.0 | `WalkPreferences` |
| Metres per stair step | 0.4 | `PathwayEdge.traverse` |
| Wheelchair max slope | 0.083 | `WheelchairPreferences` |
| Wheelchair inaccessible-street reluctance | 25 | `WheelchairPreferences` |
| Wheelchair stairs reluctance | 100 | `WheelchairPreferences` |
| Wheelchair slope-exceeded reluctance | 1 | `WheelchairPreferences` |
| Elevator board cost | 15 s | `ElevatorPreferences` |
| Elevator board slack | 90 s | `ElevatorPreferences` |
| Elevator hop time | 20 s per level | `ElevatorPreferences` |
| Elevator reluctance | 2.0 | `ElevatorPreferences` |

In the station we tested, the same platform trip takes 130 seconds walking and 324 seconds in wheelchair mode, because the cost model reroutes through two elevators to avoid the stairs. Get a constant wrong and the library recommends a different path through the station than the reference does.

Full formulas (reluctance composition, elevator weight accumulation, slope penalty shape) are in `OpenStationTripPlanner-Analysis.md`.

---

## 3. The code: eight places

| File | Purpose |
| --- | --- |
| `application/.../gtfs/mapping/PathwayMapper.java` (+ `PathwayModeMapper`, `StopMappingWrapper`) | GTFS import into the pathway/station-element model, including the level join |
| `application/.../graph_builder/module/AddTransitEntitiesToGraph.java` | Vertex and edge construction rules |
| `street/.../street/model/edge/PathwayEdge.java` | Traversal-time precedence and weight |
| `street/.../street/model/edge/StreetEdgeReluctanceCalculator.java` | Walk and wheelchair reluctance formulas |
| `street/.../street/model/edge/Elevator{Board,Hop,Alight}Edge.java` | Elevator cost model |
| `street/.../street/geometry/SphericalDistanceLibrary.distance` | Great-circle fallback distance |
| Search | Plain Dijkstra suffices |
| `application/.../routing/algorithm/mapping/StatesToWalkStepsMapper.java` | Step and narrative mapping |

### What each contributes

**Graph construction** (`AddTransitEntitiesToGraph`): one vertex per station element. Non-elevator pathways become a `PathwayEdge`; when `length` is absent or zero, the distance is the great-circle distance between the two vertices. Bidirectional pathways get a reverse edge carrying `reverse_signposted_as` and negated `stair_count` and `max_slope`. Boarding areas get implicit low-cost pathway edges to and from their parent stop. Elevator pathways decompose into board, hop, and alight edges, one triple per direction, with the hop level count taken from the `levels.txt` indexes (falling back to 1 level when either end has no level).

**Traversal time precedence** (`PathwayEdge.traverse`), in order:

1. `traversal_time` if set,
2. else `length / walk_speed` if `length > 0`,
3. else `0.4 × |stair_count| / walk_speed` if `stair_count > 0`,
4. else no elapsed time and a flat weight of 1.

When time is non-zero, weight is seconds × reluctance. Reluctance is the wheelchair formula when wheelchair mode is on, otherwise `walk_reluctance × (stairs ? stairs_reluctance : 1)`.

**Elevators**: board adds `boardCost + reluctance × boardSlack` weight and `boardSlack` time; hop adds `reluctance × time` and `time`, where time is `traversal_time` if positive, else `hopTime × levels`; alight adds weight 1 and no time.

**Search**: OTP runs A* with a Euclidean heuristic. Inside a station the heuristic saves no work: the coordinates barely differ, and an elevator covers zero horizontal distance. Plain Dijkstra produces identical paths and is simpler to keep consistent across three languages.

**Steps**: a pathway edge with `signposted_as` produces a step named by the sign text with `relativeDirection: FOLLOW_SIGNS`; without it, the name falls back to the literal string `"pathway"`. Elevator alight produces `relativeDirection: ELEVATOR`.

### Estimated scope

GTFS parser for three files, graph construction rules, Dijkstra, cost model, step mapper. That is the whole reimplementation.

### Deliberate divergences

Each divergence is intentional and recorded here, not discovered later:

- **Any station element may be an endpoint.** Entrances, pathway nodes, and boarding areas are addressable by ID. The reason this project exists.
- **No street network.** Coordinate-based origins are out of scope; queries address station elements by ID.
- **No A\*.** Dijkstra only, for portability.
- **Levels resolve for all station elements.** OTP's `findStopLevel` looks up `getRegularStop`, so a level on an entrance or pathway node never reaches the elevator hop count. The libraries read the level from whichever element carries it.

Everything not on this list is a parity target.

---

## 4. Testing: golden tests against a pinned OTP

One corpus, shared by all three implementations.

### Setup

1. **Pin an OTP commit.** Defaults and behavior change across releases; record the commit hash next to the corpus.
2. **Build a GTFS-only graph.** No OSM. A single-station feed builds and serves in under a minute. OTP handles pathway graphs fine without a street network.
3. **Use `location_type=0` stops as test endpoints.** That is all OTP can address. Entrance-to-platform cases still get fixtures, but their expected values are computed by hand from the cost model, not captured from OTP.
4. **Query the GraphQL API** with direct WALK mode.

### Compare

- Itinerary duration
- Walk distance
- Step sequence: `streetName` and `relativeDirection`, including `FOLLOW_SIGNS` and `ELEVATOR`
- Generalized cost, where the API exposes it

### Cases to cover

- Each branch of the time-precedence chain: `traversal_time` set; `length` only; `stair_count` only; nothing set.
- Wheelchair mode: slope penalty above and below `maxSlope`, stairs reluctance, elevator accessibility costs.
- Bidirectional pathways traversed both ways, checking reverse signage and negated stairs/slope.
- Elevators spanning one level and several levels.
- Boarding-area hops over the implicit low-cost edges.

The station feed we verified against is the first corpus entry. It exercises signposts, stairs, escalators, elevators with `levels.txt`, fare gates, paid-area topology, boarding-area bridging, and accessible versus stairs-only entrances in one station. It also covers ground OTP's own test suite does not: the only pathway fixture in the OTP repo has no levels, no elevators, and no signposted pathways.

### Parity caveats to encode as test knowledge

- **OTP rounds preference values.** `Units.reluctance` and `Units.speed` round to 2, 1, or 0 decimals depending on magnitude. Reproduce the rounding, or expect small drift.
- **Descending stairs get no stairs reluctance.** `isStairs()` is `steps > 0`, and the reverse edge carries a negated `stair_count`, so downward stairs are treated as flat.
- **Empty pathways add weight 1 with zero elapsed time.** A pathway with no time, length, or stairs still costs something and takes nothing.
- **Elevator levels default to 1** when either endpoint has no resolvable level, and OTP resolves levels only for `location_type=0` stops.
