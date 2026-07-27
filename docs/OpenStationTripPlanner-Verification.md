# Empirical Verification: SEPTA Olney Transportation Center

> **Historical research note:** This document records an earlier OTP
> investigation that used an OSM extract to characterize coordinate fallback.
> It is not part of the current release gate and should not be used as the
> reproduction procedure for this library. Current verification is GTFS-only,
> downloads no OSM data, and is documented in
> [SEPTA Olney Verification](SEPTA-Olney-Verification.md).

Live verification of the OTP behaviors documented in
[GTFS Pathways in OTP](GTFS-Pathways-in-OTP.md)
and [OpenStationTripPlanner-Analysis.md](OpenStationTripPlanner-Analysis.md), run against a locally built
OTP (`dev-2.x`, `otp-shaded-2.9.0-SNAPSHOT`) using SEPTA's published GTFS Pathways data for
Olney Transportation Center.

Note: TransitLand's `/api/v2/routing/otp/plan` was evaluated first and ruled out — their docs state
"No code from the OTP project is used to power the Transitland Routing API." It is an OTP-compatible
facade over their own engine and accepts only coordinates, so it cannot exercise OTP's stop-ID
resolution.

## Test data

SEPTA bus/subway feed (`google_bus.zip` from septa.org), which contains `pathways.txt` (847 rows)
and `levels.txt`. The Olney station complex (`stop_id 32095`):

- 3 levels: Busway (0), Mezzanine (−1), Platform (−2)
- 11 stops (`location_type=0`): bus bays at street level, 4 subway platform stops
- 7 entrances (`location_type=2`): Entrance A accessible (`wheelchair_boarding=1`), D–G stairs-only (`2`)
- ~50 pathway nodes (`location_type=3`): fare gates, exit gates, stair landings, elevator/escalator nodes, paid/unpaid mezzanine areas
- 16 boarding areas (`location_type=4`) parented to the subway platform stops — the pathway graph
  attaches to these, so the platform stops are reachable only through OTP's implicit zero-cost
  boarding-area edges
- 111 pathways touching the complex: 84 walkways, 17 stairs, 2 escalators, 3 elevators, 1 fare gate, 4 exit gates

All pathways imported with zero warnings in both builds.

## Results

Endpoint: `POST /otp/gtfs/v1`, legacy `plan` query, `transportModes: [{mode: WALK}]`.
Stop IDs are feed-scoped (`septa:<stop_id>`).

| # | Query | GTFS-only graph | GTFS + OSM graph |
|---|-------|-----------------|------------------|
| 1 | Bus bay `32627` → platform `32156`, both by stop ID | ✅ 130 s, 172 m, cost 303 — pure pathway route with `FOLLOW_SIGNS` steps | ✅ Identical (130 s, cost 303) |
| 2 | Entrance ID `32095_entrance_a_busway_01` → platform `32156` | ❌ `LOCATION_NOT_FOUND (FROM)` | ❌ `LOCATION_NOT_FOUND (FROM)` |
| 3 | Entrance A coordinates `40.038938,-75.144465` → platform `32156` | ❌ `LOCATION_NOT_FOUND (FROM)` | ✅ 103 s — `ENTER_STATION` at Entrance A, then pathways |
| 4 | Test 1 with `wheelchair: true` | ✅ 324 s, cost 679 — reroutes via both elevators, avoids stairs | — |

Sample step sequence (test 1): `DEPART pathway 58m` → `FOLLOW_SIGNS "B1, B2, B3 Northbound &
Southbound"` ×2 → `CONTINUE pathway 38.6m` → `FOLLOW_SIGNS "B2, B3 Northbound Fern Rock Transit
Center" 51m` → arrive. The `FOLLOW_SIGNS` names are SEPTA's `signposted_as` values verbatim.

Wheelchair step sequence (test 4) includes `ElevatorBoardEdge` → `ELEVATOR` twice — street→mezzanine
and mezzanine→platform — matching the elevator decomposition and cost model (board slack 90 s +
hop per level) documented in the analysis.

## Claims confirmed

1. **Stop-to-stop by ID needs no OSM and no coordinates.** Both endpoints resolve directly to
   `TransitStopVertex`; the route runs entirely over pathway edges (test 1, GTFS-only graph).
2. **Entrances are unaddressable by ID, and it is an index limitation, not a data problem.** The
   entrance exists in the graph — test 3 with OSM walks through it (`ENTER_STATION`) — but its ID
   fails identically with and without OSM (test 2), because `StreetIndex` only indexes
   `location_type=0` stop vertices.
3. **Coordinate origins require an OSM street network.** The same coordinate fails on the GTFS-only
   graph and succeeds on the OSM graph (test 3), because request-time linking only snaps to street
   edges.
4. **Pathway-equipped stops are not street-linked.** The platform-to-platform route is byte-identical
   with and without OSM (test 1): with pathways present, OTP deliberately skips street linking for
   those stops, so the pathway network is the only in-station route in both cases.
5. **The wheelchair cost model behaves as specified.** Stairs are avoided via elevator chains;
   duration and generalized cost reflect the documented elevator board/hop constants (test 4).
6. **Boarding-area bridging works as documented.** SEPTA's pathways never reference the platform
   stops directly — only their `location_type=4` boarding areas — so every successful platform
   route above traversed OTP's implicit zero-cost boarding-area↔platform edges.

## Reproducing

```bash
# base dir: septa-bus.gtfs.zip + build-config.json
# build-config.json: {"transitFeeds": [{"type": "gtfs", "feedId": "septa", "source": "septa-bus.gtfs.zip"}]}
java -Xmx4G -jar otp-shaded.jar --build --serve <base-dir>

curl -s -X POST -H "Content-Type: application/json" http://localhost:8080/otp/gtfs/v1 -d '{
  "query": "query { plan(fromPlace: \"septa:32627\", toPlace: \"septa:32156\", transportModes: [{mode: WALK}]) { routingErrors { code inputField } itineraries { duration walkDistance generalizedCost legs { steps { streetName relativeDirection distance } } } } }"
}'
```

The GTFS-only graph built and served in under a minute on a laptop; adding the 44 MB Philadelphia
OSM extract kept the total under three minutes. Olney is a strong first entry for the shared golden
corpus: it exercises signposts, stairs, escalators, elevators with `levels.txt`, fare/exit gates,
paid-area topology, boarding-area bridging, and accessible-vs-stairs-only entrances in one station.
