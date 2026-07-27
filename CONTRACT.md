# Behavioral Contract

Stable registry of 152 testable claims derived from `docs/OpenStationTripPlanner-Analysis.md` §6. IDs are permanent — corpus cases and test tags reference them across three languages. Never renumber.

## Contract Registry

| id | claim | scope | verified | notes |
| --- | --- | --- | --- | --- |
| C1 | `pathways.txt` fields read: `pathway_id`, `pathway_mode`, `from_stop_id`, `to_stop_id`, `signposted_as`, `reversed_signposted_as`, `is_bidirectional`, `traversal_time`, `length`, `stair_count`, `max_slope`. (§1.3) | parity | transcribed | |
| C2 | `min_width` and `wheelchair_traversal_time` are read by the reader and **never used**. (§1.6) | na-not-applicable | transcribed | |
| C3 | `is_bidirectional` is true iff the value is exactly `1`. (§1.3) | parity | transcribed | |
| C4 | Unset `traversal_time` → `0`; unset `length` → `0.0`; unset `stair_count` → `0`; unset `max_slope` → `0.0`. Absent and zero are indistinguishable after mapping. (§1.3) | parity | transcribed | |
| C5 | A blank or absent `pathway_id` aborts the build with `IllegalArgumentException`. (§1.12) | diverged | transcribed | D5 |
| C6 | `pathway_mode` → `PathwayMode`: `1→WALKWAY`, `2→STAIRS`, `3→MOVING_SIDEWALK`, `4→ESCALATOR`, `5→ELEVATOR`, `6→FARE_GATE`, `7→EXIT_GATE`, everything else (including `0`/absent) `→UNKNOWN`, never an error. (§1.5) | parity | transcribed | |
| C7 | Endpoint dispatch on `location_type`: `0→RegularStop`, `2→Entrance`, `3→PathwayNode`, `4→BoardingArea`. (§1.4) | parity | transcribed | |
| C8 | `location_type = 1` (station) or `≥ 5` as a pathway endpoint yields `null`, and the `Pathway` constructor's `Objects.requireNonNull` **aborts the entire graph build with an NPE** — no warning, no skip. (§1.4) | diverged | transcribed | D5 |
| C9 | Station elements are mapped once per OBA instance and memoised, so the same element referenced by two pathways is the same object. (§1.3) | parity | transcribed | |
| C10 | `wheelchair_boarding` → `Accessibility`: `0→NO_INFORMATION`, `1→POSSIBLE`, `2→NOT_POSSIBLE`, anything else **throws**. (§1.10) | parity | transcribed | |
| C11 | A null accessibility on a `StationElement` builder is coerced to `NO_INFORMATION`. (§1.10) | parity | transcribed | |
| C12 | All station-element types read: id, name, code, desc, lat/lon, `wheelchair_boarding`, `level_id`, `parent_station`. (§1.7) | parity | transcribed | |
| C13 | `parent_station` is scoped by **the child stop's** agency id, not through `IdFactory`. (§1.7) | na-no-transit | transcribed | |
| C14 | Pathway nodes default to name `"Pathway node"`, boarding areas to `"Boarding area"`, when `stop_name` is absent. Stops and entrances get no default name. (§1.7) | parity | transcribed | |
| C15 | A boarding area's parent is a **stop**, not a station; entrances and pathway nodes resolve their parent from the station map. (§1.7) | na-not-applicable | transcribed | |
| C16 | A station element with no coordinate inherits its parent station's coordinate; with neither, a call to `getCoordinate()` throws `IllegalStateException`. (§1.8) | parity | transcribed | |
| C17 | `levels.txt` is reachable only via `stops.txt.level_id`; an unreferenced level is invisible. `StopLevel.index` is a **`double`**. (§1.9) | parity | transcribed | |
| C18 | `Pathway.isPathwayModeWheelchairAccessible()` is `mode != STAIRS && mode != ESCALATOR` — the **only** accessibility signal a pathway carries. It ignores endpoint `wheelchair_boarding`, `max_slope`, `stair_count`, `min_width`. `UNKNOWN` counts as accessible. (§1.11) | parity | transcribed | |
| C19 | There is **no pathway validator and no repair pass**. The only soft failure is a missing endpoint vertex at edge-creation time, which produces a raw `LOG.warn` (not a `DataImportIssue`) and drops the edge. (§1.12) | diverged | transcribed | D5 |
| C20 | Build order: stops → entrances → station centroids → pathway nodes → boarding areas → pathway edges. (§2.1) | na-not-applicable | transcribed | |
| C21 | Vertex per `location_type`: `0→TransitStopVertex`, `2→TransitEntranceVertex`, `3→TransitPathwayNodeVertex`, `4→TransitBoardingAreaVertex`, plus opt-in `StationCentroidVertex`. The first four extend `StationElementVertex` and are keyed by `FeedScopedId`; `StationCentroidVertex` extends `Vertex` directly. (§2.2) | parity | transcribed | |
| C22 | `TransitPathwayNodeVertex` and `TransitBoardingAreaVertex` carry **no** wheelchair accessibility, though their domain objects do. (§2.2) | parity | transcribed | Deliberately reproduced defect |
| C23 | `subwayAccessTime` is clamped to `≥ 0` and applied only to stops appearing in a `SUBWAY` trip pattern. (§2.3) | na-no-transit | transcribed | |
| C24 | `streetToStopTime` is charged **only** on `StreetTransitStopLink`, and is zeroed when the stop has pathways. It is never charged on a `PathwayEdge`. (§2.3) | na-no-streets | transcribed | |
| C25 | `hasPathways()` matches `PathwayEdge` on either edge list — **including** implicit boarding-area edges and **excluding** elevator triples. (§2.3) | na-no-streets | transcribed | |
| C26 | A boarding area with a parent stop produces **two zero-cost bidirectional `PathwayEdge`s** with no `pathways.txt` row. (§2.4) | parity | transcribed | |
| C27 | Those implicit edges are wheelchair-accessible **iff** the boarding area's accessibility is exactly `POSSIBLE` — stricter than the pathway-mode rule. (§2.4) | parity | transcribed | |
| C28 | A boarding area whose parent platform vertex is absent throws in `Edge`'s constructor (no warn-and-skip). (§2.4) | parity | transcribed | |
| C29 | Pathway `distance` = `length` if `length > 0` (strictly), else `SphericalDistanceLibrary.distance(fromCoord, toCoord)`. (§2.6) | parity | source | |
| C30 | That is the **accurate** great-circle `atan2` formula with `R = 6 371 010 m`, not `fastDistance`. `y = √((cos φ₂ sin Δλ)² + (cos φ₁ sin φ₂ − sin φ₁ cos φ₂ cos Δλ)²)`, `x = sin φ₁ sin φ₂ + cos φ₁ cos φ₂ cos Δλ`, `d = R · atan2(y, x)`. (§2.6) | parity | source | |
| C31 | `Coordinate.y` is latitude and `Coordinate.x` is longitude throughout. (§2.6) | parity | source | |
| C32 | Coincident endpoints ⇒ `distance = 0`, which is common because of the parent-station coordinate fallback. (§2.6, §1.8) | parity | transcribed | |
| C33 | The distance is computed **once** and shared by forward and reverse edges. (§2.5) | parity | transcribed | |
| C34 | Only `ELEVATOR` is decomposed. `WALKWAY`, `STAIRS`, `MOVING_SIDEWALK`, `ESCALATOR`, `FARE_GATE`, `EXIT_GATE`, `UNKNOWN` all become an ordinary `PathwayEdge`. (§2.5) | parity | transcribed | |
| C35 | `PathwayMode` is **not stored on the edge**. After graph build, mode survives only as the `wheelchairAccessible` boolean and the elevator/non-elevator split. `FARE_GATE` and `MOVING_SIDEWALK` are indistinguishable at routing time. (§2.5) | parity | transcribed | |
| C36 | A GTFS `ESCALATOR` pathway does **not** become an `EscalatorEdge`; `EscalatorPreferences` never applies to pathways. (§2.5, §3.4) | parity | transcribed | |
| C37 | The reverse edge differs in exactly four ways: swapped endpoints, `reversed_signposted_as`, negated `stair_count`, negated `slope`. `traversalTime`, `distance` and `wheelchairAccessible` are identical. (§2.5) | parity | transcribed | |
| C38 | `signposted_as`/`reversed_signposted_as` propagate as `null` when absent — no placeholder. (§2.5) | parity | transcribed | |
| C39 | Elevator decomposition creates one `ElevatorHopVertex` **per (station element, pathway)**, labelled `"elevator/<vertexLabel>_<pathwayId>"`, and a `board → hop → alight` chain. Bidirectional ⇒ 2 hop vertices and 6 edges. (§2.7) | parity | transcribed | |
| C40 | Two elevator pathways serving the same platform do **not** share hop vertices — no multi-level shaft can be expressed. (§2.7) | parity | transcribed | Deliberately reproduced defect |
| C41 | `ElevatorHopVertex extends StreetVertex`, has no `FeedScopedId`, and inherits its source vertex's coordinate. (§2.7) | parity | transcribed | |
| C42 | Elevator permission is hardcoded `PEDESTRIAN_AND_BICYCLE`. (§2.7) | na-not-applicable | transcribed | |
| C43 | Elevator accessibility is hardcoded `Accessibility.POSSIBLE`, so a **GTFS pathway elevator is never blocked and never penalised** for wheelchair users, regardless of preferences or feed content. (§2.7) | parity | transcribed | Deliberately reproduced defect |
| C44 | `levels = \|fromLevel.index − toLevel.index\|` only when both resolve **and** differ; otherwise `levels = 1`. Equal indices give `1`, not `0`. (§2.7) | parity | transcribed | |
| C45 | `findStopLevel` resolves via `getRegularStop(id)`, so it returns `null` for entrances, pathway nodes and boarding areas **even when `level_id` was set**. Entrance→platform elevators therefore always compute `levels = 1`. (§2.7) | diverged | transcribed | D4 |
| C46 | `levels = 0` is unreachable from GTFS import. (§2.7, §3.3) | parity | transcribed | |
| C47 | A nameless level presents as the `double` string of its index (e.g. `"2.0"`). (§2.7) | parity | transcribed | |
| C48 | Level metadata is attached out-of-band to the board edge (departure level) and alight edge (arrival level), and does not affect cost. (§2.7) | parity | transcribed | |
| C49 | All street linking is gated on `graph.hasStreets`. A GTFS-only build performs none. (§2.8) | na-no-streets | transcribed | |
| C50 | `StreetLinkerModule` skips any stop where `hasPathways()` is true. (§2.8) | na-no-streets | transcribed | |
| C51 | Entrances get bidirectional `StreetTransitEntranceLink`s, `WALK`-mode only. (§2.8) | na-no-streets | transcribed | |
| C52 | Pathway nodes, boarding areas and elevator hop vertices are **never** street-linked. (§2.8) | na-no-streets | transcribed | |
| C53 | A GTFS-only build still contains the complete in-station graph — all vertices, pathway edges and elevator triples. Only the street bridge is missing. (§2.8) | na-no-streets | transcribed | |
| C54 | `PathwayEdge` is never traversable by car: `createEditorForWalking` returns `null` when `currentMode() == CAR`, yielding `State.empty()`. (§3.0, §3.1) | na-pedestrian-only | transcribed | |
| C55 | Every `PathwayEdge` traversal sets `backMode = WALK`, regardless of incoming mode. (§3.0) | na-pedestrian-only | transcribed | |
| C56 | When the incoming mode is `BICYCLE`, the bike mount/dismount cost and time are charged once, and never on the first traversed edge. (§3.0) | na-pedestrian-only | transcribed | |
| C57 | Time precedence, strictly ordered and mutually exclusive: 1. `traversal_time != 0` ⇒ `time_ms = 1000 × traversalTime`; 2. else `distance > 0` ⇒ `time_ms = (long)((1000.0 × distance) / walk.speed())`; 3. else `steps > 0` ⇒ `time_ms = (long)((1000.0 × 0.4 × |steps|) / walk.speed())`; 4. else no time at all. (§3.1) | parity | source | |
| C58 | Both time casts are `(long)`, i.e. **truncation toward zero**, not rounding. (§3.1) | parity | source | |
| C59 | `isStairs()` is `steps > 0` — strictly positive. (§3.1) | parity | source | |
| C60 | Tier 3 is unreachable whenever `distance > 0`, which after rule 29 is nearly always. (§3.1) | parity | source | |
| C61 | When no time results, the edge adds `incrementWeight(1)` and **zero time** — "analogous to FreeEdge". (§3.1) | parity | source | |
| C62 | `weight = (time_ms / 1000.0) × reluctance`. There is no distance term, no fixed per-edge cost, no turn cost. (§3.1) | parity | source | |
| C63 | Non-wheelchair reluctance: `walk.reluctance() × (isStairs() ? walk.stairsReluctance() : 1)`; when walking a bicycle, the `bike().walking()` pair is used instead. (§3.2) | parity | source | |
| C64 | Wheelchair reluctance, in this multiplication order: `(accessible ? 1.0 : inaccessibleStreetReluctance) × walk.reluctance()`, then `× wheelchair.stairsReluctance()` if `isStairs()`, then — if `\|edgeSlope\| − wheelchair.maxSlope() > 0` and `slopeExceededReluctance > 0` — `× (1.0 + 100.0 × slopeExceededBy × slopeExceededReluctance)`. (§3.2) | parity | source | |
| C65 | The wheelchair formula multiplies `inaccessibleStreetReluctance` **by** `walk.reluctance()`; at defaults that is `25 × 2.0 = 50`. (§3.2, §5.1) | parity | source | |
| C66 | The slope test uses `Math.abs(edgeSlope)`, so the negated reverse edge is penalised identically — **downhill is not cheaper than uphill**. (§3.2, §3.5) | parity | source | |
| C67 | `slopeExceededReluctance == 0` disables the slope term entirely. (§3.2) | parity | source | |
| C68 | `walk.stairsTimeFactor` (default 3.0) is **never applied to a `PathwayEdge`** — `StreetEdge` only. A stairs pathway takes the same time as a flat one of equal length. (§3.2, §3.4) | parity | transcribed | |
| C69 | **A pathway is never hard-blocked for wheelchair users.** There is no accessibility-based `State.empty()` in `PathwayEdge.traverse`. (§3.2) | parity | transcribed | |
| C70 | By contrast `StreetTransitEntityLink` **does** hard-block when `wheelchair.stop().onlyConsiderAccessible() && accessibility != POSSIBLE` — and `stop` defaults to `ofOnlyAccessible()`, so at defaults an entrance with `wheelchair_boarding` `0` or `2` is unreachable. (§3.2, §3.4) | na-no-streets | transcribed | |
| C71 | `StreetTransitEntranceLink` costs exactly weight `1`, time `0` (its `getStreetToStopTime()` is hardcoded `0`), plus any accessibility penalty. (§3.2) | parity | transcribed | |
| C72 | Descending a staircase (reverse edge, `steps < 0`) incurs **no stairs reluctance**; ascending it does. (§3.5) | parity | transcribed | |
| C73 | `getSteps()` returns the signed value; nothing in the itinerary path consumes it. (§3.5) | parity | transcribed | |
| C74 | `getDistanceMeters()` returns the raw `distance`. (§3.1) | parity | transcribed | |
| C75 | `getEffectiveWalkDistance()` returns `0` when `traversalTime > 0`, else `distance` — so reported leg distance and effective walk distance legitimately disagree for timed pathways. (§3.1) | parity | transcribed | |
| C76 | Geometry is always a freshly built straight two-point line string between endpoint coordinates; degenerate when they coincide. (§3.1) | parity | transcribed | |
| C77 | `getName()` is the signpost if present, else `"pathway"`; `nameIsDerived()` is `true` exactly when there is no signpost. (§3.1) | parity | transcribed | |
| C78 | `ElevatorBoardEdge`: `time = elevator.boardSlack()`, `weight = elevator.boardCost() + elevator.reluctance() × time`. At defaults: 90 s, 195. No wheelchair logic, no permission check. (§3.3) | parity | source | |
| C79 | `ElevatorHopEdge`: `time = travelTime > 0 ? travelTime : (int)(elevator.hopTime().toSeconds() × levels)`, `weight = elevator.reluctance() × time`. At defaults with `levels = 1`: 20 s, 40. (§3.3) | parity | source | |
| C80 | The `hopTime × levels` product is cast to `int`, truncating. (§3.3) | parity | source | |
| C81 | `travelTime` of `0` and `-1` are both treated as unset (`> 0` test). (§3.3) | parity | source | |
| C82 | `ElevatorHopEdge` wheelchair gate: hard block iff `accessibility != POSSIBLE && wheelchair.elevator().onlyConsiderAccessible()` — blocking `NO_INFORMATION` too; else `NO_INFORMATION → +unknownCost`, `NOT_POSSIBLE → +inaccessibleCost`. Dead for GTFS pathways by rule 43. (§3.3, §5.2) | parity | transcribed | |
| C83 | `ElevatorHopEdge` permission: `WALK` needs `PEDESTRIAN`, `BICYCLE` needs `BICYCLE`, `CAR` needs `CAR`; `SCOOTER` and `FLEX` are unchecked. (§3.3) | na-pedestrian-only | transcribed | |
| C84 | `ElevatorHopEdge.getName()` returns `null` and its geometry is null, so it generates no walk step. (§3.3, §4.6) | parity | transcribed | |
| C85 | `ElevatorAlightEdge`: `weight = 1`, **no time**, `getDistanceMeters() = 0`, and explicit `ELEVATOR` narrative. `ElevatorBoardEdge` also has non-null coincident geometry and falls through to a derived generic `"ElevatorBoardEdge"` step in the pinned mapper; only `ElevatorHopEdge` is silent. (§3.3, §4.6) | parity | generated | |
| C86 | Worked example — default 1-level elevator, walking: **110 s total, weight 236** (90 s/195 + 20 s/40 + 0 s/1). (§3.3) | parity | transcribed | |
| C87 | Wheelchair variants of that example: `POSSIBLE` 236, `NO_INFORMATION` 256, `NOT_POSSIBLE` 3836, and no state at all under `elevatorOnlyAccessible` — but unreachable for GTFS pathways. (§3.3) | parity | transcribed | |
| C88 | `time_ms` is absolute epoch milliseconds; `weight` is a `double`. (§3.0) | parity | transcribed | |
| C89 | `getElapsedTimeSeconds()` = `(elapsedMs + 999) / 1000` — **ceiling**, and `abs`-taken so it is direction-agnostic. (§3.0) | parity | transcribed | |
| C90 | Time is the only quantity that runs backwards on an `arriveBy` search; weight always accumulates forward. (§3.0) | na-not-applicable | transcribed | |
| C91 | Negative, `NaN` or infinite weight increments set `defectiveTraversal` and abandon the traversal — they do not throw. (§3.0) | na-not-applicable | transcribed | |
| C92 | A weight decrease relative to the parent state throws `NegativeWeightException`. (§3.0) | parity | transcribed | |
| C93 | A refused traversal returns a zero-length `State[]`, never `null`. (§3.0) | parity | transcribed | |
| C94 | A `StateEditor` may be used only once. (§3.0) | parity | transcribed | |
| C95 | `WalkPreferences`: speed **1.33 m/s**, reluctance **2.0**, boardCost **600 s**, stairsReluctance **2.0**, stairsTimeFactor **3.0**, safetyFactor **1.0**. (§3.4) | parity | source | |
| C96 | `StreetEdgeReluctanceCalculator` reads the search-side `WalkRequest`, which carries the same values minus `boardCost`. (§3.4) | na-pedestrian-only | transcribed | |
| C97 | `WheelchairPreferences`: `trip = ofOnlyAccessible()`, `stop = ofOnlyAccessible()`, `elevator = ofCost(20, 3600)`, inaccessibleStreetReluctance **25**, maxSlope **0.083**, slopeExceededReluctance **1**, stairsReluctance **100**, `DEFAULT_COSTS = ofCost(600, 3600)`. (§3.4) | parity | source | |
| C98 | `ofOnlyAccessible()` leaves both costs at the sentinel **9 999 999 s**; every consumer must check `onlyConsiderAccessible()` first. (§3.4) | parity | transcribed | |
| C99 | `ElevatorPreferences` has exactly four fields: boardCost **15**, boardSlack **90 s**, hopTime **20 s**, reluctance **2.0**. There is no `boardTime` and no `hopCost`. (§3.4) | parity | source | |
| C100 | `StreetPreferences`: turnReluctance **1.0**, maxDirectDuration **4 h for every mode**, routingTimeout **5 s**, elevator = `ElevatorPreferences.DEFAULT`. There is **no** dominance preference. (§3.4) | parity | transcribed | |
| C101 | `Units.reluctance` / `normalizedFactor`: 2 dp if `\|v\| < 2`, 1 dp if `\|v\| < 10`, else 0 dp. (§3.6) | parity | transcribed | |
| C102 | `Units.speed`: `< 0` throws; `[0, 0.1)` clamps up to **0.1**; `[0.1, 2)` 2 dp; `[2, 10)` 1 dp; `[10, 340]` 0 dp; `> 340` throws. (§3.6) | parity | transcribed | |
| C103 | `Units.ratio` uses **3 dp** and range-checks `[0.0, 1.0]` — this is what preserves `maxSlope = 0.083`. (§3.6) | parity | transcribed | |
| C104 | Rounding is `BigDecimal.valueOf(v).setScale(n, HALF_UP)`; `NaN`/`Infinity` pass through. (§3.6) | parity | transcribed | |
| C105 | **No pathway value passes through `Units`.** Edge `slope`, `length`, `traversal_time`, `stair_count` and the geometric distance fallback are all raw. Only the request's `maxSlope` is rounded. (§3.6) | parity | transcribed | |
| C106 | Bit-exact cost parity requires IEEE-754 `double` arithmetic in the order `base → ×walkReluctance → ×stairs → ×slopeFactor`, then `× time_seconds`, with truncation applied only at the reporting boundary. Reference table: slope `0.07→120`, `0.08→120`, `0.09→239`, `0.091→251`, `0.0915→257`, `0.11→480` (with `traversalTime=60`, `maxSlope=0.08`, `slopeExceededReluctance=1`, `walk.reluctance=2.0`, accessible). (§3.6, §5.1) | parity | transcribed | |
| C107 | The three "one below" values are artefacts of binary representation of decimal slopes, **not** of any rounding policy. (§3.6) | parity | transcribed | |
| C108 | The public direct-itinerary generalized cost is `Cost.costOfSeconds(lastWeight).toSeconds()`: first `Math.round(lastWeight × 100)` to centiseconds, then `(centiseconds + 50) / 100` by integer division to the nearest second. Individual street-leg cost still uses `(int)(lastWeight − firstWeight)`, but that is not the itinerary field returned by the planning API. (§3.6, §4.5) | parity | generated | |
| C109 | Four searches run per request — direct street, direct flex, transit, carpooling — sequentially by default (`ParallelRouting` is off). (§4.1) | na-no-transit | transcribed | |
| C110 | Linking happens once, before all searches, and its temporary vertices/edges are disposed when `route()` returns. (§4.1) | na-no-transit | transcribed | |
| C111 | `TransitRouter.route()` returns an empty result immediately when `!request.journey().transit().enabled()`, **before** the service-period check. (§4.1) | na-no-transit | transcribed | |
| C112 | A via search disables the direct street search entirely. (§4.1) | na-no-transit | transcribed | |
| C113 | When `directMode` is `NOT_SET`, `WALK` is substituted but the resulting itineraries are flagged for removal — so an in-station walk itinerary survives only with an explicit `directMode = WALK`. (§4.1) | na-no-transit | transcribed | |
| C114 | `DirectStreetRouter` pre-check: proceed iff `SphericalDistanceLibrary.distance(firstFrom, firstTo) < maxDirectDuration(mode) × modeSpeed` (strict). For WALK at defaults the limit is `14 400 × 1.33 = 19 152 m`. It uses the **accurate** distance. (§4.2) | na-no-streets | transcribed | |
| C115 | `PathNotFoundException` is swallowed into an empty list — no routing error. (§4.2) | diverged | transcribed | D9 |
| C116 | Location resolution tries **stop id first**; the coordinate is used only if the id resolves to nothing. (§4.3) | diverged | transcribed | D1 |
| C117 | Stop-id precedence: exact stop vertex → station centroid vertex → child stops of a station/multi-modal station/group. (§4.3) | diverged | transcribed | D1 |
| C118 | `StreetIndex` indexes exactly two vertex types by `FeedScopedId`: `TransitStopVertex` and `StationCentroidVertex`. (§4.3) | diverged | transcribed | D1 |
| C119 | **Entrance, pathway-node and boarding-area ids are unresolvable as origin or destination** — they are siblings, not subclasses, of `TransitStopVertex`, and `findStopOrChildStops` never consults `entrancesById`. (§4.3) | diverged | transcribed | D1 |
| C120 | A coordinate location snaps to **`StreetEdge` only** — never to a `PathwayEdge`, elevator edge or transit link edge — searching 100 m then 1000 m. (§4.3) | na-no-streets | transcribed | |
| C121 | Consequences of 119 + 120: in a GTFS-only graph the only addressable in-station query is stop-id → stop-id (or station id, expanding to child platforms). (§4.3) | diverged | transcribed | D1 |
| C122 | An origin gets one outgoing `TemporaryFreeEdge`; a destination one incoming one; a via location both. (§4.3) | na-no-streets | transcribed | |
| C123 | `isDisconnected` **exempts `TransitStopVertex`**: any transit stop in the vertex set makes the set "connected" regardless of edges. This is what lets an unlinked GTFS-only stop be an origin. (§4.3) | na-no-streets | transcribed | |
| C124 | The guard is not an island check — it only asserts at least one edge in the required direction. (§4.3) | na-no-streets | transcribed | |
| C125 | From and to sharing any vertex produces `WALKING_BETTER_THAN_TRANSIT` rather than a zero-length itinerary. (§4.3) | diverged | transcribed | D9 |
| C126 | A failed coordinate link produces `OUTSIDE_BOUNDS` if the point is disjoint from the graph's convex hull, else `LOCATION_NOT_FOUND`. (§4.3) | na-no-streets | transcribed | |
| C127 | Heuristic: `h(s) = SphericalDistanceLibrary.fastDistance(s.vertex, target) / streetSpeed`, in seconds. It uses **`fastDistance`** (under-estimating), unlike the router pre-check. (§4.4) | diverged | transcribed | D3 |
| C128 | The heuristic is admissible because actual weights are `seconds × reluctance` with `reluctance ≥ 1`. (§4.4) | diverged | transcribed | D3 |
| C129 | **The heuristic gives zero guidance across elevators and coincident-coordinate pathways** — all three elevator edges connect vertices at the same coordinate. In-station search is effectively Dijkstra. (§4.4) | diverged | transcribed | D3 |
| C130 | Only the **first** to-vertex initialises the heuristic; a temporary destination vertex is unwound one `FreeEdge` back to its snapped street vertex. (§4.4) | diverged | transcribed | D3 |
| C131 | Skip strategy: skip all edges once `getElapsedTimeSeconds() > maxDirectDuration(mode)`. (§4.4) | na-no-streets | transcribed | |
| C132 | Dominance is **`MinimumWeight`** — explicitly forced, overriding the builder's `Pareto` default. The search optimises generalized cost only. (§4.4) | parity | transcribed | |
| C133 | None of the dominance "plane" separators (rental, parking, car-pickup, no-thru, no-drop-off) apply to an in-station walk, so each vertex retains exactly one state and no vertex is revisited. (§4.4) | na-not-applicable | transcribed | |
| C134 | A direct street search returns **at most one path**. Exits: queue exhaustion, 5 s timeout, or a final state at a target vertex. (§4.4) | parity | transcribed | |
| C135 | `arriveBy` reverses which edge list is walked; because the reverse pathway is a separate edge object, unidirectional pathways remain correctly one-way under `arriveBy`. (§4.4) | na-not-applicable | transcribed | |
| C136 | Leg distance is the plain sum of `getDistanceMeters()` over all back-edges **except** `BoardingLocationToStopLink`. Pathway and elevator edges are included. (§4.5) | parity | transcribed | |
| C137 | All three elevator edges contribute `0` distance, and `createLowCostPathwayEdge` edges contribute `0` — so an entrance→elevator→platform itinerary reports duration and cost but almost no distance. (§4.5) | parity | transcribed | |
| C138 | `sliceStates` never splits a pure walk. An entrance-to-platform route through any number of pathways and elevators is **exactly one `StreetLeg`**. (§4.5) | parity | transcribed | D7 |
| C139 | Leg duration is `lastState.time − firstState.time`; leg mode is the first non-null `currentMode()` after the first state, else `WALK`. (§4.5) | parity | transcribed | |
| C140 | Walk-step dispatch order: `FreeEdge` (skip) → `StreetTransitEntranceLink` → `backMode == null` (skip) → null geometry (skip) → `ElevatorAlightEdge` → `EscalatorEdge` → stairs `StreetEdge` → `StationEntranceVertex` → **signposted `PathwayEdge`** → generic street logic. (§4.6) | parity | source | |
| C141 | A `PathwayEdge` produces a `FOLLOW_SIGNS` step **only if `signpostedAs()` is present**. (§4.6) | parity | source | |
| C142 | An unsignposted pathway falls through to generic street logic with literal direction text `"pathway"` and `nameIsDerived() == true`. A new generic step uses the geometric relative turn (`DEPART` only when it is the first generic step); consecutive same-name unsignposted pathways merge into one step. (§4.6) | parity | generated | |
| C143 | In `createAndSaveStep` the geometric direction computed by `withDirections(...)` is **overwritten** by the explicit relative direction, and `nameIsDerived(false)` is hardcoded. (§4.6) | parity | source | |
| C144 | A GTFS `STAIRS` pathway never produces a stairs step (arm 7 matches `StreetEdge` only), and a GTFS `ESCALATOR` pathway never produces an escalator step. (§4.6) | parity | source | |
| C145 | The `ELEVATOR` step calls **no `addDistance`** — unlike the stairs and escalator steps — so it reports zero distance. (§4.6) | parity | source | |
| C146 | `ElevatorAlightEdge` precedes the pathway arm, so an elevator always yields `ELEVATOR`, never `FOLLOW_SIGNS`. (§4.6) | parity | source | |
| C147 | A `FOLLOW_SIGNS` pathway step has neither an entrance nor a vertical-transportation use, so it **is eligible for zag removal** and can be silently merged away. (§4.6) | diverged | source | D6 |
| C148 | "GTFS pathways override OSM instructions" is implemented as the `hasPathways()` skip in `StreetLinkerModule`, not as a routing-time comparison. A boarding area alone is therefore enough to suppress OSM linking for its platform. (§5.6, §2.8) | test-knowledge | transcribed | |
| C149 | Walk speed affects tiers 2 and 3 only. A pathway with an explicit `traversal_time` is immune to the walk-speed parameter — a caveat the user documentation does not state. (§5.6, §3.1) | test-knowledge | transcribed | |
| C150 | `application/src/test/resources/gtfs/simple/pathways.txt` is the **only** pathway fixture in the repository. It has no `levels.txt`, no `pathway_mode = 5`, no `location_type = 3` or `4`, and no `signposted_as`. (§5.4) | test-knowledge | transcribed | |
| C151 | Consequently the elevator decomposition path (§2.7) — including the `findStopLevel` quirk and the hardcoded `POSSIBLE` — has **no GTFS-level integration coverage**; the implicit boarding-area edges (§2.4) have none either; and the `FOLLOW_SIGNS` arm is exercised only from unit tests. (§5.4) | test-knowledge | transcribed | |
| C152 | `GraphRoutingTest.pathway(...)` always produces a signposted, zero-steps, zero-slope, **wheelchair-inaccessible** edge — so tests built on it always take the `FOLLOW_SIGNS` arm and always pay the inaccessible-street reluctance under a wheelchair request. (§5.3) | test-knowledge | transcribed | |

## Divergences

Deliberate, documented departures from OTP behavior. Each names the contract items it overrides and the reason.

| ID | Divergence | Contract items | Reason |
| --- | --- | --- | --- |
| D1 | Any station element is addressable by ID | C116–C121 | The reason the project exists (README §1) |
| D2 | No street network; no coordinate origins | C49–C53, C120 | README §3 |
| D3 | Dijkstra, not A* | C127–C130 | Portability; heuristic gives zero guidance in-station (C129) |
| D4 | Levels resolve for all station elements | C45 | README §3. Consequence: entrance→platform elevator costs intentionally differ from OTP, so those cases must be `hand-computed`, never `otp-capture` |
| D5 | Bad data yields diagnostics, not a build abort | C5, C8, C19, C28 | An editor shows invalid in-progress data constantly |
| D6 | No zag removal | C147 | Rare in-station; corpus harness diffs step counts to detect |
| D7 | Flat itinerary, no `legs` wrapper | C138 | A station route is always exactly one leg |
| D8 | IDs are feed-local strings, no feed scoping | C13 | Single feed version per graph by construction |
| D9 | Structured library errors | C115, C125 | The library returns `{:error, :no_path}` and `{:error, :same_origin_and_destination}` instead of OTP's empty itinerary list and transit-flavoured `WALKING_BETTER_THAN_TRANSIT` routing error |

## Versioning Policy

The library targets the OTP commit recorded in `corpus/otp-pin.json`.

- Deliberately reproduced upstream defects (C40, C43, C45, C22) remain reproduced until the pin moves.
- Moving the pin is a deliberate act that re-runs capture, reviews the diff, and adds any new behavioral change as a divergence entry with a minor version bump.
