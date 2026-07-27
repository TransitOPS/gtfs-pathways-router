# In-Station Trip Planning in OpenTripPlanner — Code Analysis

A complete, code-verified specification of every OpenTripPlanner subsystem that participates in
planning a walking trip **inside** a transit station: from reading `pathways.txt` through graph
construction, edge traversal cost, A\* search, and turn-by-turn instruction generation.

Scope: GTFS Pathways only. Every formula, constant and control-flow rule below is quoted from the
source at the commit under analysis (`dev-2.x`, `e72f02dcf0`). File references are absolute paths
with line numbers verified by reading the file.

**Contents**

1. [GTFS import layer](#1-gtfs-import-layer)
2. [Graph construction](#2-graph-construction)
3. [Traversal and cost model](#3-traversal-and-cost-model)
4. [Query resolution and search](#4-query-resolution-and-search)
5. [Reference tests and fixtures](#5-reference-tests-and-fixtures)
6. [Behavioral contract checklist](#6-behavioral-contract-checklist)

---

## 1. GTFS import layer

### 1.1 Reader setup and entity discovery

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/gtfs/graphbuilder/GtfsModule.java:309-334`

```java
  private GtfsRelationalDao loadBundle(GtfsBundle gtfsBundle) throws IOException {
    var dao = new GtfsRelationalDaoImpl();
    dao.setPackShapePoints(true);
    LOG.info("reading {}", gtfsBundle.feedInfo());

    String gtfsFeedId = gtfsBundle.getFeedId();

    GtfsReader reader = new GtfsReader();
    reader.setInputSource(gtfsBundle.getCsvInputSource());
    reader.setEntityStore(dao);
    reader.setInternStrings(true);
    reader.setDefaultAgencyId(gtfsFeedId);

    dao.open();
    for (Class<?> entityClass : reader.getEntityClasses()) {
      if (skipEntityClass(entityClass)) {
        LOG.info("Skipping entity: {}", entityClass.getName());
        continue;
      }
      LOG.info("Reading entity: {}", entityClass.getName());
      reader.readEntities(entityClass);
    }

    dao.close();
    return dao;
  }
```

Facts that matter downstream:

- The OneBusAway `GtfsReader` iterates **its own** `getEntityClasses()` list — OTP does not enumerate
  which files to read. The only files OTP suppresses are the Fares V2 entity classes, gated by the
  feature flag (`GtfsModule.java:336-343`):

  ```java
  private boolean skipEntityClass(Class<?> entityClass) {
    return OTPFeature.FaresV2.isOff() && FARES_V2_CLASSES.contains(entityClass);
  }
  ```

  `FARES_V2_CLASSES` is defined at `GtfsModule.java:51-60` and contains no pathway-related class, so
  `pathways.txt`, `stops.txt` and `levels.txt` are always read.
- `reader.setDefaultAgencyId(gtfsFeedId)` (line 320) makes every `AgencyAndId.getAgencyId()` default
  to the feed id. This is what makes `StopMappingWrapper.getParentStationId()` (§1.5) produce a
  correctly feed-scoped parent reference.
- `reader.setInternStrings(true)` (line 319) is a memory optimisation only.
- Per-bundle feed ids are asserted unique and a collision is fatal
  (`GtfsModule.java:232-246`).

Order of operations in `buildGraph()` (`GtfsModule.java:127-220`): load DAO → map into
`TransitDataImportBuilder` → limit service days → flex trips → stop-time validation → transfers →
trip patterns → `builder.build()` → `addTimetableRepositoryToGraph(...)`. The graph-side work
happens last (`GtfsModule.java:294-307`):

```java
  private void addTimetableRepositoryToGraph(
    Graph graph,
    TimetableRepository timetableRepository,
    StreetDetailsRepository streetDetailsRepository,
    TransitDataImport dataImport
  ) {
    AddTransitEntitiesToTimetable.addToTimetable(dataImport, timetableRepository);
    AddTransitEntitiesToGraph.addToGraph(
      dataImport,
      subwayAccessTime_s,
      graph,
      streetDetailsRepository
    );
  }
```

### 1.2 Which `stops.txt` rows become which OTP type

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/gtfs/mapping/GTFSToTransitDataImportMapper.java:223-248`

```java
  private void mapGtfsStopsToOtpTypes(Collection<Stop> stops) {
    // Map station first, so we can link to them
    for (Stop it : stops) {
      if (it.getLocationType() == LOCATION_TYPE_STATION) {
        builder.siteRepository().withStation(stationMapper.map(it));
      }
    }

    // Map Stop, Entrance and PathwayNode, link to station
    for (Stop it : stops) {
      if (it.getLocationType() == LOCATION_TYPE_STOP) {
        builder.siteRepository().withRegularStop(stopMapper.map(it));
      } else if (it.getLocationType() == LOCATION_TYPE_ENTRANCE_EXIT) {
        builder.siteRepository().withEntrance(entranceMapper.map(it));
      } else if (it.getLocationType() == LOCATION_TYPE_NODE) {
        builder.getPathwayNodes().add(pathwayNodeMapper.map(it));
      }
    }

    // Map BoardingArea, link to stop
    for (Stop it : stops) {
      if (it.getLocationType() == LOCATION_TYPE_BOARDING_AREA) {
        builder.getBoardingAreas().add(boardingAreaMapper.map(it));
      }
    }
  }
```

Three passes, in this order, so that a child can always resolve its parent:

| `location_type` | OBA constant | OTP domain type | Storage |
|---|---|---|---|
| 1 | `LOCATION_TYPE_STATION` | `Station` | `siteRepository` |
| 0 (or absent) | `LOCATION_TYPE_STOP` | `RegularStop` | `siteRepository` |
| 2 | `LOCATION_TYPE_ENTRANCE_EXIT` | `Entrance` | `siteRepository` |
| 3 | `LOCATION_TYPE_NODE` | `PathwayNode` | `builder.getPathwayNodes()` |
| 4 | `LOCATION_TYPE_BOARDING_AREA` | `BoardingArea` | `builder.getBoardingAreas()` |

Pathways are mapped **after** all stop types (`GTFSToTransitDataImportMapper.java:195` then `:203`):

```java
    mapGtfsStopsToOtpTypes(data.getAllStops());
    ...
    builder.getPathways().addAll(pathwayMapper.map(data.getAllPathways()));
```

### 1.3 `PathwayMapper` — fields read and the `isXSet()` guards

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/gtfs/mapping/PathwayMapper.java:49-72`

```java
  private Pathway doMap(org.onebusaway.gtfs.model.Pathway rhs) {
    PathwayBuilder pathway = Pathway.of(idFactory.createId(rhs.getId(), "pathway"))
      .withPathwayMode(PathwayModeMapper.map(rhs.getPathwayMode()))
      .withFromStop(mapStationElement(rhs.getFromStop()))
      .withToStop(mapStationElement(rhs.getToStop()))
      .withSignpostedAs(rhs.getSignpostedAs())
      .withReverseSignpostedAs(rhs.getReversedSignpostedAs())
      .withIsBidirectional(rhs.getIsBidirectional() == 1);

    if (rhs.isTraversalTimeSet()) {
      pathway.withTraversalTime(rhs.getTraversalTime());
    }
    if (rhs.isLengthSet()) {
      pathway.withLength(rhs.getLength());
    }
    if (rhs.isStairCountSet()) {
      pathway.withStairCount(rhs.getStairCount());
    }
    if (rhs.isMaxSlopeSet()) {
      pathway.withSlope(rhs.getMaxSlope());
    }

    return pathway.build();
  }
```

Fields read from `pathways.txt`:

| GTFS column | Read via | Guarded | Target |
|---|---|---|---|
| `pathway_id` | `getId()` | no (required — `IdFactory.createId` throws if blank) | `Pathway.id` |
| `pathway_mode` | `getPathwayMode()` | no | `pathwayMode` |
| `from_stop_id` | `getFromStop()` | no (required) | `fromStop` |
| `to_stop_id` | `getToStop()` | no (required) | `toStop` |
| `signposted_as` | `getSignpostedAs()` | no (nullable String) | `signpostedAs` |
| `reversed_signposted_as` | `getReversedSignpostedAs()` | no (nullable String) | `reverseSignpostedAs` |
| `is_bidirectional` | `getIsBidirectional() == 1` | no | `isBidirectional` |
| `traversal_time` | `getTraversalTime()` | `isTraversalTimeSet()` | `traversalTime` |
| `length` | `getLength()` | `isLengthSet()` | `length` |
| `stair_count` | `getStairCount()` | `isStairCountSet()` | `stairCount` |
| `max_slope` | `getMaxSlope()` | `isMaxSlopeSet()` | `slope` |

**The guard semantics are load-bearing.** When a guard is false the setter is never called, so the
`PathwayBuilder` field keeps its Java primitive default. The builder declares them as raw primitives
with no explicit initialiser
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/transit/model/site/PathwayBuilder.java:19-25`):

```java
  private int traversalTime;

  private double length;

  private int stairCount;

  private double slope;
```

So an unset `traversal_time` becomes `0`, an unset `length` becomes `0.0`, an unset `stair_count`
becomes `0`, an unset `max_slope` becomes `0.0`. There is no sentinel, no `Optional`, no
"missing" marker carried into the domain model — **absent and zero are indistinguishable after
mapping**. Every later rule (`§3.1`) is written against `0` meaning "not provided".

This is pinned by test — `PathwayMapperTest.testMapWithNulls`
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/test/java/org/opentripplanner/gtfs/mapping/PathwayMapperTest.java:75-89`):

```java
  @Test
  public void testMapWithNulls() throws Exception {
    Pathway input = new Pathway();
    input.setId(AGENCY_AND_ID);
    input.setFromStop(FROM_STOP);
    input.setToStop(TO_STOP);

    org.opentripplanner.transit.model.site.Pathway result = subject.map(input);

    assertNotNull(result.getId());
    assertNotNull(result.getFromStop());
    assertNotNull(result.getToStop());
    assertEquals(PathwayMode.UNKNOWN, result.getPathwayMode());
    assertEquals(0, result.getTraversalTime());
  }
```

**Identity caching.** `map` memoises per OBA instance (`PathwayMapper.java:44-47`):

```java
  /** Map from GTFS to OTP model, {@code null} safe. */
  Pathway map(org.onebusaway.gtfs.model.Pathway orginal) {
    return orginal == null ? null : mappedPathways.computeIfAbsent(orginal, this::doMap);
  }
```

The same caching pattern applies to `StopMapper`, `EntranceMapper`, `PathwayNodeMapper` and
`BoardingAreaMapper`, so the station element referenced by two pathways is the **same object
instance** — which is what makes the `Map<StationElement<?,?>, StationElementVertex>` lookup in
§2 work.

### 1.4 `mapStationElement` dispatch, and the build-crash on `location_type=1`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/gtfs/mapping/PathwayMapper.java:74-89`

```java
  private StationElement<?, ?> mapStationElement(Stop stop) {
    if (stop != null) {
      switch (stop.getLocationType()) {
        case org.onebusaway.gtfs.model.Stop.LOCATION_TYPE_STOP:
          return stopMapper.map(stop);
        case org.onebusaway.gtfs.model.Stop.LOCATION_TYPE_ENTRANCE_EXIT:
          return entranceMapper.map(stop);
        case org.onebusaway.gtfs.model.Stop.LOCATION_TYPE_NODE:
          return nodeMapper.map(stop);
        case org.onebusaway.gtfs.model.Stop.LOCATION_TYPE_BOARDING_AREA:
          return boardingAreaMapper.map(stop);
      }
    }
    // Stop was missing (null) or locationType was not valid (e.g. it was a station or missing)
    return null;
  }
```

Dispatch table: `0 → StopMapper`, `2 → EntranceMapper`, `3 → PathwayNodeMapper`,
`4 → BoardingAreaMapper`. There is **no default branch**, so `location_type = 1` (a station) — and
any value ≥ 5 — falls out of the switch and returns `null`.

That `null` is not tolerated. `Pathway`'s constructor requires both endpoints
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/transit/model/site/Pathway.java:30-45`):

```java
  Pathway(PathwayBuilder builder) {
    super(builder.getId());
    // Required fields
    this.pathwayMode = Objects.requireNonNull(builder.pathwayMode());
    this.fromStop = Objects.requireNonNull(builder.fromStop());
    this.toStop = Objects.requireNonNull(builder.toStop());

    // Optional fields
    this.signpostedAs = builder.signpostedAs();
    this.reverseSignpostedAs = builder.reverseSignpostedAs();
    this.traversalTime = builder.traversalTime();
    this.length = builder.length();
    this.stairCount = builder.stairCount();
    this.slope = builder.slope();
    this.isBidirectional = builder.isBidirectional();
  }
```

**A pathway whose `from_stop_id` or `to_stop_id` points at a station aborts the entire graph build
with a `NullPointerException`.** There is no issue-store entry, no warning, no skip. This is the
single harshest failure mode in the pathway import path.

Note the asymmetry: the *endpoint dispatch* is silent-null-then-crash, whereas each individual
mapper re-asserts its own location type and throws a descriptive
`IllegalArgumentException` if called with the wrong type — e.g.
`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/gtfs/mapping/StopMapper.java:130-140`:

```java
  private void assertLocationTypeIsStop(Stop gtfsStop) {
    if (gtfsStop.getLocationType() != Stop.LOCATION_TYPE_STOP) {
      throw new IllegalArgumentException(
        "Expected location_type %s, but got %s for stops.txt entry %s".formatted(
          Stop.LOCATION_TYPE_STOP,
          gtfsStop.getLocationType(),
          gtfsStop
        )
      );
    }
  }
```

with equivalents at `EntranceMapper.java:43-50`, `PathwayNodeMapper.java:44-51` and
`BoardingAreaMapper.java:49-53`. These are unreachable from `mapStationElement` because the switch
already filtered on the same constant; they guard against other call sites.

### 1.5 `PathwayModeMapper`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/gtfs/mapping/PathwayModeMapper.java:1-19` — the entire file:

```java
package org.opentripplanner.gtfs.mapping;

import org.opentripplanner.transit.model.site.PathwayMode;

class PathwayModeMapper {

  public static PathwayMode map(int pathwayMode) {
    return switch (pathwayMode) {
      case 1 -> PathwayMode.WALKWAY;
      case 2 -> PathwayMode.STAIRS;
      case 3 -> PathwayMode.MOVING_SIDEWALK;
      case 4 -> PathwayMode.ESCALATOR;
      case 5 -> PathwayMode.ELEVATOR;
      case 6 -> PathwayMode.FARE_GATE;
      case 7 -> PathwayMode.EXIT_GATE;
      default -> PathwayMode.UNKNOWN;
    };
  }
}
```

The `default` arm swallows everything else, including `0` — i.e. an **absent `pathway_mode`
silently becomes `UNKNOWN`**, never an error. `PathwayMode` is a plain enum
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/transit/model/site/PathwayMode.java:3-12`):

```java
public enum PathwayMode {
  WALKWAY,
  STAIRS,
  MOVING_SIDEWALK,
  ESCALATOR,
  ELEVATOR,
  FARE_GATE,
  EXIT_GATE,
  UNKNOWN,
}
```

`UNKNOWN` is not distinguishable from `WALKWAY` in any traversal rule — see §2.5 and §3.

### 1.6 Ignored pathway fields

Two GTFS `pathways.txt` columns are read by the OBA reader and then never consulted anywhere in OTP:

- `min_width`
- `wheelchair_traversal_time`

Verified by exhaustive grep over `application/src/main/java` and `street/src/main/java`: the only
`pathways.txt`-adjacent accessor names present are `getMaxSlope`/`isMaxSlopeSet`
(`PathwayMapper.java:67-68`). No occurrence of `MinWidth` or `WheelchairTraversalTime` exists in the
OTP source tree.

Consequence: a feed may declare a separate, longer wheelchair traversal time for a pathway, and OTP
will route wheelchair users using the **regular** `traversal_time` with a reluctance multiplier
instead (§3.2). Wheelchair cost is entirely synthesised from `pathway_mode`, `max_slope` and
`stair_count`; it never uses the feed's own wheelchair timing.

### 1.7 `StopMappingWrapper` — the shared station-element field set

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/gtfs/mapping/StopMappingWrapper.java:13-59` — the entire class body:

```java
class StopMappingWrapper {

  private final IdFactory idFactory;
  private final Stop stop;

  public StopMappingWrapper(IdFactory idFactory, Stop stop) {
    this.idFactory = idFactory;
    this.stop = stop;
  }

  public FeedScopedId getId() {
    return idFactory.createNullableId(stop.getId());
  }

  public String getName() {
    return stop.getName();
  }

  public String getCode() {
    return stop.getCode();
  }

  public String getDescription() {
    return stop.getDesc();
  }

  public WgsCoordinate getCoordinate() {
    return WgsCoordinateMapper.mapToDomain(stop);
  }

  public Accessibility getWheelchairAccessibility() {
    return WheelchairAccessibilityMapper.map(stop.getWheelchairBoarding());
  }

  public StopLevel getLevel() {
    if (stop.getLevel() == null) {
      return null;
    }
    return new StopLevel(stop.getLevel().getName(), stop.getLevel().getIndex());
  }

  public FeedScopedId getParentStationId() {
    return stop.getParentStation() == null
      ? null
      : new FeedScopedId(stop.getId().getAgencyId(), stop.getParentStation());
  }
}
```

Eight fields, shared by all four station-element types: `stop_id`, `stop_name`, `stop_code`,
`stop_desc`, `stop_lat`/`stop_lon` (via `WgsCoordinateMapper`), `wheelchair_boarding`, `level_id`
(resolved to a `StopLevel`), `parent_station`.

**Parent scoping quirk (line 57).** `getParentStationId()` builds the `FeedScopedId` from
`stop.getId().getAgencyId()` — the *child's* agency id — rather than going through `IdFactory`.
Because `GtfsReader.setDefaultAgencyId(feedId)` (§1.1) makes every stop's agency id equal to the feed
id, the two are normally identical. They diverge only if a feed carries explicit agency prefixes on
`stop_id` values, in which case the parent reference is scoped by whatever prefix the *child* row
carried.

Which mappers consume which fields:

| Mapper | Fields set on the builder |
|---|---|
| `StopMapper.java:53-105` | id, code, coordinate, wheelchairAccessibility, level, `platform_code`, vehicleType, name, description, url, `zone_id`, `stop_timezone`, parentStation |
| `EntranceMapper.java:52-82` | id, code, coordinate, wheelchairAccessibility, level, name, description, parentStation |
| `PathwayNodeMapper.java:53-81` | id, code, coordinate, wheelchairAccessibility, level, name (default `"Pathway node"`), description, parentStation |
| `BoardingAreaMapper.java:55-86` | id, code, coordinate, wheelchairAccessibility, level, **parentStop** (not station), name (default `"Boarding area"`), description |

Two default names exist, applied only when `stop_name` is absent:

```java
  static final String DEFAULT_NAME = "Pathway node";      // PathwayNodeMapper.java:16
```

```java
  static final String DEFAULT_NAME = "Boarding area";     // BoardingAreaMapper.java:20
```

applied via `Optional.ofNullable(base.getName()).orElse(DEFAULT_NAME)`
(`PathwayNodeMapper.java:65`, `BoardingAreaMapper.java:73`). Entrances and stops get **no** default
name — a nameless entrance keeps a null name.

`BoardingArea` is the one type whose parent is a stop, not a station
(`BoardingAreaMapper.java:63-66`):

```java
    if (gtfsStop.getParentStation() != null) {
      // The BoardingArea is linked to the parent stop, not station
      builder.withParentStop(stationLookUp.apply(base.getParentStationId()));
    }
```

Note the lookup function injected for boarding areas is a `Function<FeedScopedId, RegularStop>`
(`BoardingAreaMapper.java:27`), wired at
`GTFSToTransitDataImportMapper.java:123` to `stopLookup` (`:105`: `id -> builder.getStops().get(id)`),
whereas entrances and pathway nodes get `stationLookup` (`:104`:
`id -> builder.getStations().get(id)`).

### 1.8 Coordinate defaulting through the parent station

`StationElement.getCoordinate()` falls back to the parent station's coordinate and throws if neither
exists
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/transit/model/site/StationElement.java:85-97`):

```java
  /**
   * Center point/location for the station element. Returns the coordinate of the parent station, if
   * the coordinate is not defined for this station element.
   */
  public WgsCoordinate getCoordinate() {
    if (coordinate != null) {
      return coordinate;
    }
    if (parentStation != null) {
      return parentStation.getCoordinate();
    }
    throw new IllegalStateException("Coordinate not set for: " + toString());
  }
```

This matters for §2.6: when a pathway has no `length`, the fallback distance is computed from these
coordinates — and if several elements inherit the same parent-station coordinate, that distance is
`0`.

### 1.9 `levels.txt` → `StopLevel`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/transit/model/site/StopLevel.java:1-8` — the entire file:

```java
package org.opentripplanner.transit.model.site;

import java.io.Serializable;

/**
 * Immutable value object for stop level. This is currently only supported by the GTFS import.
 */
public record StopLevel(String name, double index) implements Serializable {}
```

Note **`index` is a `double`**, not an `int` — GTFS `level_index` is a float, and mezzanine levels
like `0.5` are representable. Every level arithmetic in §2.7 is double arithmetic.

`levels.txt` is never read directly by OTP. The only construction site is
`StopMappingWrapper.getLevel()` (`StopMappingWrapper.java:47-52`, quoted in §1.7), reached through
`stops.txt`'s `level_id` column, which the OBA reader has already resolved to a `Level` object.
A level that no `stops.txt` row references is therefore invisible to OTP.

Accessors on the domain model
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/transit/model/site/StationElement.java:106-122`):

```java
  /** Level name for elevator descriptions */
  @Nullable
  public StopLevel level() {
    return level;
  }

  /** Level name for elevator descriptions */
  @Nullable
  public String getLevelName() {
    return level == null ? null : level.name();
  }

  /** Level index for hop counts in elevators. Is {@code null} if not set. */
  @Nullable
  public Double getLevelIndex() {
    return level == null ? null : level.index();
  }
```

### 1.10 `WheelchairAccessibilityMapper`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/gtfs/mapping/WheelchairAccessibilityMapper.java:1-17` — the entire file:

```java
package org.opentripplanner.gtfs.mapping;

import org.opentripplanner.core.model.accessibility.Accessibility;

class WheelchairAccessibilityMapper {

  static Accessibility map(int gtfsCode) {
    return switch (gtfsCode) {
      case 0 -> Accessibility.NO_INFORMATION;
      case 1 -> Accessibility.POSSIBLE;
      case 2 -> Accessibility.NOT_POSSIBLE;
      default -> throw new IllegalArgumentException(
        "Unknown GTFS WheelChairBoardingType: " + gtfsCode
      );
    };
  }
}
```

Three valid codes; anything else is fatal. Unlike `PathwayModeMapper`, there is no permissive
default. An absent `wheelchair_boarding` arrives as `0` from the reader and maps to
`NO_INFORMATION`.

`StationElement` additionally coerces a null accessibility to `NO_INFORMATION`
(`StationElement.java:38-42`):

```java
    this.name = builder.name();
    this.wheelchairAccessibility = Objects.requireNonNullElse(
      builder.wheelchairAccessibility(),
      Accessibility.NO_INFORMATION
    );
```

### 1.11 The only accessibility signal a pathway carries

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/transit/model/site/Pathway.java:91-93`

```java
  public boolean isPathwayModeWheelchairAccessible() {
    return getPathwayMode() != PathwayMode.STAIRS && getPathwayMode() != PathwayMode.ESCALATOR;
  }
```

This single boolean is the **entire** wheelchair-accessibility model for a pathway edge. Derived
truth table:

| `pathway_mode` | `PathwayMode` | `isPathwayModeWheelchairAccessible()` |
|---|---|---|
| 1 | `WALKWAY` | `true` |
| 2 | `STAIRS` | **`false`** |
| 3 | `MOVING_SIDEWALK` | `true` |
| 4 | `ESCALATOR` | **`false`** |
| 5 | `ELEVATOR` | `true` (but decomposed — see §2.7) |
| 6 | `FARE_GATE` | `true` |
| 7 | `EXIT_GATE` | `true` |
| 0 / other | `UNKNOWN` | `true` |

Note what is **not** consulted: the endpoints' own `wheelchair_boarding` values, `max_slope`,
`stair_count`, `min_width`, `wheelchair_traversal_time`. A `WALKWAY` with `stair_count = 40` is
still reported "wheelchair accessible" by this method — although `stair_count > 0` independently
triggers the stairs reluctance in the cost model (§3.2), so the two signals partly overlap.

Also note the mode-based verdict overrides reality in the other direction: `UNKNOWN` (an absent
`pathway_mode`) is treated as accessible, so a feed that omits `pathway_mode` gets no wheelchair
penalty at all.

The one place a station element's *own* `wheelchair_boarding` is used for a pathway edge is the
implicit boarding-area link (§2.4).

### 1.12 Absence of a validation or repair layer

There is no pathway validator, no `DataImportIssue` type for pathways, and no repair pass. The
complete inventory of failure handling in the pathway import path:

| Situation | Behaviour | Site |
|---|---|---|
| Blank/absent `pathway_id` | `IllegalArgumentException`, build aborts | `IdFactory.createId` |
| `from_stop_id`/`to_stop_id` → station or unknown `location_type` | `NullPointerException`, build aborts | `Pathway.java:34-35` |
| `wheelchair_boarding` not in {0,1,2} | `IllegalArgumentException`, build aborts | `WheelchairAccessibilityMapper.java:12-14` |
| Unknown `pathway_mode` | silently `UNKNOWN` | `PathwayModeMapper.java:16` |
| Absent `traversal_time`/`length`/`stair_count`/`max_slope` | silently `0` | `PathwayMapper.java:58-69` |
| Endpoint present in `pathways.txt` but no vertex in the graph | **`LOG.warn`, edge dropped** | `AddTransitEntitiesToGraph.java:214-221` |
| Pathway that leads nowhere / disconnected sub-network | not detected | — |
| Contradictory data (e.g. `WALKWAY` with 40 stairs) | not detected | — |

The last dangling-reference case is the only *soft* failure, and it happens at edge-creation time in
the graph builder rather than during mapping
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/graph_builder/module/AddTransitEntitiesToGraph.java:214-221`):

```java
      } else {
        if (fromVertex == null) {
          LOG.warn("The 'fromVertex' is missing for pathway from stop {}", pathway.getFromStop());
        }
        if (toVertex == null) {
          LOG.warn("The 'toVertex' is missing for pathway to stop {}", pathway.getToStop());
        }
      }
```

Note this is a raw SLF4J warning, **not** an entry in the `DataImportIssueStore` — it does not appear
in the graph-build issue report. In practice this branch is hard to reach through GTFS import, since
every mapped `Pathway` endpoint is a `StationElement` that was itself registered in
`stationElementNodes`; it primarily guards against programmatic graph assembly.

---

## 2. Graph construction

Everything in this section happens in one class:
`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/graph_builder/module/AddTransitEntitiesToGraph.java`.

### 2.1 Entry point and ordering

`AddTransitEntitiesToGraph.java:65-102`

```java
  /**
   * @param subwayAccessTime a positive integer for the extra time to access a subway platform, if
   *                         negative the default value of zero is used.
   */
  private AddTransitEntitiesToGraph(
    TransitDataImport dataImport,
    int subwayAccessTime,
    Graph graph,
    StreetDetailsRepository streetDetailsRepository
  ) {
    this.dataImport = dataImport;
    this.subwayAccessTime = Math.max(subwayAccessTime, 0);
    this.vertexFactory = new VertexFactory(graph);
    this.streetDetailsRepository = streetDetailsRepository;
  }

  public static void addToGraph(
    TransitDataImport dataImport,
    int subwayAccessTime,
    Graph graph,
    StreetDetailsRepository streetDetailsRepository
  ) {
    var adder = new AddTransitEntitiesToGraph(
      dataImport,
      subwayAccessTime,
      graph,
      streetDetailsRepository
    );
    adder.applyToGraph();
  }

  private void applyToGraph() {
    addStopsToGraphAndGenerateStopVertexes();
    addEntrancesToGraph();
    addStationCentroidsToGraph();
    addPathwayNodesToGraph();
    addBoardingAreasToGraph();

    // Although pathways are loaded from GTFS they are street data, so we will put them in the
    // street graph.
    createPathwayEdgesAndAddThemToGraph();
  }
```

The order is mandatory: all five vertex-creating steps run before any edge creation, because
`createPathwayEdgesAndAddThemToGraph()` resolves both endpoints out of a map that the earlier steps
populate. Note `addBoardingAreasToGraph()` also creates edges (§2.4) and must therefore run after
`addStopsToGraphAndGenerateStopVertexes()`.

The vertex registry (`AddTransitEntitiesToGraph.java:54-56`):

```java
  // Map of all station elements and their vertices in the graph
  private final Map<StationElement<?, ?>, StationElementVertex> stationElementNodes =
    new HashMap<>();
```

Keyed by **domain object identity/equality**, not by id. This is why the mapper-level memoisation in
§1.3 matters.

`subwayAccessTime` is clamped non-negative at line 72: `Math.max(subwayAccessTime, 0)`.

### 2.2 Vertex types

All station-element vertices derive from `StationElementVertex`, which owns the `FeedScopedId` and
supplies the vertex label
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/vertex/StationElementVertex.java:7-31`):

```java
public abstract class StationElementVertex extends Vertex {

  private final FeedScopedId id;
  private final I18NString name;

  protected StationElementVertex(FeedScopedId id, double x, double y, I18NString name) {
    super(x, y);
    this.id = Objects.requireNonNull(id);
    this.name = name;
  }

  @Override
  public final VertexLabel getLabel() {
    return VertexLabel.feedScopedId(id);
  }

  @Override
  public I18NString getName() {
    return name;
  }

  public FeedScopedId getId() {
    return id;
  }
}
```

| `location_type` | Vertex class | Superclass | Extra state |
|---|---|---|---|
| 0 | `TransitStopVertex` | `StationElementVertex` | `wheelchairAccessibility`, `isFerry`, mutable `streetToStopTime` |
| 2 | `TransitEntranceVertex` | `StationElementVertex` | `wheelchairAccessibility` |
| 3 | `TransitPathwayNodeVertex` | `StationElementVertex` | none |
| 4 | `TransitBoardingAreaVertex` | `StationElementVertex` | none |
| 1 (opt-in) | `StationCentroidVertex` | **`Vertex`** | `id`, `name` |

`TransitPathwayNodeVertex` and `TransitBoardingAreaVertex` are bare
(`TransitPathwayNodeVertex.java:7-12`, `TransitBoardingAreaVertex.java:7-12`) — in particular
**neither carries wheelchair accessibility**, even though `stops.txt` supplied it and the domain
`PathwayNode`/`BoardingArea` objects retain it. `TransitEntranceVertex` does
(`TransitEntranceVertex.java:8-25`):

```java
public class TransitEntranceVertex extends StationElementVertex {

  private final Accessibility wheelchairAccessibility;

  public TransitEntranceVertex(
    FeedScopedId id,
    WgsCoordinate coordinate,
    I18NString name,
    Accessibility accessibility
  ) {
    super(id, coordinate.longitude(), coordinate.latitude(), name);
    this.wheelchairAccessibility = accessibility;
  }

  public Accessibility getWheelchairAccessibility() {
    return wheelchairAccessibility;
  }
}
```

`StationCentroidVertex` is deliberately **not** a `StationElementVertex`
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/vertex/StationCentroidVertex.java:10-33`):

```java
/**
 * A vertex representing a station centroid. This can be used as a source/destination for routing.
 */
public class StationCentroidVertex extends Vertex {

  private final FeedScopedId id;
  private final I18NString name;

  public StationCentroidVertex(FeedScopedId id, I18NString name, WgsCoordinate coordinate) {
    super(coordinate.longitude(), coordinate.latitude());
    this.id = id;
    this.name = name;
  }
  ...
}
```

so it can never be a pathway endpoint (the `stationElementNodes` map is typed
`Map<StationElement<?,?>, StationElementVertex>`), and it is skipped by `mapStationElement` anyway
(§1.4).

All five are constructed through the single `VertexFactory`, which is also what registers them in
the graph
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/streetadapter/VertexFactory.java:41-63, 155-198`):

```java
/**
 * This class is the central point where all vertices that are supposed to be permanently part
 * of the graph are built. It is the responsibility of this class to make sure that the vertices
 * are added to the graph.
 * <p>
 * Vertices that are not supposed to be part of the graph, like temporary splitter vertices, don't
 * need to be added to the graph and hence are not listed here.
 */
public class VertexFactory {

  private final Graph graph;

  public VertexFactory(Graph graph) {
    this.graph = graph;
  }

  public TransitBoardingAreaVertex transitBoardingArea(BoardingArea ba) {
    return addToGraph(new TransitBoardingAreaVertex(ba.getId(), ba.getCoordinate(), ba.getName()));
  }

  public ElevatorHopVertex elevator(Vertex sourceVertex, String label) {
    return addToGraph(new ElevatorHopVertex(sourceVertex, label));
  }
```

```java
  public TransitStopVertex transitStop(TransitStopVertexBuilder builder) {
    var v = builder.build();
    return addToGraph(v);
  }

  public StationCentroidVertex stationCentroid(Station station) {
    return addToGraph(
      new StationCentroidVertex(station.getId(), station.getName(), station.getCoordinate())
    );
  }
```

```java
  public TransitPathwayNodeVertex transitPathwayNode(PathwayNode node) {
    return addToGraph(
      new TransitPathwayNodeVertex(node.getId(), node.getCoordinate(), node.getName())
    );
  }

  public TransitEntranceVertex transitEntrance(Entrance entrance) {
    return addToGraph(
      new TransitEntranceVertex(
        entrance.getId(),
        entrance.getCoordinate(),
        entrance.getName(),
        entrance.getWheelchairAccessibility()
      )
    );
  }

  private <T extends Vertex> T addToGraph(T vertex) {
    graph.addVertex(vertex);
    return vertex;
  }
```

### 2.3 Stop vertices and `subwayAccessTime`

`AddTransitEntitiesToGraph.java:104-155`

```java
  private void addStopsToGraphAndGenerateStopVertexes() {
    // Compute the set of modes for each stop based on all the TripPatterns it is part of
    SetMultimap<StopLocation, TransitMode> stopModeMap = HashMultimap.create();

    for (TripPattern pattern : dataImport.getTripPatterns()) {
      TransitMode mode = pattern.getMode();
      for (var stop : pattern.getStops()) {
        stopModeMap.put(stop, mode);
      }
    }

    // Add a vertex representing the stop.
    // It is now possible for these vertices to not be connected to any edges.
    for (RegularStop stop : dataImport.siteRepository().listRegularStops()) {
      Set<TransitMode> modes = stopModeMap.get(stop);
      var b = TransitStopVertex.of()
        .withId(stop.getId())
        .withPoint(stop.getGeometry())
        .withWheelchairAccessiblity(stop.getWheelchairAccessibility())
        .withIsFerry(modes.contains(TransitMode.FERRY));
      TransitStopVertex stopVertex = vertexFactory.transitStop(b);

      if (modes.contains(TransitMode.SUBWAY)) {
        stopVertex.setStreetToStopTime(subwayAccessTime);
      }

      // Add stops to internal index for Pathways to be created from this map
      stationElementNodes.put(stop, stopVertex);
    }
  }

  private void addEntrancesToGraph() {
    for (Entrance entrance : dataImport.siteRepository().listEntrances()) {
      TransitEntranceVertex entranceVertex = vertexFactory.transitEntrance(entrance);
      stationElementNodes.put(entrance, entranceVertex);
    }
  }

  private void addStationCentroidsToGraph() {
    for (Station station : dataImport.siteRepository().listStations()) {
      if (station.shouldRouteToCentroid()) {
        vertexFactory.stationCentroid(station);
      }
    }
  }

  private void addPathwayNodesToGraph() {
    for (PathwayNode node : dataImport.getAllPathwayNodes()) {
      TransitPathwayNodeVertex nodeVertex = vertexFactory.transitPathwayNode(node);
      stationElementNodes.put(node, nodeVertex);
    }
  }
```

`subwayAccessTime` is applied **only** to stops that appear in at least one `SUBWAY` trip pattern
(lines 126-128). It is stored as mutable state on the vertex
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/vertex/TransitStopVertex.java:24-28, 63-70`):

```java
  /**
   * For stops that are deep underground, there is a time cost to entering and exiting the stop; all
   * stops are assumed to be at street level unless we have configuration to the contrary
   */
  private int streetToStopTime = 0;
```

```java
  public int getStreetToStopTime() {
    return streetToStopTime;
  }

  public void setStreetToStopTime(int streetToStopTime) {
    this.streetToStopTime = streetToStopTime;
    LOG.debug("Stop {} access time from street level set to {}", this, streetToStopTime);
  }
```

**Crucially, `streetToStopTime` is not charged on a `PathwayEdge`.** It is only read by
`StreetTransitStopLink`, and that reader zeroes it when the stop has pathways
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/StreetTransitStopLink.java:34-38`):

```java
  protected int getStreetToStopTime() {
    return getTransitEntityVertex().hasPathways()
      ? 0
      : getTransitEntityVertex().getStreetToStopTime();
  }
```

so a station modelled with pathways never pays the synthetic subway access penalty — the pathway
graph is expected to account for the real descent. (Default `subwayAccessTime_s` in the test factory
is `120`; see `GtfsModule.java:107-125`.)

`hasPathways()` scans both edge lists (`TransitStopVertex.java:49-61`):

```java
  public boolean hasPathways() {
    for (Edge e : this.getOutgoing()) {
      if (e instanceof PathwayEdge) {
        return true;
      }
    }
    for (Edge e : this.getIncoming()) {
      if (e instanceof PathwayEdge) {
        return true;
      }
    }
    return false;
  }
```

Note it matches `PathwayEdge` **only** — a stop reached solely through an elevator decomposition
(`ElevatorBoardEdge`/`ElevatorHopEdge`/`ElevatorAlightEdge`, §2.7) returns `false` from
`hasPathways()`, and therefore both keeps its subway access time and remains eligible for street
linking (§2.8).

Station centroids are opt-in per station via `shouldRouteToCentroid()` (line 144) and are **not**
registered in `stationElementNodes`.

### 2.4 Implicit zero-cost boarding-area ↔ platform edges

`AddTransitEntitiesToGraph.java:157-172`

```java
  private void addBoardingAreasToGraph() {
    for (BoardingArea boardingArea : dataImport.getAllBoardingAreas()) {
      TransitBoardingAreaVertex boardingAreaVertex = vertexFactory.transitBoardingArea(
        boardingArea
      );
      stationElementNodes.put(boardingArea, boardingAreaVertex);
      if (boardingArea.getParentStop() != null) {
        var platformVertex = stationElementNodes.get(boardingArea.getParentStop());
        boolean wheelchair = boardingArea.getWheelchairAccessibility() == Accessibility.POSSIBLE;

        PathwayEdge.createLowCostPathwayEdge(boardingAreaVertex, platformVertex, wheelchair);

        PathwayEdge.createLowCostPathwayEdge(platformVertex, boardingAreaVertex, wheelchair);
      }
    }
  }
```

**No `pathways.txt` row is required.** Declaring a `location_type=4` stop with a `parent_station`
pointing at a platform is sufficient: OTP synthesises a bidirectional pair of near-free
`PathwayEdge`s. Details:

- Both directions are created unconditionally (lines 167 and 169) — there is no `is_bidirectional`
  concept here.
- Accessibility is `POSSIBLE`-only-strict: `NO_INFORMATION` and `NOT_POSSIBLE` both yield
  `wheelchair = false` (line 165), which triggers the full `inaccessibleStreetReluctance` in the cost
  model (§3.2). This is a stricter rule than the pathway-mode rule in §1.11.
- The edges carry no signpost, no time, no distance, no steps, no slope
  (`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/PathwayEdge.java:52-63`):

  ```java
  /**
   * Create a PathwayEdge that doesn't have a traversal time, distance or steps.
   * <p>
   * These are for edges which have an implied cost of almost zero just like a FreeEdge has.
   */
  public static PathwayEdge createLowCostPathwayEdge(
    Vertex fromV,
    Vertex toV,
    boolean wheelchairAccessible
  ) {
    return createPathwayEdge(fromV, toV, null, 0, 0, 0, 0, wheelchairAccessible);
  }
  ```

  With all four numeric inputs zero, traversal falls into the flat `incrementWeight(1)` branch
  with **no time at all** (§3.1).
- `platformVertex` is read from `stationElementNodes` (line 164) and passed straight to
  `createLowCostPathwayEdge`. If the parent platform was never registered — e.g. its `stops.txt` row
  is missing — this is `null`, and `Edge`'s constructor throws
  (`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/Edge.java:37-41`):

  ```java
  protected Edge(Vertex v1, Vertex v2) {
    if (v1 == null || v2 == null) {
      String err = String.format(
        "%s constructed with null vertex : %s %s",
        this.getClass(),
  ```

  There is no `LOG.warn`-and-skip here, unlike the explicit-pathway path (§1.12).
- A boarding area's edges also make its parent platform satisfy `hasPathways()`, which suppresses
  street linking for that platform (§2.8) — a boarding area alone is enough to take a stop out of
  the street-linking pass.

### 2.5 Explicit pathway edges

`AddTransitEntitiesToGraph.java:174-223`

```java
  private void createPathwayEdgesAndAddThemToGraph() {
    for (Pathway pathway : dataImport.getAllPathways()) {
      StationElementVertex fromVertex = stationElementNodes.get(pathway.getFromStop());
      StationElementVertex toVertex = stationElementNodes.get(pathway.getToStop());

      if (fromVertex != null && toVertex != null) {
        // Elevator
        if (pathway.getPathwayMode() == PathwayMode.ELEVATOR) {
          createElevatorEdgesAndAddThemToGraph(pathway, fromVertex, toVertex);
        } else {
          // the GTFS spec allows you to define a pathway which has neither traversal time, distance
          // nor steps. This would lead to traversal costs of 0, so we compute the distance from the
          // vertices as fallback.
          double distance = Optional.of(pathway.getLength())
            .filter(l -> l > 0)
            .orElseGet(() -> distance(fromVertex.getCoordinate(), toVertex.getCoordinate()));

          PathwayEdge.createPathwayEdge(
            fromVertex,
            toVertex,
            NonLocalizedString.ofNullable(pathway.getSignpostedAs()),
            pathway.getTraversalTime(),
            distance,
            pathway.getStairCount(),
            pathway.getSlope(),
            pathway.isPathwayModeWheelchairAccessible()
          );
          if (pathway.isBidirectional()) {
            PathwayEdge.createPathwayEdge(
              toVertex,
              fromVertex,
              NonLocalizedString.ofNullable(pathway.getReverseSignpostedAs()),
              pathway.getTraversalTime(),
              distance,
              -1 * pathway.getStairCount(),
              -1 * pathway.getSlope(),
              pathway.isPathwayModeWheelchairAccessible()
            );
          }
        }
      } else {
        ...
      }
    }
  }
```

**Mode dispatch is binary.** Only `ELEVATOR` is special-cased (line 181). All seven other modes —
`WALKWAY`, `STAIRS`, `MOVING_SIDEWALK`, `ESCALATOR`, `FARE_GATE`, `EXIT_GATE`, `UNKNOWN` — produce an
ordinary `PathwayEdge` with identical structure. The `PathwayMode` value is **not stored on the
edge**: `PathwayEdge` has no mode field (see its field list in §3.1). After graph build, the only
residue of the mode is:

- `wheelchairAccessible` (false iff `STAIRS`/`ESCALATOR`, §1.11), and
- whether the edge exists at all vs. an elevator triple.

So a `FARE_GATE` and a `MOVING_SIDEWALK` with the same `traversal_time` are **indistinguishable** at
routing time, and neither is reported as such in the itinerary. In particular there is no fare-gate
cost, and an `ESCALATOR` pathway does **not** become an `EscalatorEdge` — that type is created solely
by the OSM importer (`EscalatorProcessor.java:27-70`, called from `OsmModule.java:473-475`) and
carries its own `EscalatorPreferences` speed/reluctance which pathways never see.

**Reverse-edge construction** (lines 201-212) differs from the forward edge in exactly four ways:

| Property | Forward | Reverse |
|---|---|---|
| endpoints | `from → to` | `to → from` |
| signpost | `signposted_as` | `reversed_signposted_as` |
| steps | `stairCount` | `-1 * stairCount` |
| slope | `slope` | `-1 * slope` |
| traversalTime | `traversalTime` | **same** |
| distance | computed once | **same value reused** |
| wheelchairAccessible | mode-derived | **same** |

The negations are the source of the directional asymmetry documented in §3.5. The distance is
computed **once**, before the branch (line 187), and shared by both edges — so an uphill/downhill
pair always agrees on length.

`NonLocalizedString.ofNullable` propagates null rather than substituting a placeholder
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/core/model/i18n/NonLocalizedString.java:29-34`):

```java
  public static NonLocalizedString ofNullable(@Nullable String name) {
    if (name == null) {
      return null;
    }
    return new NonLocalizedString(name);
  }
```

so a pathway with `signposted_as` but no `reversed_signposted_as` yields a forward edge with a
signpost and a reverse edge without one — and the two therefore generate different walk-step shapes
(§4.6).

### 2.6 The distance fallback and its exact formula

`AddTransitEntitiesToGraph.java:187-189`

```java
          double distance = Optional.of(pathway.getLength())
            .filter(l -> l > 0)
            .orElseGet(() -> distance(fromVertex.getCoordinate(), toVertex.getCoordinate()));
```

Rule: **`distance = length` if `length > 0`, else the great-circle distance between the two vertex
coordinates.** Note `> 0` strictly — a `length` of exactly `0` (whether declared or defaulted by the
unset guard in §1.3) falls through to the geometric computation.

The static import at line 3 pins which function is used:

```java
import static org.opentripplanner.street.geometry.SphericalDistanceLibrary.distance;
```

That is `distance`, **not `fastDistance`**. The two differ materially, and this is the accurate one.

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/geometry/SphericalDistanceLibrary.java:29-31, 167-169, 179-199, 310-312`

```java
  public static double distance(Coordinate from, Coordinate to) {
    return distance(from.y, from.x, to.y, to.x);
  }
```

```java
  public static double distance(double lat1, double lon1, double lat2, double lon2) {
    return distance(lat1, lon1, lat2, lon2, RADIUS_OF_EARTH_IN_M);
  }
```

```java
  public static double distance(double lat1, double lon1, double lat2, double lon2, double radius) {
    // http://en.wikipedia.org/wiki/Great-circle_distance
    // Theta-s
    lat1 = toRadians(lat1);
    // Lambda-s
    lon1 = toRadians(lon1);
    // Theta-f
    lat2 = toRadians(lat2);
    // Lambda-f
    lon2 = toRadians(lon2);

    double deltaLon = lon2 - lon1;

    double y = sqrt(
      p2(cos(lat2) * sin(deltaLon)) +
        p2(cos(lat1) * sin(lat2) - sin(lat1) * cos(lat2) * cos(deltaLon))
    );
    double x = sin(lat1) * sin(lat2) + cos(lat1) * cos(lat2) * cos(deltaLon);

    return radius * atan2(y, x);
  }
```

```java
  private static double p2(double a) {
    return a * a;
  }
```

Note the `Coordinate` convention at line 30: **`y` is latitude, `x` is longitude**. All
`StationElementVertex` instances are constructed as `super(id, coordinate.longitude(),
coordinate.latitude(), name)` (`StationElementVertex.java:12-16`, e.g.
`TransitEntranceVertex.java:18`), so `Vertex.getX()` is longitude and `getY()` is latitude,
consistent with `Coordinate`.

The earth radius constants
(`SphericalDistanceLibrary.java:18-19`):

```java
  public static final double RADIUS_OF_EARTH_IN_KM = 6371.01;
  public static final double RADIUS_OF_EARTH_IN_M = RADIUS_OF_EARTH_IN_KM * 1000;
```

i.e. **6 371 010 m** exactly.

The formula is the great-circle distance in its `atan2`-of-(`y`,`x`) form — algebraically the
Vincenty formula for a sphere, numerically stable for both very small and antipodal separations,
which is why it is preferred over the naive `acos` form. Written out:

- `Δλ = λ₂ − λ₁`
- `y = √( (cos φ₂ · sin Δλ)² + (cos φ₁ · sin φ₂ − sin φ₁ · cos φ₂ · cos Δλ)² )`
- `x = sin φ₁ · sin φ₂ + cos φ₁ · cos φ₂ · cos Δλ`
- `d = R · atan2(y, x)` with `R = 6 371 010 m`

For contrast, the approximation used by the A\* heuristic (§4.4) is a different function
(`SphericalDistanceLibrary.java:201-219`):

```java
  /**
   * Approximated, fast and under-estimated equirectangular distance in meters between two points.
   * Works only for small delta lat/lon, fall-back on exact distance if not the case. See:
   * http://www.movable-type.co.uk/scripts/latlong.html
   */
  public static double fastDistance(
    double lat1,
    double lon1,
    double lat2,
    double lon2,
    double radius
  ) {
    if (abs(lat1 - lat2) > MAX_LAT_DELTA_DEG || abs(lon1 - lon2) > MAX_LON_DELTA_DEG) {
      return distance(lat1, lon1, lat2, lon2, radius);
    }
    double dLat = toRadians(lat2 - lat1);
    double dLon = toRadians(lon2 - lon1) * cos(toRadians((lat1 + lat2) / 2));
    return radius * sqrt(dLat * dLat + dLon * dLon) * MAX_ERR_INV;
  }
```

with (`SphericalDistanceLibrary.java:21-27`):

```java
  // Max admissible lat/lon delta for approximated distance computation
  public static final double MAX_LAT_DELTA_DEG = 4.0;
  public static final double MAX_LON_DELTA_DEG = 4.0;

  // 1 / Max over-estimation error of approximated distance,
  // for delta lat/lon in given range
  public static final double MAX_ERR_INV = 0.999462;
```

The `MAX_ERR_INV` scaling is what makes `fastDistance` a guaranteed **under**-estimate, which is what
keeps the A\* heuristic admissible.

**Degenerate case.** When two pathway endpoints share a coordinate — very common, since
`StationElement.getCoordinate()` inherits the parent station's coordinate when the element has none
(§1.8) — the fallback yields `0`. Combined with an unset `traversal_time`, the edge then costs
either `0.4 m × |steps| / speed` (if `stair_count > 0`) or nothing but a flat weight of `1` (§3.1).
This is the exact situation `PathwayEdgeTest.zeroLength` documents (§5.1).

### 2.7 Elevator decomposition

`AddTransitEntitiesToGraph.java:225-324`

```java
  /**
   * Create elevator edges from pathways. As pathway based elevators are not vertices, but edges in
   * the pathway model, we have to model each possible movement as an ElevatorHopVertex-StationElementVertex pair,
   * instead of having only one set of vertices per level and edges between them.
   */
  private void createElevatorEdgesAndAddThemToGraph(
    Pathway pathway,
    StationElementVertex fromVertex,
    StationElementVertex toVertex
  ) {
    StreetTraversalPermission permission = StreetTraversalPermission.PEDESTRIAN_AND_BICYCLE;
    int traversalTime = pathway.getTraversalTime();
    StopLevel fromLevel = findStopLevel(fromVertex);
    StopLevel toLevel = findStopLevel(toVertex);
    double levels = 1;
    if (fromLevel != null && toLevel != null && fromLevel.index() != toLevel.index()) {
      levels = Math.abs(fromLevel.index() - toLevel.index());
    }

    ElevatorHopVertex fromOnboardVertex = vertexFactory.elevator(
      fromVertex,
      getElevatorLabel(fromVertex, pathway)
    );
    ElevatorHopVertex toOnboardVertex = vertexFactory.elevator(
      toVertex,
      getElevatorLabel(toVertex, pathway)
    );

    createOneWayElevatorEdges(
      fromVertex,
      toVertex,
      fromOnboardVertex,
      toOnboardVertex,
      fromLevel,
      toLevel,
      permission,
      levels,
      traversalTime
    );
    if (pathway.isBidirectional()) {
      createOneWayElevatorEdges(
        toVertex,
        fromVertex,
        toOnboardVertex,
        fromOnboardVertex,
        toLevel,
        fromLevel,
        permission,
        levels,
        traversalTime
      );
    }
  }

  private void createOneWayElevatorEdges(
    StationElementVertex fromVertex,
    StationElementVertex toVertex,
    ElevatorHopVertex fromOnboardVertex,
    ElevatorHopVertex toOnboardVertex,
    @Nullable StopLevel fromLevel,
    @Nullable StopLevel toLevel,
    StreetTraversalPermission permission,
    double levels,
    int traversalTime
  ) {
    ElevatorBoardEdge elevatorBoardEdge = ElevatorBoardEdge.createElevatorBoardEdge(
      fromVertex,
      fromOnboardVertex
    );
    ElevatorAlightEdge elevatorAlightEdge = ElevatorAlightEdge.createElevatorAlightEdge(
      toOnboardVertex,
      toVertex
    );

    if (fromLevel != null) {
      streetDetailsRepository.addHorizontalEdgeLevelInfo(
        elevatorBoardEdge,
        new Level(fromLevel.index(), fromLevel.name())
      );
    }
    if (toLevel != null) {
      streetDetailsRepository.addHorizontalEdgeLevelInfo(
        elevatorAlightEdge,
        new Level(toLevel.index(), toLevel.name())
      );
    }

    ElevatorHopEdge.createElevatorHopEdge(
      fromOnboardVertex,
      toOnboardVertex,
      permission,
      Accessibility.POSSIBLE,
      levels,
      traversalTime
    );
  }

  private static String getElevatorLabel(StationElementVertex vertex, Pathway pathway) {
    return "%s_%s".formatted(vertex.getLabel(), pathway.getId());
  }
```

Structure produced for a one-directional elevator pathway `A → B`:

```
A ──ElevatorBoardEdge──▶ elevator/A_pw1 ──ElevatorHopEdge──▶ elevator/B_pw1 ──ElevatorAlightEdge──▶ B
```

and for `is_bidirectional = 1`, the same two `ElevatorHopVertex` objects are reused (note the
argument order swap at lines 265-275) plus a second board/hop/alight triple in the reverse direction.
So a bidirectional elevator yields **2 hop vertices and 6 edges**.

Key facts:

- **One hop-vertex pair per (station element, pathway).** The label is
  `"<vertexLabel>_<pathwayId>"` (line 323), and `ElevatorHopVertex` renders it as
  `"elevator/<label>"`
  (`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/vertex/ElevatorHopVertex.java:5-24`):

  ```java
  public class ElevatorHopVertex extends StreetVertex {

    private static final String LABEL_TEMPLATE = "elevator/%s";
    private final String label;

    public ElevatorHopVertex(Vertex sourceVertex, String label) {
      super(sourceVertex.getX(), sourceVertex.getY());
      this.label = label;
    }

    @Override
    public VertexLabel getLabel() {
      return VertexLabel.string(LABEL_TEMPLATE.formatted(label));
    }

    @Override
    public I18NString getName() {
      return I18NString.of(label);
    }
  }
  ```

  Because the pathway id is part of the label, **two elevator pathways serving the same platform do
  not share hop vertices** — they form independent shafts. There is no way in the GTFS pathway model
  to express one physical elevator serving three levels as a single shaft; each pair of levels is its
  own pathway and its own pair of hop vertices. This is exactly what the class JavaDoc at lines
  226-229 explains.
- `ElevatorHopVertex extends StreetVertex`, **not `StationElementVertex`** — so it has no
  `FeedScopedId`, is not addressable by id, and is not eligible to be a pathway endpoint.
  It inherits `StreetVertex`'s coordinate from its source vertex (line 11), so board/hop/alight edge
  geometries are degenerate two-coincident-point line strings.
- **Permission is hardcoded** to `PEDESTRIAN_AND_BICYCLE` (line 235). A GTFS elevator can never be
  car-traversable, regardless of feed content.
- **Accessibility is hardcoded** to `Accessibility.POSSIBLE` (line 316). The `wheelchair_boarding`
  values of the elevator's endpoints are ignored entirely, and so is
  `isPathwayModeWheelchairAccessible()`. Consequence: **a GTFS pathway elevator is never blocked and
  never penalised for wheelchair users**, even under the default
  `wheelchair.elevator = ofCost(20, 3600)` or an explicit `onlyConsiderAccessible` — because the
  gate in `ElevatorHopEdge.traverse` compares against `POSSIBLE` (§3.3). This is a significant
  difference from OSM-derived elevators, which carry real accessibility.
- `traversalTime` is passed through unchanged (line 236) and becomes `ElevatorHopEdge.travelTime`.
  A value of `0` (the unset default, §1.3) is treated as "no explicit travel time" by the hop edge's
  `travelTime > 0` test (§3.3).
- Level metadata is recorded out-of-band in the `StreetDetailsRepository` (lines 299-310), attached
  to the **board** edge (departure level) and the **alight** edge (arrival level). This is
  presentation data for the walk step; it does not affect cost.

#### The `findStopLevel` quirk

`AddTransitEntitiesToGraph.java:326-344`

```java
  /**
   * Try to find a stop level. If one can not be found, return null.
   * If a name is not present, default to the index as the name.
   *
   * @return null or StopLevel without any null fields
   */
  @Nullable
  public StopLevel findStopLevel(StationElementVertex vertex) {
    var stop = dataImport.siteRepository().getRegularStop(vertex.getId());
    if (stop == null || stop.level() == null) {
      return null;
    } else {
      var level = stop.level();
      return new StopLevel(
        Objects.requireNonNullElse(level.name(), String.valueOf(level.index())),
        level.index()
      );
    }
  }
```

The lookup is `siteRepository().getRegularStop(id)` — **regular stops only**. An entrance, pathway
node or boarding area is never a `RegularStop`, so `getRegularStop` returns `null` and the method
returns `null` for those vertex types **even when their `stops.txt` row set `level_id`** and the
domain `Entrance`/`PathwayNode`/`BoardingArea` object faithfully carries a `StopLevel` (§1.7).

Consequences for the `levels` computation at lines 239-242:

```java
    double levels = 1;
    if (fromLevel != null && toLevel != null && fromLevel.index() != toLevel.index()) {
      levels = Math.abs(fromLevel.index() - toLevel.index());
    }
```

| Endpoints | `fromLevel` / `toLevel` | `levels` |
|---|---|---|
| stop (level 0) → stop (level 3) | resolved / resolved, differ | `3` |
| stop (level 2) → stop (level 2) | resolved / resolved, equal | **`1`** (not `0`) |
| **entrance (level 0) → stop (level 3)** | **`null`** / resolved | **`1`** |
| entrance → pathway node | `null` / `null` | `1` |
| stop with no `level_id` → stop (level 3) | `null` / resolved | `1` |

So the common real-world case — an elevator from a street-level entrance down to a platform three
floors below — **always computes `levels = 1`** and therefore charges only one `hopTime` (20 s by
default), no matter how many floors it actually spans. Multi-level counting only works for
platform-to-platform elevators where both `stops.txt` rows are `location_type=0` and both carry
`level_id`.

Note also that equal indices yield `1`, not `0`: the `fromLevel.index() != toLevel.index()` condition
in line 240 guards the assignment, so the `levels = 0` case that `ElevatorHopEdge`'s block comment
describes (§3.3) is **unreachable from GTFS pathway import**. Zero-level hops can only arise from OSM
elevator processing.

Level info is only recorded in the repository when non-null (lines 299-310), so for
entrance-to-platform elevators the walk step carries no departure-level name either.

Finally, `findStopLevel` renames a nameless level to the string form of its index
(line 340): `Objects.requireNonNullElse(level.name(), String.valueOf(level.index()))` — so a
`levels.txt` row with `level_index=2` and no `level_name` presents as `"2.0"` (the `double`
`toString`), not `"2"`.

### 2.8 Street linking, and why a GTFS-only build still works

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/graph_builder/module/StreetLinkerModule.java:73-131`

```java
  @Override
  public void buildGraph() {
    timetableRepository.index();
    graph.requestIndex();

    if (graph.hasStreets) {
      linkTransitStops(graph, timetableRepository);
      linkTransitEntrances(graph);
      linkStationCentroids(graph);
      linkVehicleParks(graph, issueStore);
    }

    // Calculates convex hull of a graph which is shown in routerInfo API point
    graph.calculateConvexHull();
  }

  public void linkTransitStops(Graph graph, TimetableRepository timetableRepository) {
    List<TransitStopVertex> vertices = graph.getVerticesOfType(TransitStopVertex.class);
    ...
    for (TransitStopVertex stopVertex : vertices) {
      var stop = Objects.requireNonNull(
        timetableRepository.getSiteRepository().getRegularStop(stopVertex.getId())
      );
      // Stops with pathways do not need to be connected to the street network, since there are explicit entrances defined for that
      if (stopVertex.hasPathways()) {
        continue;
      }
      // check if stop is already linked, to allow multiple idempotent linking cycles
      if (isAlreadyLinked(stopVertex, stop, stopLocationsUsedForFlexTrips)) {
        continue;
      }

      // ordinarily stops only need to be accessible by foot
      StopLinkType linkType = StopLinkType.WALK_ONLY;
      ...
      linkStopToStreetNetwork(stopVertex, linkType);
      ...
    }
    LOG.info(progress.completeMessage());
  }
```

Four rules that together define the pathway/street boundary:

1. **Everything is gated on `graph.hasStreets`** (line 78; the flag is declared at
   `/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/graph/Graph.java:76` as
   `public boolean hasStreets = false;`). A GTFS-only build performs **no linking at all** and
   `calculateConvexHull()` is the only work done.
2. **A stop with pathways is skipped** (lines 106-109) with the explicit rationale in the comment:
   entrances are the designated street interface. `hasPathways()` matches `PathwayEdge` only
   (§2.3) — including the *implicit* boarding-area edges of §2.4, and **excluding** elevator
   decompositions.
3. **Entrances are linked** with `StreetTransitEntranceLink` in both directions
   (`StreetLinkerModule.java:246-266`):

   ```java
   private void linkTransitEntrances(Graph graph) {
     LOG.info("Linking transit entrances to graph...");
     for (TransitEntranceVertex tEntrance : graph.getVerticesOfType(TransitEntranceVertex.class)) {
       vertexLinker.linkVertexPermanently(
         tEntrance,
         new TraverseModeSet(TraverseMode.WALK),
         LinkingDirection.BIDIRECTIONAL,
         (vertex, streetVertex) ->
           List.of(
             StreetTransitEntranceLink.createStreetTransitEntranceLink(
               (TransitEntranceVertex) vertex,
               streetVertex
             ),
             StreetTransitEntranceLink.createStreetTransitEntranceLink(
               streetVertex,
               (TransitEntranceVertex) vertex
             )
           )
       );
     }
   }
   ```

   Note `WALK`-only mode set — an entrance is never linked to a car-only edge.
4. **Pathway nodes and boarding areas are never linked.** `getVerticesOfType` is called for exactly
   four types across `buildGraph()`: `TransitStopVertex` (line 90), `TransitEntranceVertex`
   (line 248), `StationCentroidVertex` (line 284) and `VehicleParkingEntranceVertex` (line 297-299).
   `TransitPathwayNodeVertex`, `TransitBoardingAreaVertex` and `ElevatorHopVertex` appear nowhere in
   the module. They are reachable **only** through pathway/elevator edges.

**GTFS-only builds.** Because `AddTransitEntitiesToGraph` runs unconditionally from `GtfsModule`
(§2.1) and never consults `hasStreets`, the whole in-station graph — stop, entrance, pathway-node and
boarding-area vertices; pathway edges; elevator triples — is constructed intact even with no OSM
input. What is missing is only the *bridge to the outside*: no `StreetTransitEntranceLink`, no
`StreetTransitStopLink`, no `StreetEdge`. An entrance→platform walk is fully routable in such a
graph, provided the query addresses the graph in a way that resolves without street linking — which,
as §4.2 shows, is a real constraint.

The stop-link edge shape, for reference (`StreetLinkerModule.java:196-204`):

```java
  private static List<Edge> createStopLinkEdges(
    TransitStopVertex vertex,
    StreetVertex streetVertex
  ) {
    return List.of(
      StreetTransitStopLink.createStreetTransitStopLink(vertex, streetVertex),
      StreetTransitStopLink.createStreetTransitStopLink(streetVertex, vertex)
    );
  }
```

and the linking is driven by `VertexLinker.linkVertexPermanently` with
`LinkingDirection.BIDIRECTIONAL` (line 165) — which snaps to `StreetEdge` only (§4.3).

---

## 3. Traversal and cost model

This is the core of the specification. Every number an in-station itinerary reports — duration,
generalized cost, distance — originates here.

### 3.0 `State`, `StateEditor` and what "walkable" means

A search state is a node in a back-linked chain. The mutable fields
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/search/state/State.java:31-48`):

```java
  /* Data which is likely to change at most traversals */

  // the current time at this state, in milliseconds since UNIX epoch
  protected long time_ms;

  // accumulated weight up to this state
  public double weight;

  // associate this state with a vertex in the graph
  protected Vertex vertex;

  // allow path reconstruction from states
  protected State backState;

  public Edge backEdge;

  /* StateData contains data which is unlikely to change as often */
  public StateData stateData;
```

- `time_ms` is **absolute** wall-clock milliseconds since epoch, not elapsed.
- `weight` is a `double`, accumulated monotonically, and is the sole optimisation criterion for the
  direct street search (§4.4).
- `backState` / `backEdge` form the chain the itinerary mapper walks (§4.5).

Elapsed time is derived, with **ceiling** rounding and direction-agnostic `abs`
(`State.java:191-198`):

```java
  /** returns the length of the trip in seconds up to this state */
  public long getElapsedTimeSeconds() {
    return (getElapsedTimeMilliseconds() + 999L) / 1000L;
  }

  public long getElapsedTimeMilliseconds() {
    return Math.abs(getTimeMilliseconds() - request.startTime().toEpochMilli());
  }
```

An edge traversal mutates a cloned child through a `StateEditor`
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/search/state/StateEditor.java:41-44`):

```java
  public StateEditor(State parent, Edge e) {
    child = parent.clone();
    child.backState = parent;
    child.backEdge = e;
```

The two increment methods used by every edge in this document
(`StateEditor.java:155-196`):

```java
  public void incrementWeight(double weight) {
    if (Double.isInfinite(weight) || Double.isNaN(weight)) {
      LOG.warn(
        "A state's weight is being incremented by " +
          weight +
          " while traversing edge " +
          child.backEdge
      );
      defectiveTraversal = true;
      return;
    }
    if (weight < 0) {
      LOG.warn(
        "A state's weight is being incremented by a negative amount while traversing edge " +
          child.backEdge
      );
      defectiveTraversal = true;
      return;
    }
    child.weight += weight;
  }

  /**
   * Advance or rewind the time of the new state by the given non-negative amount. Direction of time
   * is inferred from the direction of traversal. This is the only element of state that runs
   * backward when traversing backward.
   */
  public void incrementTimeInMilliseconds(long milliseconds) {
    if (milliseconds < 0) {
      LOG.warn(
        "A state's time is being incremented by a negative amount while traversing edge " +
          child.getBackEdge()
      );
      defectiveTraversal = true;
      return;
    }
    child.time_ms += (traversingBackward ? -milliseconds : milliseconds);
  }

  public void incrementTimeInSeconds(long seconds) {
    incrementTimeInMilliseconds(1000L * seconds);
  }
```

Rules to note:

- Negative, `NaN` or infinite weight increments do **not** throw. They set `defectiveTraversal`,
  which later makes the state generation return `null`, i.e. the traversal is silently abandoned.
- Time is the **only** quantity that runs backwards on an `arriveBy` search; weight always
  accumulates forward.

State generation and its guards (`StateEditor.java:103-148`):

```java
  @Nullable
  public State makeState() {
    // check that this editor has not been used already
    if (spawned) {
      throw new IllegalStateException("A StateEditor can only be used once.");
    }

    // if something was flagged incorrect, do not make a new state
    if (defectiveTraversal) {
      LOG.error("Defective traversal flagged on edge " + child.backEdge);
      return null;
    }

    if (child.backState != null) {
      // make it impossible to use a state with lower weight than its
      // parent.
      child.checkNegativeWeight();

      // check that time changes are coherent with edge traversal
      // direction
      if (
        traversingBackward
          ? (child.getTimeDeltaMilliseconds() > 0)
          : (child.getTimeDeltaMilliseconds() < 0)
      ) {
        LOG.trace(
          "Time was incremented the wrong direction during state editing. {}",
          child.backEdge
        );
        return null;
      }
    }
    spawned = true;
    return child;
  }

  /**
   * Calls {@link StateEditor#makeState()} and wraps the result in an array of {@link State}.
   * If the state is null, then a zero-length array is returned.
   */
  public State[] makeStateArray() {
    return State.ofNullable(makeState());
  }
```

`checkNegativeWeight` is the hard invariant (`State.java:514-519`):

```java
  void checkNegativeWeight() {
    double dw = this.weight - backState.weight;
    if (dw < 0) {
      throw new NegativeWeightException(dw + " on edge " + backEdge);
    }
  }
```

and the empty-result convention (`State.java:107-113, 137-139`):

```java
  public static State[] ofNullable(@Nullable State u) {
    if (u == null) {
      return EMPTY_STATES;
    } else {
      return new State[] { u };
    }
  }
```

```java
  public static State[] empty() {
    return EMPTY_STATES;
  }
```

An edge that refuses traversal returns a zero-length array; there is no exception, no null.

#### `createEditorForWalking`

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/BikeWalkableEdge.java:51-83`

```java
  default StateEditor createEditorForDrivingOrWalking(State s0, Edge edge) {
    if (s0.currentMode() == TraverseMode.CAR) {
      return s0.edit(edge);
    }

    return createEditor(s0, edge, TraverseMode.WALK, s0.currentMode() == TraverseMode.BICYCLE);
  }

  default StateEditor createEditorForWalking(State s0, Edge edge) {
    if (s0.currentMode() == TraverseMode.CAR) {
      return null;
    }

    return createEditor(s0, edge, TraverseMode.WALK, s0.currentMode() == TraverseMode.BICYCLE);
  }

  default StateEditor createEditor(State s0, Edge edge, TraverseMode mode, boolean bicycleWalking) {
    StateEditor editor = s0.edit(edge);

    if (bicycleWalking) {
      if (canSwitchToWalkingBike(s0)) {
        switchToWalkingBike(s0.getRequest(), editor);
      } else {
        return null;
      }
    } else if (mode == TraverseMode.BICYCLE) {
      switchToBiking(s0.getRequest(), editor);
    }

    editor.setBackMode(mode);

    return editor;
  }
```

What makes an edge walkable:

- `createEditorForWalking` returns `null` in exactly one reachable case: the current mode is `CAR`
  (lines 60-62). A `PathwayEdge` is therefore **never traversable by car**. Every other mode —
  `WALK`, `BICYCLE`, `SCOOTER`, `FLEX` — proceeds, always with `backMode = WALK` (line 80).
- `createEditorForDrivingOrWalking` (used by the three elevator edges) instead returns a plain
  `s0.edit(edge)` for cars — which is why `ElevatorHopEdge` needs its own explicit `CAR` permission
  check (§3.3).
- When the incoming mode is `BICYCLE`, `bicycleWalking` is true and `switchToWalkingBike` charges the
  mount/dismount cost, but only once and not on the first traversed edge
  (`BikeWalkableEdge.java:13-25, 40-49`):

  ```java
  default void switchToWalkingBike(StreetSearchRequest preferences, StateEditor editor) {
    // If this is the first traversed edge than the bikeSwitch cost doesn't need to be applied
    var parentState = editor.getBackState();
    var shouldIncludeCost = !parentState.isBackWalkingBike() && hadBackModeSet(parentState);

    editor.setBackWalkingBike(true);
    if (shouldIncludeCost) {
      editor.incrementWeight(preferences.bike().walking().mountDismountCost().toSeconds());
      editor.incrementTimeInMilliseconds(
        preferences.bike().walking().mountDismountTime().toMillis()
      );
    }
  }
  ```

- The `null` return at `BikeWalkableEdge.java:74` is currently unreachable: `bicycleWalking` is
  computed as `s0.currentMode() == TraverseMode.BICYCLE`, which is exactly the default
  `canSwitchToWalkingBike` predicate (lines 9-11), and no subclass overrides it.

### 3.1 `PathwayEdge.traverse()` — the whole method

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/PathwayEdge.java:19-50, 89-136`

Field set — note there is no `PathwayMode`:

```java
public class PathwayEdge extends Edge implements BikeWalkableEdge, WheelchairTraversalInformation {

  public static final I18NString DEFAULT_NAME = new NonLocalizedString("pathway");

  @Nullable
  private final I18NString signpostedAs;

  private final int traversalTime;
  private final double distance;
  private final int steps;
  private final double slope;

  private final boolean wheelchairAccessible;
```

```java
  @Override
  public State[] traverse(State s0) {
    StateEditor s1 = createEditorForWalking(s0, this);
    if (s1 == null) {
      return State.empty();
    }

    var request = s0.getRequest();

    long time_ms = 1000L * traversalTime;

    if (time_ms == 0) {
      if (distance > 0) {
        time_ms = (long) ((1000.0 * distance) / request.walk().speed());
      } else if (isStairs()) {
        // 1 step corresponds to 20cm, doubling that to compensate for elevation;
        time_ms = (long) ((1000.0 * 0.4 * Math.abs(steps)) / request.walk().speed());
      }
    }

    if (time_ms > 0) {
      double weight = time_ms / 1000.0;
      if (s0.getRequest().wheelchairEnabled()) {
        weight *= StreetEdgeReluctanceCalculator.computeWheelchairReluctance(
          request,
          slope,
          wheelchairAccessible,
          isStairs()
        );
      } else {
        weight *= StreetEdgeReluctanceCalculator.computeReluctance(
          request,
          TraverseMode.WALK,
          s0.currentMode() == TraverseMode.BICYCLE,
          isStairs()
        );
      }
      s1.incrementTimeInMilliseconds(time_ms);
      s1.incrementWeight(weight);
    } else {
      // elevators often don't have a traversal time, distance or steps, so we need to add
      // _some_ cost. the real cost is added in ElevatorHopEdge.
      // adding a cost of 1 is analogous to FreeEdge
      s1.incrementWeight(1);
    }

    return s1.makeStateArray();
  }
```

and the stairs predicate (`PathwayEdge.java:186-188`):

```java
  private boolean isStairs() {
    return steps > 0;
  }
```

#### Time precedence — four tiers, in strict order

1. **`traversal_time`** (line 98): `time_ms = 1000 × traversalTime`. Applies whenever
   `traversalTime != 0`. This is the *only* input consulted; `length`, `stair_count` and walk speed
   are all ignored. `PathwayEdgeTest.traversalTimeOverridesLength` pins this (§5.1).
2. **`distance / walkSpeed`** (lines 100-103), only if `time_ms == 0` and `distance > 0`:
   `time_ms = (long) ((1000.0 × distance) / request.walk().speed())`.
   Note the `(long)` cast **truncates toward zero** — a 1.0 m pathway at 1.33 m/s yields
   `(long) 751.879…` = `751` ms, not 752.
3. **`0.4 m × |steps| / walkSpeed`** (lines 104-106), only if `time_ms == 0`, `distance == 0` and
   `isStairs()`:
   `time_ms = (long) ((1000.0 × 0.4 × Math.abs(steps)) / request.walk().speed())`.
   The comment gives the derivation: one step ≈ 20 cm horizontally, doubled to account for the
   vertical component.
4. **Nothing** (lines 128-133): if all three inputs are zero (or `steps ≤ 0` with zero distance and
   zero time), the edge adds **no time at all** and a flat `incrementWeight(1)` — explicitly
   "analogous to FreeEdge".

The tiers are mutually exclusive by the `time_ms == 0` / `distance > 0` / `else if` structure. In
particular tier 3 is **unreachable when `distance > 0`**, which after §2.6 means it is only reachable
for pathways whose two endpoints share a coordinate *and* which declare `stair_count > 0`.

#### Weight

```java
      double weight = time_ms / 1000.0;
```

**Weight is seconds of traversal time (as a `double`, retaining sub-second precision) multiplied by a
reluctance factor.** There is no distance term, no fixed per-edge cost, no turn cost. The reluctance
is chosen by a single branch on `wheelchairEnabled()`:

- wheelchair off → `computeReluctance(request, WALK, walkingBike, isStairs())`
- wheelchair on → `computeWheelchairReluctance(request, slope, wheelchairAccessible, isStairs())`

Both are detailed in §3.2. Note that in the wheelchair branch, `slope` is passed as the parameter
named `maxSlope` — the edge's own slope, compared inside against the *request's* `maxSlope`.

Note that `time_ms` is incremented **before** `weight` (lines 126-127), and both go through the
guards of §3.0.

#### Other observable properties

`PathwayEdge.java:138-184`

```java
  /**
   * Return the sign to follow when traversing the pathway. An empty optional means that this
   * pathway does not have "signposted at" information.
   */
  public Optional<I18NString> signpostedAs() {
    return Optional.ofNullable(signpostedAs);
  }

  @Override
  public I18NString getName() {
    return Objects.requireNonNullElse(signpostedAs, DEFAULT_NAME);
  }

  @Override
  public boolean nameIsDerived() {
    return signpostedAs == null;
  }

  public LineString getGeometry() {
    Coordinate[] coordinates = new Coordinate[] {
      getFromVertex().getCoordinate(),
      getToVertex().getCoordinate(),
    };
    return GeometryUtils.getGeometryFactory().createLineString(coordinates);
  }

  public double getDistanceMeters() {
    return this.distance;
  }

  @Override
  public double getEffectiveWalkDistance() {
    if (traversalTime > 0) {
      return 0;
    } else {
      return distance;
    }
  }

  public int getSteps() {
    return steps;
  }

  @Override
  public boolean isWheelchairAccessible() {
    return wheelchairAccessible;
  }
```

- **Geometry is always a straight two-point line string** between the endpoint coordinates
  (lines 156-162), regenerated on every call. Pathways carry no shape. When endpoints coincide the
  line string is degenerate (two identical coordinates), which matters for the bearing computation in
  §4.6.
- **`getDistanceMeters()` returns the raw `distance`** — the value computed in §2.6, i.e. `length`
  when positive, else the geometric fallback. This is what the itinerary leg sums (§4.5).
- **`getEffectiveWalkDistance()` returns `0` whenever `traversalTime > 0`** (lines 168-175). The
  rationale: when the feed dictates a time, the distance must not also be converted to time. The only
  consumer is `NearbyStop`
  (`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/graphfinder/NearbyStop.java:42`):

  ```java
      effectiveWalkDistance += edge.getEffectiveWalkDistance();
  ```

  (the base implementation returns `0` — `Edge.java:188-190` — and `StreetEdge` uses it for its own
  time computation at `StreetEdge.java:1220, 1235, 1238`). So a timed pathway contributes zero to
  effective-walk-distance accounting while still contributing its full `getDistanceMeters()` to the
  reported leg distance. **The two distances legitimately disagree.**
- `nameIsDerived()` is `true` exactly when there is no signpost — the flag the walk-step mapper uses
  to decide whether a name is real (§4.6).

### 3.2 `StreetEdgeReluctanceCalculator` — both formulas

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/StreetEdgeReluctanceCalculator.java:1-74` — the entire file:

```java
package org.opentripplanner.street.model.edge;

import org.opentripplanner.street.search.TraverseMode;
import org.opentripplanner.street.search.request.StreetSearchRequest;
import org.opentripplanner.street.search.request.VehicleWalkingRequest;
import org.opentripplanner.street.search.request.WalkRequest;

class StreetEdgeReluctanceCalculator {

  /** Utility class, private constructor to prevent instantiation */
  private StreetEdgeReluctanceCalculator() {}

  /**
   * Compute reluctance for a regular street section. Note! This does not apply if in a wheelchair,
   * see {@link #computeWheelchairReluctance(StreetSearchRequest, double, boolean, boolean)}.
   */
  static double computeReluctance(
    StreetSearchRequest pref,
    TraverseMode traverseMode,
    boolean walkingBike,
    boolean edgeIsStairs
  ) {
    return switch (traverseMode) {
      case WALK -> walkingBike
        ? computeBikeWalkingReluctance(pref.bike().walking(), edgeIsStairs)
        : computeWalkReluctance(pref.walk(), edgeIsStairs);
      case BICYCLE -> pref.bike().reluctance();
      case CAR -> pref.car().reluctance();
      case SCOOTER -> pref.scooter().reluctance();
      default -> throw new IllegalArgumentException(
        "getReluctance(): Invalid mode " + traverseMode
      );
    };
  }

  private static double computeWalkReluctance(WalkRequest req, boolean edgeIsStairs) {
    return req.reluctance() * (edgeIsStairs ? req.stairsReluctance() : 1);
  }

  private static double computeBikeWalkingReluctance(
    VehicleWalkingRequest pref,
    boolean edgeIsStairs
  ) {
    return pref.reluctance() * (edgeIsStairs ? pref.stairsReluctance() : 1);
  }

  static double computeWheelchairReluctance(
    StreetSearchRequest request,
    double maxSlope,
    boolean edgeWheelchairAccessible,
    boolean stairs
  ) {
    var wheelchair = request.wheelchair();
    // Add reluctance if street is not wheelchair accessible
    double reluctance = edgeWheelchairAccessible ? 1.0 : wheelchair.inaccessibleStreetReluctance();
    reluctance *= request.walk().reluctance();

    // Add reluctance for stairs
    if (stairs) {
      reluctance *= wheelchair.stairsReluctance();
    }

    // Add reluctance for exceeding the max slope
    double slopeExceededBy = Math.abs(maxSlope) - wheelchair.maxSlope();
    if (slopeExceededBy > 0.0) {
      double slopeExceededReluctance = wheelchair.slopeExceededReluctance();
      if (slopeExceededReluctance > 0.0) {
        // if we exceed the max slope the cost increases multiplied by how much you go over the maxSlope
        reluctance *= 1.0 + (100.0 * slopeExceededBy) * slopeExceededReluctance;
      }
    }
    return reluctance;
  }
```

#### Non-wheelchair path

`PathwayEdge` always passes `TraverseMode.WALK`, so the only reachable arm is:

```
reluctance = walk.reluctance() × (isStairs() ? walk.stairsReluctance() : 1)
```

unless the state is walking a bicycle, in which case the bike-walking pair is used instead:

```
reluctance = bike.walking().reluctance() × (isStairs() ? bike.walking().stairsReluctance() : 1)
```

At walk defaults (§3.4): flat pathway → `2.0`; stairs pathway → `2.0 × 2.0 = 4.0`.

**`walk().stairsTimeFactor()` is not applied.** It exists (default `3.0`, §3.4) but is read only by
`StreetEdge`, never by `PathwayEdge` — the reluctance calculator has no `stairsTimeFactor` reference
anywhere. A GTFS stairs pathway therefore takes the *same time* as a flat pathway of equal length and
is penalised only in weight.

#### Wheelchair path

Four multiplicative terms, applied in this order:

1. **Accessibility base** (line 55):
   `reluctance = edgeWheelchairAccessible ? 1.0 : wheelchair.inaccessibleStreetReluctance()`
2. **Walk reluctance** (line 56): `reluctance *= request.walk().reluctance()`
   — note this is the plain walk reluctance, *not* a wheelchair-specific one.
3. **Stairs** (lines 59-61): `if (stairs) reluctance *= wheelchair.stairsReluctance()`
4. **Slope excess** (lines 64-71):
   ```
   slopeExceededBy = |edgeSlope| − wheelchair.maxSlope()
   if slopeExceededBy > 0 and wheelchair.slopeExceededReluctance() > 0:
       reluctance *= 1.0 + (100.0 × slopeExceededBy) × slopeExceededReluctance
   ```

Two important details:

- **`Math.abs(maxSlope)`** (line 64) — the *edge's* slope is taken in absolute value. So the reverse
  edge created in §2.5 with its negated slope incurs **the same slope penalty** as the forward edge.
  Downhill is not cheaper than uphill.
- **`slopeExceededReluctance == 0` disables the term entirely** (line 67), rather than making the
  multiplier `1.0` — functionally identical, but note it is an explicit guard, so a configured `0`
  means "never penalise slope".
- The penalty is continuous, not a cliff: the JavaDoc on the reference test (§5.1) states the intent
  as "0.1 % over the limit only has a small cost but 2% over increases it dramatically".

At wheelchair defaults (§3.4), for a pathway:

| Edge | reluctance |
|---|---|
| `WALKWAY`, no stairs, slope ≤ 0.083 | `1.0 × 2.0 = 2.0` |
| `STAIRS` or `ESCALATOR` mode, no `stair_count` | `25 × 2.0 = 50` |
| `WALKWAY` with `stair_count > 0` | `1.0 × 2.0 × 100 = 200` |
| `STAIRS` mode with `stair_count > 0` | `25 × 2.0 × 100 = 5 000` |
| `WALKWAY`, slope 0.10 | `1.0 × 2.0 × (1 + 100 × 0.017 × 1) = 2.0 × 2.7 = 5.4` |

#### Pathways are never hard-blocked for wheelchair users

`PathwayEdge.traverse` has **no `State.empty()` return on any accessibility ground**. The only
early exit is the car check in `createEditorForWalking`. An inaccessible pathway is priced at
`inaccessibleStreetReluctance × walkReluctance` (default 50×) and, if it also has stairs,
`×100` on top — expensive, but always available as a last resort.

This is deliberately different from two neighbouring edge types that *can* hard-block:

**`ElevatorHopEdge`** (§3.3) blocks when
`wheelchairAccessibility != POSSIBLE && wheelchair().elevator().onlyConsiderAccessible()`.

**`StreetTransitEntityLink`** — the base class of both `StreetTransitStopLink` and
`StreetTransitEntranceLink` — blocks on the `stop` preference
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/StreetTransitEntityLink.java:67-79`):

```java
    if (s0.getRequest().wheelchairEnabled()) {
      var accessibility = request.wheelchair();
      if (
        accessibility.stop().onlyConsiderAccessible() &&
        wheelchairAccessibility != Accessibility.POSSIBLE
      ) {
        return State.empty();
      } else if (wheelchairAccessibility == Accessibility.NO_INFORMATION) {
        s1.incrementWeight(accessibility.stop().unknownCost());
      } else if (wheelchairAccessibility == Accessibility.NOT_POSSIBLE) {
        s1.incrementWeight(accessibility.stop().inaccessibleCost());
      }
    }
```

Because `wheelchair.stop` defaults to `ofOnlyAccessible()` (§3.4), **the default behaviour is a hard
block**: an entrance or stop whose `wheelchair_boarding` is `0` or `2` is unusable in a wheelchair
query. The `unknownCost`/`inaccessibleCost` arms at lines 74-78 are dead at defaults.

The accessibility value comes from whichever end is the transit entity
(`StreetTransitStopLink.java:12-18`, `StreetTransitEntranceLink.java:15-23`):

```java
  private StreetTransitStopLink(StreetVertex fromv, TransitStopVertex tov) {
    super(fromv, tov, tov.getWheelchairAccessibility());
  }

  private StreetTransitStopLink(TransitStopVertex fromv, StreetVertex tov) {
    super(fromv, tov, fromv.getWheelchairAccessibility());
  }
```

Net effect for an in-station wheelchair query: **the entrance link is the gate, the pathways are the
toll.** A station whose entrance row says `wheelchair_boarding=0` is unreachable from the street at
defaults, no matter how accessible its pathways are.

The link edge's own cost, for completeness (`StreetTransitEntityLink.java:20, 137-144`):

```java
  static final int STEL_TRAVERSE_COST = 1;
```

```java
    s1.setBackMode(null);

    // streetToStopTime may be zero so that searching from the stop coordinates instead of
    // the stop id catch transit departing at that exact search time.
    int streetToStopTime = getStreetToStopTime();
    s1.incrementTimeInSeconds(streetToStopTime);
    s1.incrementWeight(STEL_TRAVERSE_COST + streetToStopTime);
    return s1.makeStateArray();
```

`StreetTransitEntranceLink.getStreetToStopTime()` is hardcoded to `0`
(`StreetTransitEntranceLink.java:59-61`), so an entrance link costs exactly **1 weight, 0 seconds**
(plus any accessibility penalty). `StreetTransitStopLink` zeroes it too when the stop has pathways
(§2.3).

### 3.3 Elevator edges

Three edge types, all implementing the marker interface
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/ElevatorEdge.java:1-8`):

```java
package org.opentripplanner.street.model.edge;

/**
 * Marker interface indicating that an edge is part of an elevator.
 *
 * @author mattwigway
 */
public interface ElevatorEdge extends BikeWalkableEdge {}
```

#### `ElevatorBoardEdge`

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/ElevatorBoardEdge.java:38-52`

```java
  @Override
  public State[] traverse(State s0) {
    StateEditor s1 = createEditorForDrivingOrWalking(s0, this);
    if (s1 == null) {
      return State.empty();
    }

    var req = s0.getRequest();

    long time = req.elevator().boardSlack().toSeconds();
    s1.incrementWeight(req.elevator().boardCost() + req.elevator().reluctance() * time);
    s1.incrementTimeInSeconds(time);

    return s1.makeStateArray();
  }
```

```
time   = elevator.boardSlack()   (seconds)
weight = elevator.boardCost() + elevator.reluctance() × time
```

At defaults: `time = 90 s`, `weight = 15 + 2.0 × 90 = 195`.

No wheelchair logic, no permission check — all gating is on the hop edge. Geometry is a two-point
line string between board and hop vertex, which coincide (`ElevatorBoardEdge.java:27-32`), so it is
degenerate. `nameIsDerived()` is hardcoded `true` with the comment that the name
`"ElevatorBoardEdge"` "is complete bogus but is never included in plans"
(`ElevatorBoardEdge.java:60-67`).

#### `ElevatorHopEdge`

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/ElevatorHopEdge.java:18-28, 107-157`

```java
public class ElevatorHopEdge extends Edge implements ElevatorEdge, WheelchairTraversalInformation {

  private static final double DEFAULT_LEVELS = 1;
  private static final int DEFAULT_TRAVEL_TIME = -1;

  private final StreetTraversalPermission permission;

  private final Accessibility wheelchairAccessibility;

  private final double levels;
  private final int travelTime;
```

```java
  @Override
  public State[] traverse(State s0) {
    var request = s0.getRequest();

    StateEditor s1 = createEditorForDrivingOrWalking(s0, this);

    if (s0.getRequest().wheelchairEnabled()) {
      if (
        wheelchairAccessibility != Accessibility.POSSIBLE &&
        request.wheelchair().elevator().onlyConsiderAccessible()
      ) {
        return State.empty();
      } else if (wheelchairAccessibility == Accessibility.NO_INFORMATION) {
        s1.incrementWeight(request.wheelchair().elevator().unknownCost());
      } else if (wheelchairAccessibility == Accessibility.NOT_POSSIBLE) {
        s1.incrementWeight(request.wheelchair().elevator().inaccessibleCost());
      }
    }

    TraverseMode mode = s0.currentMode();

    if (mode == TraverseMode.WALK && !permission.allows(StreetTraversalPermission.PEDESTRIAN)) {
      return State.empty();
    }

    if (mode == TraverseMode.BICYCLE && !permission.allows(StreetTraversalPermission.BICYCLE)) {
      return State.empty();
    }
    // there are elevators which allow cars
    if (mode == TraverseMode.CAR && !permission.allows(StreetTraversalPermission.CAR)) {
      return State.empty();
    }

    // Elevators with ways on the same level might not have a cost. The board cost still applies.
    // Using an elevator to get to the same level usually doesn't make sense, but in case the
    // data is bad this is supported. ElevatorHopEdges on the same level should not have a
    // cost so that routing from one level to another doesn't incur extra costs. For example:
    //
    // level   0     2     2     3
    //         X --- X --- X --- X
    // levels     2     0     1
    //
    // X   ElevatorHopVertex
    // --- ElevatorHopEdge
    int time = this.travelTime > 0
      ? this.travelTime
      : (int) (request.elevator().hopTime().toSeconds() * this.levels);
    s1.incrementWeight(request.elevator().reluctance() * time);
    s1.incrementTimeInSeconds(time);
    return s1.makeStateArray();
  }
```

```
time   = travelTime > 0 ? travelTime : (int)(elevator.hopTime().toSeconds() × levels)
weight = elevator.reluctance() × time
```

Rules:

- **`travelTime > 0` wins.** For GTFS pathways `travelTime` is the pathway's `traversal_time`
  (§2.7), so `0` (the unset default) correctly falls through. `DEFAULT_TRAVEL_TIME = -1` is the
  sentinel for the no-arg factory, but the `> 0` test treats `0` and `-1` identically.
- The multiplication `hopTime × levels` is `long × double`, then **cast to `int`, truncating**.
  A fractional `levels` such as `0.5` (a mezzanine, possible since `StopLevel.index` is a `double`)
  yields `(int) 10.0 = 10 s`. `levels = 1.5` yields `(int) 30.0 = 30 s`.
- `levels = 0` yields `time = 0`, hence zero weight and zero time — the case the block comment
  describes. **Unreachable from GTFS pathway import** (§2.7).
- Wheelchair gating (lines 113-124):
  - hard block iff `accessibility != POSSIBLE && elevator().onlyConsiderAccessible()` — note this
    blocks `NO_INFORMATION` as well as `NOT_POSSIBLE`;
  - else `NO_INFORMATION` → `+ elevator().unknownCost()`;
  - else `NOT_POSSIBLE` → `+ elevator().inaccessibleCost()`;
  - `POSSIBLE` → nothing.

  **For GTFS pathways this whole block is dead**, because `AddTransitEntitiesToGraph` hardcodes
  `Accessibility.POSSIBLE` (§2.7).
- Permission is checked against `s0.currentMode()` **after** the wheelchair block. `SCOOTER` and
  `FLEX` are not checked at all. For GTFS pathways the permission is always
  `PEDESTRIAN_AND_BICYCLE`, so `WALK` and `BICYCLE` pass and `CAR` is blocked.
- `getName()` returns `null` (lines 159-162) — the hop edge contributes no narrative.
- `isWheelchairAccessible()` is `wheelchairAccessibility == Accessibility.POSSIBLE`
  (lines 164-167).
- The editor is **not** null-checked here, unlike `ElevatorBoardEdge:41` and `PathwayEdge:92`. Safe
  only because `createEditorForDrivingOrWalking` cannot return `null` (§3.0).

#### `ElevatorAlightEdge`

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/model/edge/ElevatorAlightEdge.java:22, 47-52, 54-67`

```java
  private static final LocalizedString NAME = new LocalizedString("name.elevator");
```

```java
  @Override
  public State[] traverse(State s0) {
    StateEditor s1 = createEditorForDrivingOrWalking(s0, this);
    s1.incrementWeight(1);
    return s1.makeStateArray();
  }
```

```java
  @Override
  public I18NString getName() {
    return NAME;
  }

  @Override
  public LineString getGeometry() {
    return the_geom;
  }

  @Override
  public double getDistanceMeters() {
    return 0;
  }
```

Flat weight `1`, **no time**, **zero distance**. This is the only elevator edge that carries a name,
and by design it is the one that generates the walk step (class JavaDoc, lines 13-19: "All narrative
generation is done by the ElevatorAlightEdge (other edges are silent), because it is the only edge
that knows where the user is to get off").

#### Worked example — default 1-level elevator, walking

| Edge | time added | weight added |
|---|---|---|
| `ElevatorBoardEdge` | `boardSlack` = **90 s** | `15 + 2.0 × 90` = **195** |
| `ElevatorHopEdge` | `hopTime × levels` = `20 × 1.0` = **20 s** | `2.0 × 20` = **40** |
| `ElevatorAlightEdge` | 0 s | **1** |
| **Total** | **110 s** | **236** |

Wheelchair variants (only reachable for OSM elevators, since GTFS pathways hardcode `POSSIBLE`):

| Elevator accessibility | weight | time |
|---|---|---|
| `POSSIBLE` | 236 | 110 s |
| `NO_INFORMATION` | 236 + 20 = **256** | 110 s |
| `NOT_POSSIBLE` | 236 + 3600 = **3836** | 110 s |
| any non-`POSSIBLE` with `elevatorOnlyAccessible` | *no state* | — |

An elevator is thus ~2.1× the weight of 110 s of flat walking (`110 × 2.0 = 220`), and its dominant
term is the 90 s board slack. Compare: a `WALKWAY` pathway with `traversal_time = 110` costs
`110 × 2.0 = 220` weight for the same 110 s. So the elevator's extra discouragement over an
equal-duration walkway is only `16` weight — the `boardCost` plus the alight `1`.

### 3.4 Preference defaults

All values below are the **code** defaults, i.e. what applies with no `router-config.json` override.

#### `WalkPreferences`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/api/request/preference/WalkPreferences.java:24, 35-53`

```java
  public static final WalkPreferences DEFAULT = new WalkPreferences();
```

```java
  private WalkPreferences() {
    this.speed = 1.33;
    this.reluctance = 2.0;
    this.boardCost = Cost.costOfMinutes(10);
    this.stairsReluctance = 2.0;
    this.stairsTimeFactor = 3.0;
    this.safetyFactor = 1.0;
    this.escalator = EscalatorPreferences.DEFAULT;
  }

  private WalkPreferences(Builder builder) {
    this.speed = Units.speed(builder.speed);
    this.reluctance = Units.reluctance(builder.reluctance);
    this.boardCost = builder.boardCost;
    this.stairsReluctance = Units.reluctance(builder.stairsReluctance);
    this.stairsTimeFactor = Units.reluctance(builder.stairsTimeFactor);
    this.safetyFactor = Units.reluctance(builder.safetyFactor);
    this.escalator = builder.escalator;
  }
```

| Field | Default | Used by `PathwayEdge`? |
|---|---|---|
| `speed` | **1.33 m/s** | yes — time tiers 2 and 3 |
| `reluctance` | **2.0** | yes — both reluctance formulas |
| `boardCost` | `Cost.costOfMinutes(10)` = **600 s** | no (transit boarding) |
| `stairsReluctance` | **2.0** | yes — non-wheelchair stairs |
| `stairsTimeFactor` | **3.0** | **no** — `StreetEdge` only |
| `safetyFactor` | **1.0** | no |
| `escalator` | `EscalatorPreferences.DEFAULT` | no — OSM escalators only |

The 1.33 m/s default is documented as "~3mph, avg. human walk speed"
(`WalkPreferences.java:63-68`).

**Important distinction.** `StreetEdgeReluctanceCalculator` reads `pref.walk()` on a
`StreetSearchRequest`, which is a **`WalkRequest`**, not a `WalkPreferences`. It carries the same
values minus `boardCost`
(`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/search/request/WalkRequest.java:32-39`):

```java
  private WalkRequest() {
    this.speed = 1.33;
    this.reluctance = 2.0;
    this.stairsReluctance = 2.0;
    this.stairsTimeFactor = 3.0;
    this.safetyFactor = 1.0;
    this.escalator = EscalatorRequest.DEFAULT;
  }
```

`EscalatorPreferences` for reference — never reached by pathways
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/api/request/preference/EscalatorPreferences.java:17-25`):

```java
  /* Using the angle of 30 degrees and a speed of 0.5 m/s gives a horizontal component
   * of approx. 0.43 m/s. This is typical of short escalators like those in shopping
   * malls. */
  private static final double HORIZONTAL_SPEED = 0.45;

  private EscalatorPreferences() {
    this.reluctance = 1.5;
    this.speed = HORIZONTAL_SPEED;
  }
```

#### `WheelchairPreferences`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/api/request/preference/WheelchairPreferences.java:18-50`

```java
  /**
   * Default reluctance for traversing a street that is tagged with wheelchair=no. Since most
   * streets have no accessibility information, we don't have a separate cost for unknown.
   */
  private static final int DEFAULT_INACCESSIBLE_STREET_RELUCTANCE = 25;

  /**
   * ADA max wheelchair ramp slope is a good default.
   */
  private static final double DEFAULT_MAX_SLOPE = 0.083;

  private static final int DEFAULT_SLOPE_EXCEEDED_RELUCTANCE = 1;

  private static final int DEFAULT_STAIRS_RELUCTANCE = 100;

  /**
   * It's very common for elevators in OSM to have unknown wheelchair accessibility since they are
   * assumed to be so for that reason they only have a small default penalty for unknown
   * accessibility
   */
  private static final AccessibilityPreferences DEFAULT_ELEVATOR_PREFERENCES = ofCost(20, 3600);

  public static final AccessibilityPreferences DEFAULT_COSTS = ofCost(600, 3600);

  public static final WheelchairPreferences DEFAULT = new WheelchairPreferences(
    AccessibilityPreferences.ofOnlyAccessible(),
    AccessibilityPreferences.ofOnlyAccessible(),
    DEFAULT_ELEVATOR_PREFERENCES,
    DEFAULT_INACCESSIBLE_STREET_RELUCTANCE,
    DEFAULT_MAX_SLOPE,
    DEFAULT_SLOPE_EXCEEDED_RELUCTANCE,
    DEFAULT_STAIRS_RELUCTANCE
  );
```

The constructor parameter order fixes which `ofOnlyAccessible()` is which
(`WheelchairPreferences.java:60-76`):

```java
  private WheelchairPreferences(
    AccessibilityPreferences trip,
    AccessibilityPreferences stop,
    AccessibilityPreferences elevator,
    double inaccessibleStreetReluctance,
    double maxSlope,
    double slopeExceededReluctance,
    double stairsReluctance
  ) {
    this.trip = Objects.requireNonNull(trip);
    this.stop = Objects.requireNonNull(stop);
    this.elevator = Objects.requireNonNull(elevator);
    this.inaccessibleStreetReluctance = Units.reluctance(inaccessibleStreetReluctance);
    this.maxSlope = Units.ratio(maxSlope);
    this.slopeExceededReluctance = Units.reluctance(slopeExceededReluctance);
    this.stairsReluctance = Units.reluctance(stairsReluctance);
  }
```

| Field | Default |
|---|---|
| `trip` | `ofOnlyAccessible()` — **hard block** |
| `stop` | `ofOnlyAccessible()` — **hard block** |
| `elevator` | `ofCost(20, 3600)` — penalise, never block |
| `inaccessibleStreetReluctance` | **25** |
| `maxSlope` | **0.083** (ADA ramp maximum) |
| `slopeExceededReluctance` | **1** |
| `stairsReluctance` | **100** |
| `DEFAULT_COSTS` (public constant) | `ofCost(600, 3600)` |

`DEFAULT_COSTS` is the fallback cost pair applied when a caller mutates `trip`/`stop` away from
`onlyAccessible` via the `Consumer` builders (`WheelchairPreferences.java:206, 226`);
`withElevator(Consumer)` falls back to `DEFAULT_ELEVATOR_PREFERENCES` instead
(`WheelchairPreferences.java:246`).

Note the striking consequence of the table: `ElevatorHopEdge` and `StreetTransitEntityLink` contain
*structurally identical* wheelchair gates, but because `stop` defaults to hard-block and `elevator`
to penalise, the same code shape produces opposite default behaviour.

#### `AccessibilityPreferences`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/api/request/preference/AccessibilityPreferences.java:16-60, 74-93`

```java
  /**
   * Set the unknown cost to a very high number, so in case it is used accidentally it
   * will not cause any harm.
   */
  private static final Cost NOT_SET = Cost.costOfSeconds(9_999_999);

  private static final AccessibilityPreferences DEFAULT_UNSET = new AccessibilityPreferences(
    false,
    NOT_SET,
    NOT_SET
  );
  private static final AccessibilityPreferences ONLY_CONSIDER_ACCESSIBLE =
    new AccessibilityPreferences(true, NOT_SET, NOT_SET);
```

```java
  /**
   * Create a feature which only considers wheelchair-accessible trips/stops.
   */
  public static AccessibilityPreferences ofOnlyAccessible() {
    return ONLY_CONSIDER_ACCESSIBLE;
  }

  /**
   * Create a feature which considers trips/stops that don't have an accessibility of POSSIBLE.
   */
  public static AccessibilityPreferences ofCost(int unknownCost, int inaccessibleCost) {
    return new AccessibilityPreferences(
      false,
      Cost.costOfSeconds(unknownCost),
      Cost.costOfSeconds(inaccessibleCost)
    );
  }
```

```java
  /**
   * Whether to include trips or stops which don't have a wheelchair accessibility of POSSIBLE
   */
  public boolean onlyConsiderAccessible() {
    return onlyConsiderAccessible;
  }

  /**
   * The extra cost to add when using a trip/stop which has an accessibility of UNKNOWN.
   */
  public int unknownCost() {
    return unknownCost.toSeconds();
  }

  /**
   * The extra cost to add when using a trip/stop which has an accessibility of NOT_POSSIBLE.
   */
  public int inaccessibleCost() {
    return inaccessibleCost.toSeconds();
  }
```

The two modes are mutually exclusive. `ofOnlyAccessible()` leaves both costs at the
**9 999 999 s** sentinel, so reading `unknownCost()` without first checking
`onlyConsiderAccessible()` would produce a near-infinite penalty. Every consumer in this document
checks the flag first.

#### `ElevatorPreferences`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/api/request/preference/ElevatorPreferences.java:18-37`

```java
  public static final ElevatorPreferences DEFAULT = new ElevatorPreferences();

  private final Cost boardCost;
  private final Duration boardSlack;
  private final Duration hopTime;
  private final double reluctance;

  private ElevatorPreferences() {
    this.boardCost = Cost.costOfSeconds(15);
    this.boardSlack = Duration.ofSeconds(90);
    this.hopTime = Duration.ofSeconds(20);
    this.reluctance = 2.0;
  }

  private ElevatorPreferences(Builder builder) {
    this.boardCost = builder.boardCost;
    this.boardSlack = builder.boardSlack;
    this.hopTime = builder.hopTime;
    this.reluctance = Units.reluctance(builder.reluctance);
  }
```

Exactly four fields: `boardCost` = **15**, `boardSlack` = **90 s**, `hopTime` = **20 s**,
`reluctance` = **2.0**. There is no separate `hopCost` and no `boardTime` — the board *duration* is
`boardSlack`, and the hop cost is derived from `reluctance × time`. Only `reluctance` is normalised
through `Units`.

#### `StreetPreferences`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/api/request/preference/StreetPreferences.java:29-56`

```java
  public static StreetPreferences DEFAULT = new StreetPreferences();
  private final double turnReluctance;
  private final DrivingDirection drivingDirection;
  private final ElevatorPreferences elevator;
  private final AccessEgressPreferences accessEgress;
  private final IntersectionTraversalModel intersectionTraversalModel;
  private final DurationForEnum<StreetMode> maxDirectDuration;
  private final Duration routingTimeout;

  private StreetPreferences() {
    this.turnReluctance = 1.0;
    this.drivingDirection = DrivingDirection.RIGHT;
    this.elevator = ElevatorPreferences.DEFAULT;
    this.accessEgress = AccessEgressPreferences.DEFAULT;
    this.intersectionTraversalModel = IntersectionTraversalModel.SIMPLE;
    this.maxDirectDuration = durationForStreetModeOf(ofHours(4));
    this.routingTimeout = Duration.ofSeconds(5);
  }
```

| Field | Default | Relevance |
|---|---|---|
| `turnReluctance` | **1.0** | `StreetEdge` only — pathways have no turn cost |
| `elevator` | `ElevatorPreferences.DEFAULT` | the `req.elevator()` the elevator edges read |
| `maxDirectDuration` | **4 h for every `StreetMode`** | §4.1 pre-check and §4.4 skip strategy |
| `routingTimeout` | **5 s** | A\* wall-clock abort |
| `intersectionTraversalModel` | `SIMPLE` | `StreetEdge` only |

The per-mode duration map is uniform (`StreetPreferences.java:231-233`):

```java
  private static DurationForEnum<StreetMode> durationForStreetModeOf(Duration defaultValue) {
    return DurationForEnum.of(StreetMode.class).withDefault(defaultValue).build();
  }
```

There is **no dominance-function preference** — the direct street search hardcodes it (§4.4).

### 3.5 The directional asymmetry

Recall from §2.5 that the reverse edge negates `stairCount` and `slope`. Combined with
`isStairs() { return steps > 0; }` and `Math.abs(...)` in two places, this produces a specific and
somewhat surprising set of behaviours for a bidirectional stairs pathway:

| Property | Forward (`steps = +40`) | Reverse (`steps = −40`) |
|---|---|---|
| `isStairs()` | **`true`** | **`false`** |
| non-wheelchair stairs reluctance (`×2.0`) | applied | **not applied** |
| wheelchair stairs reluctance (`×100`) | applied | **not applied** |
| time tier 3 (`0.4 × Math.abs(steps)`) | `0.4 × 40` | **`0.4 × 40`** (same — but unreachable, see below) |
| slope penalty (`Math.abs(slope)`) | applied | **applied identically** |
| `getSteps()` | `40` | `−40` |

So: **descending a staircase incurs no stairs reluctance, while ascending it does.** Whether this
models reality (descending is easier) or is an artefact of reusing sign as a direction marker, the
behaviour is unambiguous in the code.

Two caveats:

- Tier 3's `Math.abs(steps)` (line 105) is inside the `else if (isStairs())` branch, so it can only
  execute when `steps > 0`. The `abs` is therefore defensive and never actually negates anything on a
  reverse edge — a reverse stairs edge with zero time and zero distance falls all the way through to
  the flat `incrementWeight(1)` branch, charging **no time for descending a staircase**. In practice
  §2.6's distance fallback makes `distance > 0` almost always, so tier 2 applies and time is
  symmetric.
- `getSteps()` exposes the negative value; nothing in the itinerary mapping path consumes it.

The slope asymmetry is the opposite: because `computeWheelchairReluctance` applies `Math.abs` to the
edge slope (`StreetEdgeReluctanceCalculator.java:64`), a steep ramp is equally penalised in both
directions. Rolling *down* a 12 % ramp costs the same as rolling up it.

### 3.6 `Units` — normalisation of configured values

`/Users/ryanmahoney/Documents/OpenTripPlanner/utils/src/main/java/org/opentripplanner/utils/lang/Units.java` — the class is `@Deprecated` (line 22) with the note "Convert primitive types to
type-safe value objects. The need for this class should then go away."

```java
  /**
   * Reluctance of factor from zero(0) to positive infinitive.
   * Number of decimals used are: 2 for values less than 2.0, 1 for values less than 10.0, and
   * zero for values above 10.0.
   * <p>
   * Unit: Human cost per second of actual time (scalar)
   */
  public static double reluctance(double value) {
    return normalizedFactor(value, 0.0, Double.MAX_VALUE);
  }

  /**
   * Normalized factor in given range between {@param minValue} and {@param maxValue}.
   * Number of decimals used are:
   * <ul>
   *   <li>2 decimals for absolute value less than 2. Example: -1.99 and 0.01</li>
   *   <li>1 decimal for absolute value less than 10. Example: 2.0 and 9.9</li>
   *   <li>zero decimals for absolute values above 10.  Example: -10 and 10</li>
   * </ul>
   * <p>
   * Unit: scalar
   */
  public static double normalizedFactor(double value, double minValue, double maxValue) {
    DoubleUtils.requireInRange(value, minValue, maxValue);
    if (abs(value) < 2.0) {
      return DoubleUtils.roundTo2Decimals(value);
    }
    if (abs(value) < 10.0) {
      return DoubleUtils.roundTo1Decimal(value);
    }
    return DoubleUtils.roundToZeroDecimals(value);
  }
```
(`Units.java:30-61`)

```java
  /**
   * Sanity check and normalize of the speed:
   * <ol>
   *   <li>Less than 0.0 -> throw Illegal argument exception.</li>
   *   <li>[0.0 .. 0.1) -> round up to 0.1 - Avoid divide by zero</li>
   *   <li>[0.1 .. 2) -> round with 2 decimals</li>
   *   <li>[2 .. 10) -> round with 1 decimal</li>
   *   <li>[10 .. 1 mach(340 m/s^2)) -> round with zero decimals</li>
   *   <li>Greater than 1 Mach(speed of sound) -> throw Illegal argument exception</li>
   * </ol>
   *
   * <p>
   * Unit: meters per second (m/s)
   */
  public static double speed(double metersPerSecond) {
    if (metersPerSecond < 0.0) {
      throw new IllegalArgumentException(
        "Negative speed not expected: " + metersPerSecond + " m/s"
      );
    }
    if (metersPerSecond < 0.1) {
      return 0.1;
    }
    if (metersPerSecond < 2.0) {
      return DoubleUtils.roundTo2Decimals(metersPerSecond);
    }
    if (metersPerSecond < 10.0) {
      return DoubleUtils.roundTo1Decimal(metersPerSecond);
    }
    if (metersPerSecond > ONE_MACH) {
      throw new IllegalArgumentException(
        "Are you flying in supersonic speed: " + metersPerSecond + " m/s"
      );
    }
    return DoubleUtils.roundToZeroDecimals(metersPerSecond);
  }
```
(`Units.java:83-118`, with `ONE_MACH = 340.0` at line 25)

```java
  /**
   * A number between 0.000 and 1.000 (0% - 100%) - theoretical values above 1 can happen,
   * but is not allowed here - use {@link #reluctance(double)} instead.
   * <p>
   * Unit: scalar
   */
  public static double ratio(double value) {
    return DoubleUtils.requireInRange(DoubleUtils.roundTo3Decimals(value), 0.0, 1.0);
  }
```
(`Units.java:137-145`)

Summary of the rules:

| Method | Rule |
|---|---|
| `reluctance` / `normalizedFactor` | 2 dp if `\|v\| < 2`; 1 dp if `\|v\| < 10`; 0 dp otherwise |
| `speed` | `< 0` throws; `[0, 0.1)` → `0.1`; `[0.1, 2)` 2 dp; `[2, 10)` 1 dp; `[10, 340]` 0 dp; `> 340` throws |
| `ratio` | **3 dp**, then range-checked to `[0.0, 1.0]` |
| `duration(int)` | non-negative check only, no rounding |
| `acceleration` | `< 0` throws; `< 0.1` → `0.1`; else 1 dp |
| `count(int, int)` | range check `[0, maxValue]` |

Rounding mode
(`/Users/ryanmahoney/Documents/OpenTripPlanner/utils/src/main/java/org/opentripplanner/utils/lang/DoubleUtils.java:97-102`):

```java
  private static double roundToNDecimals(double value, int decimals) {
    if (Double.isNaN(value) || Double.isInfinite(value)) {
      return value;
    }
    return BigDecimal.valueOf(value).setScale(decimals, RoundingMode.HALF_UP).doubleValue();
  }
```

`BigDecimal.valueOf` + `RoundingMode.HALF_UP`; `NaN`/`Infinity` pass through unchanged.

**Which values pass through `Units`, and which do not.** This is the practically important part:

| Value | Normalised? | Where |
|---|---|---|
| `walk.speed` | `Units.speed` | `WalkPreferences.java:46`, `WalkRequest.java:41` |
| `walk.reluctance`, `stairsReluctance`, `stairsTimeFactor`, `safetyFactor` | `Units.reluctance` | `WalkPreferences.java:47-51` |
| `wheelchair.inaccessibleStreetReluctance`, `slopeExceededReluctance`, `stairsReluctance` | `Units.reluctance` | `WheelchairPreferences.java:72-75, 82-85` |
| `wheelchair.maxSlope` | **`Units.ratio` (3 dp)** | `WheelchairPreferences.java:73, 83` |
| `elevator.reluctance` | `Units.reluctance` | `ElevatorPreferences.java:36` |
| `elevator.boardCost`, `boardSlack`, `hopTime` | **not normalised** | `ElevatorPreferences.java:33-35` |
| `street.turnReluctance` | `Units.reluctance` | `StreetPreferences.java:49` |
| **pathway `traversal_time`, `length`, `stair_count`, `max_slope`** | **not normalised** | mapped raw, §1.3 |
| **pathway-derived `distance` (geometric fallback)** | **not normalised** | §2.6 |

The last two rows are the critical ones: **nothing in the pathway import path applies `Units`.** The
edge's `slope` is the raw feed value; only the *request's* `maxSlope` is rounded to 3 decimals. So
`Units` affects the threshold, not the measurement.

Note the constructors bypass normalisation too: the no-arg `WalkPreferences()`,
`ElevatorPreferences()` etc. assign literals directly (see §3.4), so the built-in defaults are exactly
the literals, not rounded versions of them.

#### Where bit-exactness actually comes from

`Units` is *not* what produces the reference numbers in `PathwayEdgeTest.shouldScaleCostWithMaxSlope`
(§5.1). Those come from plain IEEE-754 `double` arithmetic followed by an `(int)` truncation in the
assertion. Reproducing the exact chain for the `slope = 0.09 → 239` case, with the test's
configuration (`traversalTime = 60`, `wheelchairAccessible = true`, `walk.reluctance = 2.0`,
`wheelchair.maxSlope = 0.08`, `slopeExceededReluctance = 1`):

```
reluctance     = 1.0                            (edge is accessible)
reluctance    *= 2.0                        →  2.0
slopeExceededBy = 0.09 - 0.08               →  0.009999999999999995
reluctance    *= 1.0 + 100.0*0.00999…*1.0   →  3.999999999999999
weight         = 60.0 * 3.999999999999999   →  239.99999999999994
(int) weight                                →  239
```

Verified for every row of the test's `slopeCases`:

| `slope` | `slopeExceededBy` | reluctance | weight (double) | `(int)` | test expects |
|---|---|---|---|---|---|
| 0.07 | −0.01 (no penalty) | 2.0 | 120.0 | 120 | 120 |
| 0.08 | 0.0 (no penalty) | 2.0 | 120.0 | 120 | 120 |
| 0.09 | 0.009999999999999995 | 3.999999999999999 | 239.99999999999994 | **239** | 239 |
| 0.091 | 0.010999999999999996 | 4.199999999999999 | 251.99999999999994 | **251** | 251 |
| 0.0915 | 0.011499999999999996 | 4.299999999999999 | 257.99999999999994 | **257** | 257 |
| 0.11 | 0.030000000000000002 | 8.000000000000002 | 480.0 | 480 | 480 |

The exact-integer rows (0.07, 0.08, 0.11) and the one-below rows (0.09, 0.091, 0.0915) are both
consequences of binary floating-point representation of decimal slopes, **not** of any rounding
policy. Any implementation aiming for parity must perform the multiplications in the same order shown
in `computeWheelchairReluctance` (§3.2) with IEEE-754 doubles: `base → ×walkReluctance → ×stairs →
×slopeFactor`, then `time_seconds × reluctance`, then truncate only at the reporting boundary.

Note where truncation happens for real (not just in the test): the leg's generalized cost is
`(int) (lastState.getWeight() - firstState.getWeight())` (§4.5), so **truncation toward zero is
applied once, at leg level, to the weight delta** — never per edge.

---

## 4. Query resolution and search

### 4.1 `RoutingWorker` and the four searches

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/algorithm/RoutingWorker.java:101-181`

```java
  public RoutingResponse route() {
    OTPRequestTimeoutException.checkForTimeout();
    this.debugTimingAggregator.finishedPrecalculating();
    var result = RoutingResult.empty();

    try (var temporaryVerticesContainer = new TemporaryVerticesContainer()) {
      this.currentLinkingContext = createLinkingContext(temporaryVerticesContainer);

      if (OTPFeature.ParallelRouting.isOn()) {
        // TODO: This is not using {@link OtpRequestThreadFactory} which means we do not get
        //       log-trace-parameters-propagation and graceful timeout handling here.
        try {
          var r1 = CompletableFuture.supplyAsync(() -> routeDirectStreet());
          var r2 = CompletableFuture.supplyAsync(() -> routeDirectFlex());
          var r3 = CompletableFuture.supplyAsync(() -> routeTransit());
          var r4 = CompletableFuture.supplyAsync(() -> routeCarpooling());

          result.merge(r1.join(), r2.join(), r3.join(), r4.join());
        } catch (CompletionException e) {
          RoutingValidationException.unwrapAndRethrowCompletionException(e);
        }
      } else {
        result.merge(routeDirectStreet(), routeDirectFlex(), routeTransit(), routeCarpooling());
      }
    } catch (RoutingValidationException e) {
      result.merge(RoutingResult.failed(e.getRoutingErrors()));
    }
```

Four searches: **direct street**, **direct flex**, **transit**, **carpooling**. `ParallelRouting` is
off by default (`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/framework/application/OTPFeature.java:94`):

```java
  ParallelRouting(false, false, "Enable performing parts of the trip planning in parallel."),
```

so the sequential `merge(...)` at line 123 is the normal path.

**Linking happens exactly once, up front** (line 107) and is shared by all four searches. The
`TemporaryVerticesContainer` try-with-resources disposes the temporary vertices and edges on exit —
so a request's temporary graph modifications never outlive `route()`.

For an in-station walk query the other three searches are no-ops:

- **flex** — `routeDirectFlex()` returns immediately unless `OTPFeature.FlexRouting` is on
  (`RoutingWorker.java:267-270`);
- **carpooling** — likewise gated (`RoutingWorker.java:283-287`);
- **transit** — short-circuits inside `TransitRouter`
  (`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/algorithm/raptoradapter/router/TransitRouter.java:113-116`):

  ```java
  private TransitRouterResult route() {
    if (!request.journey().transit().enabled()) {
      return new TransitRouterResult(List.of(), null);
    }
  ```

  with `enabled()` defined as
  (`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/api/request/request/TransitRequest.java:115-117`):

  ```java
  public boolean enabled() {
    return filters.stream().noneMatch(ExcludeAllTransitFilter.class::isInstance);
  }
  ```

  The guard precedes access/egress computation, so no access/egress street searches run either.
  Note the *next* check would throw if the feed does not cover the request date
  (`TransitRouter.java:118-122`), so this ordering matters: a WALK-only query on a date outside the
  service period succeeds rather than erroring.

`routeDirectStreet()` (`RoutingWorker.java:228-265`) resolves the direct mode and delegates:

```java
  private RoutingResult routeDirectStreet() {
    // TODO: Add support for via search to the direct-street search and remove this.
    //       The direct search is used to prune away silly transit results and it
    //       would be nice to also support via as a feature in the direct-street
    //       search.
    if (request.isViaSearch()) {
      return RoutingResult.empty();
    }

    // If no direct mode is set, then we set one.
    // See {@link FilterTransitWhenDirectModeIsEmpty}
    var emptyDirectModeHandler = new FilterTransitWhenDirectModeIsEmpty(
      request.journey().direct().mode(),
      request.pageCursor() != null
    );
    var directBuilder = request.copyOf();

    directBuilder.withJourney(jb ->
      jb.withDirect(
        new StreetRequest(
          emptyDirectModeHandler.resolveDirectMode(),
          request.journey().direct().rentalDuration()
        )
      )
    );

    debugTimingAggregator.startedDirectStreetRouter();
    try {
      return RoutingResult.ok(
        DirectStreetRouter.route(serverContext, directBuilder.buildRequest(), linkingContext()),
        emptyDirectModeHandler.removeWalkAllTheWayResults()
      );
    } catch (RoutingValidationException e) {
      return RoutingResult.failed(e.getRoutingErrors());
    } finally {
      debugTimingAggregator.finishedDirectStreetRouter();
    }
  }
```

Two consequences worth noting for in-station planning:

- **A via search disables the direct street search entirely** (lines 233-235). An in-station route
  expressed as "entrance → intermediate point → platform" gets no direct-street itinerary.
- When `directMode` is `NOT_SET`, `FilterTransitWhenDirectModeIsEmpty` substitutes `WALK` and flags
  the results for removal
  (`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/algorithm/raptoradapter/router/FilterTransitWhenDirectModeIsEmpty.java:76-95`):

  ```java
  public StreetMode resolveDirectMode() {
    return directSearchNotSet() && !pageCursorExists ? StreetMode.WALK : originalDirectMode;
  }
  ...
  private boolean directSearchNotSet() {
    return originalDirectMode == StreetMode.NOT_SET;
  }
  ```

  So an in-station walk itinerary **survives only if the request explicitly sets
  `directMode = WALK`**. With `NOT_SET`, the walk search still runs (to prune transit results) but its
  itineraries are stripped by the filter chain.

Merging is plain concatenation
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/algorithm/RoutingResult.java:61-69`):

```java
  void merge(RoutingResult... others) {
    for (RoutingResult it : others) {
      addItineraries(it.itineraries);
      addErrors(it.errors);
      if (it.removeWalkAllTheWayResults) {
        this.removeWalkAllTheWayResults = true;
      }
    }
  }
```

then the filter chain runs (`RoutingWorker.java:136-152`):

```java
    // Filter itineraries
    {
      boolean removeWalkAllTheWayResultsFromDirectFlex =
        request.journey().direct().mode() == StreetMode.FLEXIBLE;

      ItineraryListFilterChain filterChain = RouteRequestToFilterChainMapper.createFilterChain(
        request,
        serverContext,
        earliestDepartureTimeUsed(),
        searchWindowUsed(),
        result.removeWalkAllTheWayResults() || removeWalkAllTheWayResultsFromDirectFlex,
        it -> pageCursorInput = it
      );

      result.transform(filterChain::filter);
      result.addErrors(filterChain.getRoutingErrors());
    }
```

Because the transit search returned `null` search params, `earliestDepartureTimeUsed()` and
`searchWindowUsed()` both return `null` (`RoutingWorker.java:204-226`).

### 4.2 `DirectStreetRouter` and the straight-line pre-check

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/algorithm/raptoradapter/router/street/DirectStreetRouter.java:30-115` — effectively the whole class:

```java
  public static List<Itinerary> route(
    OtpServerRequestContext serverContext,
    RouteRequest request,
    LinkingContext linkingContext
  ) {
    if (request.journey().direct().mode() == StreetMode.NOT_SET) {
      return Collections.emptyList();
    }
    OTPRequestTimeoutException.checkForTimeout();
    try {
      var maxCarSpeed = serverContext.streetLimitationParametersService().maxCarSpeed();
      if (!straightLineDistanceIsWithinLimit(request, maxCarSpeed, linkingContext)) {
        return Collections.emptyList();
      }

      // we could also get a persistent router-scoped GraphPathFinder but there's no setup cost here
      GraphPathFinder gpFinder = new GraphPathFinder(
        serverContext.traverseVisitor(),
        serverContext.listExtensionRequestContexts(request),
        maxCarSpeed
      );
      List<GraphPath<State, Edge, Vertex>> paths = gpFinder.graphPathFinderEntryPoint(
        request,
        linkingContext
      );

      // Convert the internal GraphPaths to itineraries
      final GraphPathToItineraryMapper graphPathToItineraryMapper = new GraphPathToItineraryMapper(
        new TransitServiceResolver(serverContext.transitService()),
        serverContext.transitService().getTimeZone(),
        serverContext.graph().streetNotesService,
        serverContext.streetDetailsService(),
        serverContext.graph().ellipsoidToGeoidDifference
      );
      List<Itinerary> response = graphPathToItineraryMapper.mapItineraries(paths, request);
      response = ItinerariesHelper.decorateItinerariesWithRequestData(
        response,
        request.journey().wheelchair(),
        request.preferences().wheelchair()
      );
      return response;
    } catch (PathNotFoundException e) {
      return Collections.emptyList();
    }
  }

  private static boolean straightLineDistanceIsWithinLimit(
    RouteRequest request,
    float maxCarSpeed,
    LinkingContext linkingContext
  ) {
    // TODO This currently only calculates the distances between the first fromVertex
    //      and the first toVertex
    double distance = SphericalDistanceLibrary.distance(
      linkingContext.findVertices(request.from()).iterator().next().getCoordinate(),
      linkingContext.findVertices(request.to()).iterator().next().getCoordinate()
    );
    return distance < calculateDistanceMaxLimit(request, maxCarSpeed);
  }

  /**
   * Calculates the maximum distance in meters based on the maxDirectStreetDuration and the
   * fastest mode available. This assumes that it is not possible to exceed the speed defined in the
   * RouteRequest.
   */
  private static double calculateDistanceMaxLimit(RouteRequest request, float maxCarSpeed) {
    var preferences = request.preferences();
    double distanceLimit;
    StreetMode mode = request.journey().direct().mode();

    double durationLimit = preferences.street().maxDirectDuration().valueOf(mode).toSeconds();

    if (mode.includesDriving()) {
      distanceLimit = durationLimit * maxCarSpeed;
    } else if (mode.includesBiking()) {
      distanceLimit = durationLimit * preferences.bike().speed();
    } else if (mode.includesScooter()) {
      distanceLimit = durationLimit * preferences.scooter().speed();
    } else if (mode.includesWalking()) {
      distanceLimit = durationLimit * preferences.walk().speed();
    } else {
      throw new IllegalStateException("Could not set max limit for StreetMode");
    }

    return distanceLimit;
  }
```

The pre-check rule:

```
distance = SphericalDistanceLibrary.distance(firstFromVertex, firstToVertex)   // accurate great-circle
limit    = street.maxDirectDuration().valueOf(mode).toSeconds() × modeSpeed
proceed  iff distance < limit                                                  // strict
```

For WALK at defaults: `limit = 14 400 s × 1.33 m/s = 19 152 m`. An in-station walk is never anywhere
near this, so the pre-check is effectively free for this use case — but note it uses the **accurate**
`distance`, not the approximate `fastDistance` the heuristic uses (§4.4).

Two robustness notes: the method takes only the *first* from- and to-vertex (acknowledged in the TODO
at lines 81-82), and both `.iterator().next()` calls are unguarded — safe only because
`LinkingContextFactory` already rejected empty vertex sets (§4.3). And `PathNotFoundException` is
swallowed at lines 71-73, so a walk query with no path yields an empty list, **not** a routing error.

### 4.3 Origin and destination resolution

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/linking/LinkingContextFactory.java:81-119`

```java
  public LinkingContext create(
    TemporaryVerticesContainer container,
    LinkingContextRequest request
  ) {
    var from = request.from();
    var fromVertices = getFromVertices(container, request);
    var fromStopVertices = getStopVertices(request.from());
    var to = request.to();
    var toVertices = getToVertices(container, request);
    var toStopVertices = getStopVertices(request.to());
    var visitViaLocationsWithCoordinates = request.viaLocationsWithCoordinates();
    var verticesForVisitViaLocationsWithCoordinates = getVerticesForViaLocationsWithCoordinates(
      container,
      request
    );
    checkIfVerticesFound(
      from,
      fromVertices,
      to,
      toVertices,
      visitViaLocationsWithCoordinates,
      verticesForVisitViaLocationsWithCoordinates
    );
    addAdjustedEdges(
      container,
      fromVertices,
      toVertices,
      visitViaLocationsWithCoordinates,
      verticesForVisitViaLocationsWithCoordinates
    );
    var verticesByLocation = getVerticesByLocation(
      from,
      fromVertices,
      to,
      toVertices,
      verticesForVisitViaLocationsWithCoordinates
    );
    return new LinkingContext(verticesByLocation, fromStopVertices, toStopVertices);
  }
```

#### Dispatch: stop id first, coordinate as fallback

`LinkingContextFactory.java:259-307`

```java
  /**
   * Gets a set of vertices corresponding to the location provided. It first tries to match one of
   * the stop or station types by id, and if not successful, it uses the coordinates if provided.
   */
  private Set<Vertex> getStreetVerticesForLocation(
    TemporaryVerticesContainer container,
    GenericLocation location,
    EnumSet<StreetMode> streetModes,
    LocationType type
  ) {
    if (!location.isSpecified()) {
      return Set.of();
    }

    // Differentiate between driving and non-driving, as driving is not available from transit stops
    List<TraverseMode> modes = streetModes
      .stream()
      .map(streetMode -> vertexCreationService.getTraverseModeForLinker(streetMode, type))
      .distinct()
      .toList();

    var results = new HashSet<Vertex>();
    if (location.stopId != null) {
      if (!modes.stream().allMatch(TraverseMode::isInCar)) {
        results.addAll(getStreetVerticesForStop(location));
      }
      if (modes.stream().anyMatch(TraverseMode::isInCar)) {
        // Ensure that there is a car routable vertex (that can originate from stop's coordinate).
        var carRoutableVertex = getCarRoutableStreetVertex(container, location, type);
        carRoutableVertex.ifPresent(results::add);
      }
    }

    // If no vertices found from stop ID lookup and coordinates are available, use coordinates as fallback
    if (results.isEmpty() && location.getCoordinate() != null) {
      // Connect a temporary vertex from coordinate to graph
      results.add(
        vertexCreationService.createVertexFromCoordinate(
          container,
          location.getCoordinate(),
          location.label,
          modes,
          type
        )
      );
    }

    return results;
  }
```

**Stop id wins; the coordinate is used only if the id resolves to nothing.** For WALK,
`getTraverseModeForLinker` returns `TraverseMode.WALK`
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/linking/internal/VertexCreationService.java:87-96`), so the walk branch is taken.

#### Stop-id path — three-step precedence

`LinkingContextFactory.java:309-328`

```java
  private Set<Vertex> getStreetVerticesForStop(GenericLocation location) {
    // check if there is a stop by the given id
    var stopVertex = graph.findStopVertex(location.stopId);
    if (stopVertex.isPresent()) {
      return Set.of(stopVertex.get());
    }

    // station centroids may be used instead of child stop vertices for stations
    var centroidVertex = graph.findStationCentroidVertex(location.stopId);
    if (centroidVertex.isPresent()) {
      return Set.of(centroidVertex.get());
    }

    // in the regular case you want to resolve a (multi-modal) station into its child stops
    var childVertices = findStopOrChildStopVertices(location.stopId);
    if (!childVertices.isEmpty()) {
      return childVertices.stream().map(Vertex.class::cast).collect(Collectors.toUnmodifiableSet());
    }
    return Set.of();
  }
```

1. **stop vertex** by exact id;
2. **station centroid vertex** by exact id (only exists if the station opted in, §2.3);
3. **child stops** of a station / multi-modal station / group-of-stations.

Step 3 (`LinkingContextFactory.java:458-464`):

```java
  private Set<TransitStopVertex> findStopOrChildStopVertices(FeedScopedId stopId) {
    return resolveSiteIds
      .apply(stopId)
      .stream()
      .flatMap(id -> graph.findStopVertex(id).stream())
      .collect(Collectors.toUnmodifiableSet());
  }
```

`resolveSiteIds` is wired to `transitService::findStopOrChildIds`
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/linking/configure/LinkingServiceModule.java:41-50`), which resolves through
`SiteRepository.findStopOrChildStops`
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/transit/service/SiteRepository.java:267-276`):

```java
  public Collection<StopLocation> findStopOrChildStops(FeedScopedId id) {
    StopLocationsGroup stops = getStopLocationsGroup(id);
    if (stops != null) {
      return stops.getChildStops();
    }

    // Single stop (regular transit and flex)
    StopLocation stop = getStopLocation(id);
    return stop == null ? List.of() : List.of(stop);
  }
```

`getStopLocation` matches regular stops, area stops and group stops (`SiteRepository.java:194`);
`getStopLocationsGroup` matches stations, multi-modal stations and groups-of-stations
(`SiteRepository.java:241`). **Neither consults `entrancesById`** (`SiteRepository.java:41`).

So addressing a **station** id yields the set of its child **platform** vertices — which is the
practical way to express "somewhere in this station" as a destination.

#### The `StreetIndex` limitation

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/graph/StreetIndex.java:35-43, 60-69, 152-166`

```java
  private final Map<FeedScopedId, TransitStopVertex> stopVertices;

  /**
   * This list contains transitStationVertices for the stations that are configured to route to centroid
   */
  private final Map<FeedScopedId, StationCentroidVertex> stationCentroidVertices;

  private final EdgeSpatialIndex edgeIndex;
  private final HashGridSpatialIndex<Vertex> vertexIndex;
```

```java
  Optional<TransitStopVertex> findStopVertex(FeedScopedId id) {
    return Optional.ofNullable(stopVertices.get(id));
  }

  Optional<StationCentroidVertex> findStationCentroidVertex(FeedScopedId id) {
    return Optional.ofNullable(stationCentroidVertices.get(id));
  }
```

```java
  private static Map<FeedScopedId, TransitStopVertex> indexStopIds(Graph graph) {
    var vertices = graph.getVerticesOfType(TransitStopVertex.class);
    var map = new HashMap<FeedScopedId, TransitStopVertex>();
    for (TransitStopVertex it : vertices) {
      map.put(it.getId(), it);
    }
    return Map.copyOf(map);
  }

  private static Map<FeedScopedId, StationCentroidVertex> indexStationCentroids(Graph graph) {
    return graph
      .getVerticesOfType(StationCentroidVertex.class)
      .stream()
      .collect(Collectors.toUnmodifiableMap(StationCentroidVertex::getId, v -> v));
  }
```

**Exactly two vertex types are indexed by `FeedScopedId`: `TransitStopVertex` and
`StationCentroidVertex`.** The third index, `vertexIndex`, is spatial (by envelope), not by id.

Therefore **an entrance id, pathway-node id or boarding-area id cannot be used as an origin or
destination.** Two independent reasons:

1. `TransitEntranceVertex`, `TransitPathwayNodeVertex` and `TransitBoardingAreaVertex` are *siblings*
   of `TransitStopVertex` under `StationElementVertex` (§2.2), and `Graph.getVerticesOfType` filters
   with `cls::isInstance`, so they never land in `stopVertices`.
2. `SiteRepository.findStopOrChildStops` never looks at `entrancesById`, so the child-stop fallback
   cannot reach them either.

The consequence for in-station planning is significant: **the natural query "route me from entrance
`E` to platform `P`" cannot be expressed by id.** It must be expressed either as
coordinate → platform id (which requires OSM street data to snap the coordinate — see below), or by
addressing the station and letting the search pick a child platform. A GTFS-only graph with a
complete pathway network is therefore *routable internally* but *not addressable* at its entrances.

#### Coordinate path — temporary vertex, `StreetEdge`-only snapping

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/linking/internal/VertexCreationService.java:47-78, 98-119`

```java
  public Vertex createVertexFromCoordinate(
    TemporaryVerticesContainer container,
    Coordinate coordinate,
    @Nullable String label,
    List<TraverseMode> modes,
    LocationType type
  ) {
    LOG.debug("Creating {} vertex for {}", type.description(), coordinate);

    I18NString name = label == null || label.isEmpty()
      ? new LocalizedString(type.translationKey())
      : new NonLocalizedString(label);

    var temporaryStreetLocation = new TemporaryStreetLocation(coordinate, name);

    var disposableEdgeCollection = vertexLinker.linkVertexForRequest(
      temporaryStreetLocation,
      new TraverseModeSet(modes),
      mapDirection(type),
      (vertex, streetVertex) -> createEdges((TemporaryStreetLocation) vertex, streetVertex, type)
    );
    container.addEdgeCollection(disposableEdgeCollection);

    if (
      temporaryStreetLocation.getIncoming().isEmpty() &&
      temporaryStreetLocation.getOutgoing().isEmpty()
    ) {
      LOG.warn("Couldn't link {}", coordinate);
    }

    return temporaryStreetLocation;
  }
```

```java
  private LinkingDirection mapDirection(LocationType type) {
    return switch (type) {
      case FROM -> LinkingDirection.INCOMING;
      case TO -> LinkingDirection.OUTGOING;
      case VISIT_VIA_LOCATION -> LinkingDirection.BIDIRECTIONAL;
    };
  }

  private List<Edge> createEdges(
    TemporaryStreetLocation location,
    StreetVertex streetVertex,
    LocationType type
  ) {
    return switch (type) {
      case FROM -> List.of(TemporaryFreeEdge.createTemporaryFreeEdge(location, streetVertex));
      case TO -> List.of(TemporaryFreeEdge.createTemporaryFreeEdge(streetVertex, location));
      case VISIT_VIA_LOCATION -> List.of(
        TemporaryFreeEdge.createTemporaryFreeEdge(location, streetVertex),
        TemporaryFreeEdge.createTemporaryFreeEdge(streetVertex, location)
      );
    };
  }
```

An origin gets one **outgoing** `TemporaryFreeEdge`, a destination one **incoming** one. A failure to
link is only a `LOG.warn` (lines 70-75) — the caller's disconnected check (below) turns it into an
error.

The snapping itself filters to `StreetEdge`
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/linking/VertexLinker.java:283-291`):

```java
    var candidateEdges = graph.findEdges(env, scope);
    List<DistanceTo<StreetEdge>> candidateDistanceToEdges = candidateEdges
      .stream()
      .filter(StreetEdge.class::isInstance)
      .map(StreetEdge.class::cast)
      .filter(e -> e.canTraverse(traverseModes) && e.isReachableFromGraph())
      .map(e -> new DistanceTo<>(e, distance(vertex, e, xscale)))
      .filter(ead -> ead.distanceDegreesLat < radiusDeg)
      .toList();
```

**A coordinate can never snap to a `PathwayEdge`, an elevator edge, or a transit link edge — only to a
`StreetEdge`.** With search radii (`VertexLinker.java:82-86`):

```java
  private static final double INITIAL_SEARCH_RADIUS_DEGREES =
    SphericalDistanceLibrary.metersToDegrees(100);
  private static final double MAX_SEARCH_RADIUS_DEGREES = SphericalDistanceLibrary.metersToDegrees(
    1000
  );
```

100 m first, then 1000 m for request-scope linking only (`VertexLinker.java:200-217`).

This is the second half of the addressability constraint: **a coordinate origin requires OSM street
data.** In a GTFS-only graph there are no `StreetEdge`s at all, so every coordinate-based location
fails to link. Combined with the id limitation above, the only way to address an in-station walk in a
GTFS-only graph is stop-id → stop-id (or station-id, expanding to child platforms).

#### The disconnected guard, and the transit exemption

`LinkingContextFactory.java:378-448`

```java
  private void checkIfVerticesFound(
    GenericLocation from,
    Set<Vertex> fromVertices,
    @Nullable GenericLocation to,
    Set<Vertex> toVertices,
    List<GenericLocation> visitViaLocationsWithCoordinates,
    Map<GenericLocation, Set<Vertex>> visitViaLocationVertices
  ) {
    List<RoutingError> routingErrors = new ArrayList<>();

    // check that vertices where found if from-location was specified
    if (isDisconnected(fromVertices, LocationType.FROM)) {
      routingErrors.add(
        new RoutingError(getRoutingErrorCodeForDisconnected(from), InputField.FROM_PLACE)
      );
    }

    // check that vertices where found if to-location was specified
    if (to != null && to.isSpecified() && isDisconnected(toVertices, LocationType.TO)) {
      routingErrors.add(
        new RoutingError(getRoutingErrorCodeForDisconnected(to), InputField.TO_PLACE)
      );
    }
    ...
    // if from and to share any vertices, the user is already at their destination, and the result
    // is a trivial path
    if (!Sets.intersection(fromVertices, toVertices).isEmpty()) {
      routingErrors.add(new RoutingError(RoutingErrorCode.WALKING_BETTER_THAN_TRANSIT, null));
    }

    if (!routingErrors.isEmpty()) {
      throw new RoutingValidationException(routingErrors);
    }
  }

  private static boolean isDisconnected(Set<Vertex> vertices, LocationType type) {
    // Not connected if linking was not attempted, and vertices were not specified in the request.
    if (vertices.isEmpty()) {
      return true;
    }

    Predicate<Vertex> isNotTransit = Predicate.not(TransitStopVertex.class::isInstance);
    Predicate<Vertex> hasNoIncoming = v -> v.getIncoming().isEmpty();
    Predicate<Vertex> hasNoOutgoing = v -> v.getOutgoing().isEmpty();

    // Not connected if linking did not create incoming/outgoing edges depending on the
    // location type.
    Predicate<Vertex> isNotConnected = switch (type) {
      case FROM -> isNotTransit.and(hasNoOutgoing);
      case TO -> isNotTransit.and(hasNoIncoming);
      case VISIT_VIA_LOCATION -> hasNoIncoming.or(hasNoOutgoing);
    };

    return vertices.stream().allMatch(isNotTransit.and(isNotConnected));
  }
```

**`TransitStopVertex` is explicitly exempt.** The outer `allMatch(isNotTransit.and(isNotConnected))`
means any `TransitStopVertex` in the set makes the whole set "connected", regardless of whether it has
any edges. This is precisely what lets a GTFS-only, unlinked stop serve as an origin — no street
network required.

Error-code selection (`LinkingContextFactory.java:450-456`):

```java
  private RoutingErrorCode getRoutingErrorCodeForDisconnected(GenericLocation location) {
    Coordinate coordinate = location.getCoordinate();
    GeometryFactory gf = GeometryUtils.getGeometryFactory();
    return coordinate != null && graph.getConvexHull().disjoint(gf.createPoint(coordinate))
      ? RoutingErrorCode.OUTSIDE_BOUNDS
      : RoutingErrorCode.LOCATION_NOT_FOUND;
  }
```

Note this is **not** an island-connectivity check: it only asserts the vertex acquired at least one
edge in the required direction. A vertex snapped onto a genuinely disconnected street island passes
and simply yields no path.

Also note the `WALKING_BETTER_THAN_TRANSIT` error when from and to share a vertex (lines 418-422) —
so "route from platform A to platform A" is rejected rather than returning a zero-length itinerary.

Finally, `addAdjustedEdges` (`LinkingContextFactory.java:213-257`) runs
`SameEdgeAdjuster.adjust(fromVertex, toVertex, graph)` for every from×to pair, which is what makes a
very short walk *along a single street edge* routable when both endpoints snapped to the same edge.
It has no pathway equivalent.

The result object the routers read (`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/linking/LinkingContext.java:52-54`):

```java
  public Set<Vertex> findVertices(GenericLocation location) {
    return verticesByLocation.getOrDefault(location, Set.of());
  }
```

keyed by the `GenericLocation` instance itself.

### 4.4 A\* configuration

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/impl/GraphPathFinder.java:80-120`

```java
  public List<GraphPath<State, Edge, Vertex>> getPaths(
    RouteRequest request,
    Set<Vertex> from,
    Set<Vertex> to
  ) {
    StreetPreferences preferences = request.preferences().street();

    StreetSearchBuilder aStar = StreetSearchBuilder.of()
      .withPreStartHook(OTPRequestTimeoutException::checkForTimeout)
      .withHeuristic(new EuclideanRemainingWeightHeuristic(maxCarSpeed))
      .withSkipEdgeStrategy(
        new DurationSkipEdgeStrategy(
          preferences.maxDirectDuration().valueOf(request.journey().direct().mode())
        )
      )
      // FORCING the dominance function to weight only
      .withDominanceFunction(new DominanceFunctions.MinimumWeight())
      .withRequest(request)
      .withStreetRequest(request.journey().direct())
      .withFrom(from)
      .withTo(to)
      .withExtensionRequestContexts(extensionRequestContexts);
```

Three configured strategies.

#### `EuclideanRemainingWeightHeuristic`

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/streetadapter/EuclideanRemainingWeightHeuristic.java:37-100`

```java
  // TODO This currently only uses the first toVertex. If there are multiple toVertices, it will
  //      not work correctly.
  public void initialize(
    StreetMode streetMode,
    Set<Vertex> toVertices,
    boolean arriveBy,
    RoutingPreferences preferences
  ) {
    Vertex target = toVertices.iterator().next();
    maxStreetSpeed = getStreetSpeedUpperBound(preferences, streetMode);
    walkingSpeed = preferences.walk().speed();
    this.arriveBy = arriveBy;

    if (target.getDegreeIn() == 1) {
      Edge edge = target.getIncoming().iterator().next();
      if (edge instanceof FreeEdge) {
        target = edge.getFromVertex();
      }
    }

    lat = target.getLat();
    lon = target.getLon();
  }

  /** @return The highest speed for all possible road-modes. */
  private double getStreetSpeedUpperBound(RoutingPreferences preferences, StreetMode streetMode) {
    // Assume carSpeed > bikeSpeed > walkSpeed
    if (streetMode.includesDriving()) {
      return maxCarSpeed;
    }
    if (streetMode.includesBiking()) {
      return preferences.bike().speed();
    }
    if (streetMode.includesScooter()) {
      return preferences.scooter().speed();
    }
    return preferences.walk().speed();
  }

  /**
   * On a non-transit trip, the remaining weight is simply distance / street speed.
   */
  @Override
  public double estimateRemainingWeight(State s) {
    Vertex sv = s.getVertex();
    double euclideanDistance = SphericalDistanceLibrary.fastDistance(
      sv.getLat(),
      sv.getLon(),
      lat,
      lon
    );

    // After parking or finishing the rental of a vehicle, you can't ever move faster than walking speed.
    boolean useWalkSpeed;
    if (arriveBy) {
      useWalkSpeed = s.getVehicleRentalState() == VehicleRentalState.BEFORE_RENTING;
    } else {
      useWalkSpeed =
        s.isVehicleParked() || s.getVehicleRentalState() == VehicleRentalState.HAVE_RENTED;
    }

    final double streetSpeed = useWalkSpeed ? walkingSpeed : maxStreetSpeed;
    return euclideanDistance / streetSpeed;
  }
```

```
h(s) = fastDistance(s.vertex, target) / streetSpeed         // seconds
```

- Uses **`fastDistance`**, the under-estimating equirectangular approximation (§2.6), not the accurate
  `distance` the router pre-check uses.
- For WALK, `streetSpeed = walk.speed()` = 1.33 m/s by default.
- **Admissibility.** Actual edge weight is `seconds × reluctance` with `reluctance ≥ 1` for every
  reachable pathway configuration (the minimum is `walk.reluctance` = 2.0 at defaults; even a
  hypothetical `walk.reluctance = 1.0` keeps it at 1). Since the heuristic returns bare seconds
  computed with an under-estimated distance and an upper-bound speed, it never over-estimates
  remaining weight. Admissible.
- **The heuristic gives no guidance across an elevator.** All three elevator edges connect vertices at
  the same coordinate (§2.7), so `fastDistance` is 0 across the whole triple and `h` is unchanged
  while 110 s and 236 weight accumulate. The same is true for any pathway whose endpoints share a
  coordinate. In-station search is therefore effectively **Dijkstra, not informed A\***: the heuristic
  contributes almost nothing inside a station, because station elements are metres apart at most and
  frequently coincident.
- The `FreeEdge` back-off at lines 50-55 unwinds a temporary destination vertex to its snapped street
  vertex so the target coordinate is the real street point.
- Only the *first* to-vertex is used (TODO at lines 37-38) — so with a station id expanding to several
  child platforms, the heuristic aims at an arbitrary one of them.

#### `DurationSkipEdgeStrategy`

`/Users/ryanmahoney/Documents/OpenTripPlanner/astar/src/main/java/org/opentripplanner/astar/strategy/DurationSkipEdgeStrategy.java:8-28`

```java
/**
 * Skips edges when the specified number of seconds has elapsed. This does not guarantee that we get
 * all relevant results up to the specified duration, as the only criterion we optimize on is
 * generalized cost.
 */
public class DurationSkipEdgeStrategy<
  State extends AStarState<State, Edge, ?>,
  Edge extends AStarEdge<State, Edge, ?>
>
  implements SkipEdgeStrategy<State, Edge> {

  private final double durationInSeconds;

  public DurationSkipEdgeStrategy(Duration duration) {
    this.durationInSeconds = duration.toSeconds();
  }

  @Override
  public boolean shouldSkipEdge(State current, Edge edge) {
    return current.getElapsedTimeSeconds() > durationInSeconds;
  }
```

The bound is the same `maxDirectDuration.valueOf(directMode)` used by the pre-check — 4 h by default,
irrelevant for in-station distances. Note it uses `getElapsedTimeSeconds()`, the ceiling-rounded
elapsed value (§3.0).

#### Dominance

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/main/java/org/opentripplanner/street/search/strategy/DominanceFunctions.java:122-129`

```java
  public static class MinimumWeight extends DominanceFunctions {

    /** Return true if the first state has lower weight than the second state. */
    @Override
    public boolean betterOrEqual(State a, State b) {
      return a.weight <= b.weight;
    }
  }
```

`GraphPathFinder` overrides the builder's default with `MinimumWeight`, carrying the in-code comment
`// FORCING the dominance function to weight only`. The default it displaces is `Pareto`
(`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/streetadapter/StreetSearchBuilder.java:115-116`):

```java
  protected DominanceFunction<State> createDefaultDominanceFunction() {
    return new DominanceFunctions.Pareto();
```

So the direct street search optimises **generalized cost only** — a faster-but-costlier in-station
route is discarded.

`MinimumWeight` is applied through `betterOrEqualAndComparable`
(`DominanceFunctions.java:32-111`), which first separates states onto incomparable planes by rental
state, rental network, vehicle-parked, car-pickup state, no-thru-area and no-drop-off-zone. **None of
these planes is relevant to walking inside a station**, so for a pure in-station walk the comparison
reduces to `a.weight <= b.weight` and each vertex retains exactly one state.

The vertex-revisit escape hatch (`DominanceFunctions.java:99-107`) is car-only:

```java
    if (
      a.backEdge != b.getBackEdge() &&
      (a.backEdge instanceof StreetEdge) &&
      a.getBackMode() != null &&
      a.getBackMode().isInCar() &&
      a.getRequest().isCloseToStartOrEnd(a.getVertex())
    ) {
      return false;
    }
```

so an in-station walk can never revisit a vertex.

#### Termination

`/Users/ryanmahoney/Documents/OpenTripPlanner/astar/src/main/java/org/opentripplanner/astar/AStar.java:187-231`

```java
  private void runSearch() {
    // execute the hook before the search begins so that it can be checked if the request
    // has already timed out.
    preSearchHook.run();
    long abortTime = DateUtils.absoluteTimeout(timeout);

    /* the core of the A* algorithm */
    while (!pq.empty()) {
      /*
       * Terminate based on timeout. We don't check the termination on every round, as it is
       * expensive to fetch the current time, compared to just running one more round.
       */
      if (timeout != null && nVisited % 100 == 0 && System.currentTimeMillis() > abortTime) {
        LOG.warn("Search timeout. origin={} target={}", fromVertices, toVertices);
        break;
      }
      ...
      if (!iterate()) {
        continue;
      }

      if (terminationStrategy != null) {
        if (terminationStrategy.shouldSearchTerminate(u)) {
          break;
        }
      }
      if (toVertices != null && toVertices.contains(u.getVertex()) && u.isFinal()) {
        targetAcceptedStates.add(u);

        // Break out of the search if we've found the requested number of paths.
        // Currently,  we can only find one path per search.
        LOG.debug("total vertices visited {}", nVisited);
        break;
      }
    }
  }
```

**A direct street search yields at most one path.** `GraphPathFinder` sets no termination strategy, so
the only exits are queue exhaustion, the 5 s `routingTimeout`, or reaching a target vertex with a final
state.

Edge relaxation applies the skip strategy before traversal and prunes on the heuristic
(`AStar.java:138-182`):

```java
    Collection<Edge> edges = arriveBy ? u_vertex.getIncoming() : u_vertex.getOutgoing();
    for (Edge edge : edges) {
      if (skipEdgeStrategy != null && skipEdgeStrategy.shouldSkipEdge(u, edge)) {
        continue;
      }
      ...
        double remaining_w = heuristic.estimateRemainingWeight(v);

        if (remaining_w < 0 || Double.isInfinite(remaining_w)) {
          continue;
        }
        double estimate = v.getWeight() + remaining_w;
```

`arriveBy` reverses which edge list is walked, so on a backwards search a pathway is traversed from
its `toVertex`. Because §2.5 creates the reverse edge as a separate `PathwayEdge` object, an
`arriveBy` search over a *unidirectional* pathway correctly walks it only in the permitted direction.

Post-processing in `GraphPathFinder.graphPathFinderEntryPoint` (`GraphPathFinder.java:136-181`)
removes any path that violates departure/arrival monotonicity — logging
`"A graph path leaves {} before the requested time {}. This implies a bug."` — and throws
`PathNotFoundException` if nothing survives.

### 4.5 Path → itinerary

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/algorithm/mapping/GraphPathToItineraryMapper.java:129-158, 372-423`

```java
  public Itinerary generateItinerary(GraphPath<State, Edge, Vertex> path, RouteRequest request) {
    List<Leg> legs = new ArrayList<>();
    WalkStep previousStep = null;
    for (List<State> legStates : sliceStates(path.states)) {
      if (OTPFeature.FlexRouting.isOn() && legStates.get(1).backEdge instanceof FlexTripEdge) {
        legs.add(generateFlexLeg(legStates));
        previousStep = null;
        continue;
      }
      StreetLeg leg = generateLeg(legStates, previousStep, request);
      legs.add(leg);
      ...
    }

    State lastState = path.states.getLast();
    var cost = Cost.costOfSeconds(lastState.weight);
    var builder = Itinerary.ofDirect(legs).withGeneralizedCost(cost);
```

```java
  private StreetLeg generateLeg(List<State> states, WalkStep previousStep, RouteRequest request) {
    List<Edge> edges = states
      .stream()
      // The first back edge is part of the previous leg, skip it
      .skip(1)
      // when linking an OSM boarding location, like a platform centroid, we create a link edge
      // so we can see it in the debug UI's traversal permission layer but we don't want to show the
      // link to the user so we remove it here
      .filter(e -> !(e.backEdge instanceof BoardingLocationToStopLink))
      .map(State::getBackEdge)
      .toList();

    State firstState = states.get(0);
    State lastState = states.get(states.size() - 1);

    double distanceMeters = edges.stream().mapToDouble(Edge::getDistanceMeters).sum();

    LineString geometry = GeometryUtils.concatenateLineStrings(edges, Edge::getGeometry);

    var statesToWalkStepsMapper = new StatesToWalkStepsMapper(
      states,
      previousStep,
      streetNotesService,
      streetDetailsService,
      siteResolver,
      ellipsoidToGeoidDifference
    );
    List<WalkStep> walkSteps = statesToWalkStepsMapper.generateWalkSteps();
    ...
    StreetLegBuilder leg = StreetLeg.of()
      .withMode(resolveMode(states))
      .withStartTime(startTimeState.getTime().atZone(timeZone))
      .withEndTime(lastState.getTime().atZone(timeZone))
      .withFrom(makePlace(firstState, request))
      .withTo(makePlace(lastState, request))
      .withDistanceMeters(distanceMeters)
      .withGeneralizedCost((int) (lastState.getWeight() - firstState.getWeight()))
      .withGeometry(geometry)
      .withElevationProfile(makeElevation(edges, firstState.getRequest().geoidElevation()))
      .withWalkSteps(walkSteps)
      .withRentedVehicle(firstState.isRentingVehicle())
      .withWalkingBike(false);
```

Aggregation rules:

| Leg field | Rule |
|---|---|
| `distanceMeters` | **plain sum of `Edge::getDistanceMeters`** over all back-edges except `BoardingLocationToStopLink` |
| `startTime` / `endTime` | first and last state absolute times, zoned |
| duration | derived from start/end, i.e. the sum of every edge's `incrementTimeInSeconds` |
| `generalizedCost` | **`(int) (lastWeight − firstWeight)`** — one truncation, at leg level |
| `geometry` | concatenation of every edge's geometry |
| `mode` | first non-null `currentMode()` after the first state, else `WALK` (`resolveMode`, lines 249-272) |

Pathway-specific consequences:

- Only `BoardingLocationToStopLink` is filtered out. **`PathwayEdge`, `ElevatorBoardEdge`,
  `ElevatorHopEdge` and `ElevatorAlightEdge` all contribute to the leg** — including their
  `getDistanceMeters()`.
- `PathwayEdge.getDistanceMeters()` is the `distance` from §2.6 — so a `createLowCostPathwayEdge`
  (boarding-area link) contributes `0`, and all three elevator edges contribute `0`
  (`ElevatorAlightEdge.getDistanceMeters()` returns `0` explicitly; `ElevatorBoardEdge` and
  `ElevatorHopEdge` inherit `Edge.getDistanceMeters()` = `0`). An itinerary that goes
  entrance → elevator → platform therefore reports **duration and cost but almost no distance**.
- **`sliceStates` never splits a pure walk.** It breaks legs only on parking, flex, rental and
  car-pickup transitions (`GraphPathToItineraryMapper.java:166-214`), so an entrance-to-platform walk
  through any number of pathways and elevators is **exactly one `StreetLeg`**.
- The trivial-case guard at lines 167-170 returns `List.of()` when every state has
  `getBackMode() == null`, and `mapItineraries` then drops the itinerary. Since `PathwayEdge` always
  sets `backMode = WALK` (§3.0) this does not affect pathway routes; it matters for paths made
  entirely of link/free edges (`StreetTransitEntityLink` sets `backMode` to `null` —
  `StreetTransitEntityLink.java:137`).

### 4.6 Walk steps

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/routing/algorithm/mapping/StatesToWalkStepsMapper.java:168-216`

```java
  private void processState(State backState, State forwardState) {
    Edge edge = forwardState.getBackEdge();

    boolean createdNewStep = false;
    if (edge instanceof FreeEdge) {
      return;
    } else if (edge instanceof StreetTransitEntranceLink link) {
      var direction = relativeDirectionForTransitLink(link);
      var entrance = entranceResolver.getEntrance(link.entrance());
      createAndSaveStep(backState, forwardState, link.getName(), direction, edge, entrance);
      return;
    }

    if (forwardState.getBackMode() == null) {
      return;
    }
    Geometry geom = edge.getGeometry();
    if (geom == null) {
      return;
    }

    // generate a step for getting off an elevator (all elevator narrative generation occurs
    // when alighting). We don't need to know what came before or will come after
    if (edge instanceof ElevatorAlightEdge elevatorAlightEdge) {
      createAndSaveElevatorWalkStep(backState, forwardState, elevatorAlightEdge);
      return;
    } else if (edge instanceof EscalatorEdge) {
      createAndSaveEscalatorWalkStep(backState, forwardState, edge, geom);
      return;
    } else if (edge instanceof StreetEdge streetEdge && streetEdge.isStairs()) {
      createAndSaveStairsWalkStep(backState, forwardState, edge, geom);
      return;
    } else if (backState.getVertex() instanceof StationEntranceVertex stationEntranceVertex) {
      createAndSaveStationEntranceWalkStep(backState, forwardState, stationEntranceVertex);
      return;
    } else if (edge instanceof PathwayEdge pwe && pwe.signpostedAs().isPresent()) {
      createAndSaveStep(
        backState,
        forwardState,
        pwe.signpostedAs().get(),
        FOLLOW_SIGNS,
        edge,
        null
      );
      return;
    }

    String streetName = edge.getName().toString();
    String streetNameNoParens = getNormalizedName(streetName);
```

The dispatch chain, in order, with the pathway-relevant arms highlighted:

| Order | Match | Outcome |
|---|---|---|
| 1 | `FreeEdge` | **no step** (silently skipped) |
| 2 | `StreetTransitEntranceLink` | step with the link's name + entrance metadata |
| 3 | `backMode == null` | **no step** |
| 4 | `getGeometry() == null` | **no step** — this is why `ElevatorHopEdge` is silent |
| 5 | `ElevatorAlightEdge` | step, `RelativeDirection.ELEVATOR` |
| 6 | `EscalatorEdge` | step, `CONTINUE` + escalator use (**OSM only**) |
| 7 | `StreetEdge` with `isStairs()` | step, `CONTINUE` + stairs use (**OSM only**) |
| 8 | back vertex is `StationEntranceVertex` | step, `ENTER_OR_EXIT_STATION` (**OSM only**) |
| 9 | **`PathwayEdge` with a signpost** | step, **`FOLLOW_SIGNS`**, name = signpost text |
| — | fallthrough | generic turn-by-turn street logic |

**Two critical asymmetries for pathways.**

First, **arm 9 fires only when `signpostedAs().isPresent()`.** An unsignposted pathway — which
includes every reverse edge of a pathway that set only `signposted_as`, and every implicit
boarding-area edge (§2.4) — falls through to the generic street logic at line 215, where
`edge.getName()` is `PathwayEdge.DEFAULT_NAME`:

```java
  public static final I18NString DEFAULT_NAME = new NonLocalizedString("pathway");
```
(`PathwayEdge.java:21`)

So an unsignposted pathway produces an ordinary turn-by-turn step whose direction text is the literal
string **`"pathway"`**, with a geometrically computed relative direction and `nameIsDerived() == true`.
Consecutive unsignposted pathways merge into a single step, because `continueOnSameStreet` sees the
same name (`StatesToWalkStepsMapper.java:223-230`).

Second, **a GTFS `STAIRS` pathway gets no stairs treatment.** Arm 7 matches `StreetEdge` only, so a
pathway with `pathway_mode=2` and `stair_count=40` produces either a `FOLLOW_SIGNS` step or a
`"pathway"` step — never a step with `StairsUse` vertical-transportation metadata. Likewise arm 6
never fires for a GTFS `ESCALATOR` pathway (§2.5).

`createAndSaveStep` — the shared builder for arms 2 and 9
(`StatesToWalkStepsMapper.java:641-662`):

```java
  private void createAndSaveStep(
    State backState,
    State forwardState,
    I18NString name,
    RelativeDirection direction,
    Edge edge,
    @Nullable Entrance entrance
  ) {
    addStep(
      createWalkStep(forwardState, backState)
        .withDirectionText(name)
        .withNameIsDerived(false)
        .withDirections(lastAngle, DirectionUtils.getFirstAngle(edge.getGeometry()), false)
        .withRelativeDirection(direction)
        .withEntrance(entrance)
        .addDistance(edge.getDistanceMeters())
    );

    lastAngle = DirectionUtils.getLastAngle(edge.getGeometry());
    distance = edge.getDistanceMeters();
    current.addEdge(edge);
  }
```

Note the ordering: `withDirections(...)` computes a geometric relative direction, then
`withRelativeDirection(direction)` **overwrites it** with `FOLLOW_SIGNS`. `withNameIsDerived(false)` is
hardcoded. Distance comes solely from `addDistance(edge.getDistanceMeters())` here — the generic
accumulation block at lines 318-324 is skipped by the early `return`.

Because `PathwayEdge.getGeometry()` is a straight line between the endpoints (§3.1), the angles are
the from→to bearing — and for coincident endpoints the line string is degenerate, so the computed
bearing is meaningless (but discarded anyway for arm 9).

`createAndSaveElevatorWalkStep` (`StatesToWalkStepsMapper.java:565-578`):

```java
  private void createAndSaveElevatorWalkStep(
    State backState,
    State forwardState,
    ElevatorAlightEdge elevatorAlightEdge
  ) {
    // don't care what came before or comes after
    addStep(
      createWalkStep(forwardState, backState)
        .withRelativeDirection(RelativeDirection.ELEVATOR)
        .withVerticalTransportationUse(
          verticalTransportationUseFactory.createElevatorUse(backState, elevatorAlightEdge)
        )
    );
  }
```

**No `addDistance` call at all** — unlike the stairs and escalator variants
(`StatesToWalkStepsMapper.java:580-616`) which do `.addDistance(edge.getDistanceMeters())`. An elevator
step reports zero distance. The `ElevatorUse` object is where the level names recorded in §2.7 surface.

Arm 5 precedes arm 9, so **an elevator modelled as a GTFS pathway always produces `ELEVATOR`, never
`FOLLOW_SIGNS`** — an elevator pathway's `signposted_as` text is therefore never shown. (It is also
never reachable, since elevator pathways produce no `PathwayEdge` at all — §2.7.)

Zag/U-turn merging is guarded (`StatesToWalkStepsMapper.java:400-407`):

```java
  private boolean canZagBeRemoved(WalkStepBuilder walkStepBuilder) {
    return (
      !walkStepBuilder.hasEntrance() &&
      !(walkStepBuilder.verticalTransportationUse() instanceof ElevatorUse) &&
      !(walkStepBuilder.verticalTransportationUse() instanceof EscalatorUse) &&
      !(walkStepBuilder.verticalTransportationUse() instanceof StairsUse)
    );
  }
```

Entrance, elevator, escalator and stairs steps are protected. **A `FOLLOW_SIGNS` pathway step has
neither an entrance nor a vertical-transportation use, so it is eligible for zag removal** — a short
signposted pathway between two direction changes can be silently merged away.

Finally, the name normaliser guards explicitly for pathways
(`StatesToWalkStepsMapper.java:100-110`):

```java
  public static String getNormalizedName(String streetName) {
    if (streetName == null) {
      // Avoid null reference exceptions with pathways which don't have names
      return null;
    }
```

`RelativeDirection` values used above are declared at
`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/main/java/org/opentripplanner/model/plan/walkstep/RelativeDirection.java` — `ELEVATOR` at line 19,
`ENTER_OR_EXIT_STATION` at line 30, `FOLLOW_SIGNS` at line 31.

### 4.7 End-to-end call chain

```
RoutingWorker.route()                                        RoutingWorker.java:101
  └ createLinkingContext → LinkingContextFactory.create       LinkingContextFactory.java:81
      ├ stopId  → findStopVertex / findStationCentroidVertex / child stops   :309
      │            (entrance / node / boarding-area ids UNRESOLVABLE)        StreetIndex.java:152
      └ coord   → VertexCreationService.createVertexFromCoordinate          :47
                    → VertexLinker.link — StreetEdge-only, 100 m → 1000 m   VertexLinker.java:283
      └ checkIfVerticesFound / isDisconnected (TransitStopVertex exempt)     :378 / :429
  ├ routeDirectStreet()                                       RoutingWorker.java:228
  │   └ DirectStreetRouter.route()                            DirectStreetRouter.java:30
  │       ├ straightLineDistanceIsWithinLimit (accurate distance)           :76
  │       ├ GraphPathFinder.graphPathFinderEntryPoint                       :125
  │       │   └ getPaths → StreetSearchBuilder → AStar.runSearch  AStar.java:187
  │       │        heuristic: fastDistance / walkSpeed        EuclideanRemainingWeightHeuristic:80
  │       │        skip:      elapsed > maxDirectDuration     DurationSkipEdgeStrategy:26
  │       │        dominance: MinimumWeight                   DominanceFunctions:122
  │       │        traverse:  PathwayEdge / Elevator{Board,Hop,Alight}Edge   §3
  │       └ GraphPathToItineraryMapper.mapItineraries         GraphPathToItineraryMapper.java:106
  │             └ StatesToWalkStepsMapper.processState        StatesToWalkStepsMapper.java:168
  ├ routeDirectFlex()   — no-op unless OTPFeature.FlexRouting  RoutingWorker.java:267
  ├ routeTransit()      — returns empty when transit disabled  TransitRouter.java:114
  └ routeCarpooling()   — no-op unless the feature is on       RoutingWorker.java:283
  └ RouteRequestToFilterChainMapper.createFilterChain → filter RoutingWorker.java:141 / :150
```

---

## 5. Reference tests and fixtures

### 5.1 `PathwayEdgeTest`

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/test/java/org/opentripplanner/street/model/edge/PathwayEdgeTest.java`

The shared setup — note **`withSpeed(10)`**, a deliberately round non-default speed that makes the
arithmetic legible (lines 24-25, 178-203):

```java
  Vertex from = intersectionVertex(10, 10);
  Vertex to = intersectionVertex(10.001, 10.001);
```

```java
  private State assertThatEdgeIsTraversable(PathwayEdge edge) {
    return assertThatEdgeIsTraversable(edge, false);
  }

  private State assertThatEdgeIsTraversable(PathwayEdge edge, boolean wheelchair) {
    var req = StreetSearchRequest.of()
      .withWheelchairEnabled(wheelchair)
      .withWalk(b -> b.withSpeed(10).build())
      .withMode(StreetMode.WALK)
      .withWheelchair(b ->
        b
          .withStopOnlyAccessible()
          .withElevatorOnlyAccessible()
          .withInaccessibleStreetReluctance(25)
          .withMaxSlope(0.08)
          .withSlopeExceededReluctance(1)
          .withStairsReluctance(25)
          .build()
      );

    var afterTraversal = edge.traverse(new State(from, req.build()))[0];
    assertNotNull(afterTraversal);

    assertTrue(afterTraversal.getWeight() > 0);
    return afterTraversal;
  }
```

The test's wheelchair config deviates from defaults in one place: `stairsReluctance = 25` rather than
100. `walk.reluctance` is left at its default `2.0`, which is what makes the expected weights come out
as `time × 2 × …`.

The behaviour matrix (`PathwayEdgeTest.java:27-133`):

```java
  @Test
  void zeroLength() {
    // if elevators have a traversal time and distance of 0 we cannot interpolate the distance
    // from the vertices as they most likely have identical coordinates
    var edge = PathwayEdge.createPathwayEdge(
      from,
      to,
      new NonLocalizedString("pathway"),
      0,
      0,
      0,
      0,
      true
    );

    assertThatEdgeIsTraversable(edge);
  }

  @Test
  void zeroLengthWithSteps() {
    var edge = PathwayEdge.createPathwayEdge(
      from,
      to,
      new NonLocalizedString("pathway"),
      0,
      0,
      2,
      0,
      true
    );

    assertThatEdgeIsTraversable(edge);
  }

  @Test
  void traversalTime() {
    ... 60, 0, 0, 0, true ...
    var state = assertThatEdgeIsTraversable(edge);
    assertEquals(60, state.getElapsedTimeSeconds());
    assertEquals(120, state.getWeight());
  }

  @Test
  void traversalTimeOverridesLength() {
    ... 60, 1000, 0, 0, true ...
    assertEquals(1000, edge.getDistanceMeters());

    var state = assertThatEdgeIsTraversable(edge);
    assertEquals(60, state.getElapsedTimeSeconds());
    assertEquals(120, state.getWeight());
  }

  @Test
  void distance() {
    ... 0, 60, 0, 0, true ...
    var state = assertThatEdgeIsTraversable(edge);
    assertEquals(6, state.getElapsedTimeSeconds());
    assertEquals(12, state.getWeight());
  }

  @Test
  void wheelchair() {
    ... 0, 60, 0, 0, false ...
    var state = assertThatEdgeIsTraversable(edge, true);
    assertEquals(6, state.getElapsedTimeSeconds());
    assertEquals(300.0, state.getWeight());
  }
```

Each row decoded against §3.1 and §3.2:

| Test | inputs `(time, dist, steps, slope, accessible)` | expected time | expected weight | rule exercised |
|---|---|---|---|---|
| `zeroLength` | `(0, 0, 0, 0, true)` | — (only `weight > 0`) | `1` | tier 4 — flat `incrementWeight(1)`, no time |
| `zeroLengthWithSteps` | `(0, 0, 2, 0, true)` | — | — | tier 3 — `0.4 × 2 / 10` = 80 ms |
| `traversalTime` | `(60, 0, 0, 0, true)` | `60 s` | `120` | tier 1; `60 × 2.0` |
| `traversalTimeOverridesLength` | `(60, 1000, 0, 0, true)` | `60 s` | `120` | tier 1 beats tier 2; `getDistanceMeters()` still `1000` |
| `distance` | `(0, 60, 0, 0, true)` | `6 s` | `12` | tier 2 — `60/10 = 6 s`; `6 × 2.0` |
| `wheelchair` | `(0, 60, 0, 0, **false**)` | `6 s` | `300.0` | wheelchair inaccessible: `6 × 25 × 2.0` |

`wheelchair` is the cleanest confirmation that the wheelchair formula multiplies
`inaccessibleStreetReluctance` **by** `walk.reluctance`: `6 × (25 × 2.0) = 300`, not `6 × 25 = 150`.

Note `traversalTimeOverridesLength` is also the pin on §3.1's `getEffectiveWalkDistance()` contract's
sibling: the *reported* distance stays 1000 m even though the time came from `traversal_time`.

#### The slope table

`PathwayEdgeTest.java:135-176`

```java
  static Stream<Arguments> slopeCases() {
    return Stream.of(
      // no extra cost
      Arguments.of(0.07, 120),
      // no extra cost
      Arguments.of(0.08, 120),
      // 1 % above max
      Arguments.of(0.09, 239),
      // 1.1 % above the max slope, tiny extra cost
      Arguments.of(0.091, 251),
      // 1.15 % above the max slope, will incur larger cost
      Arguments.of(0.0915, 257),
      // 3 % above max slope, will incur very large cost
      Arguments.of(0.11, 480)
    );
  }

  /**
   * This makes sure that when you exceed the max slope in a wheelchair there isn't a hard cut-off
   * but rather the cost increases proportional to how much you go over the maximum.
   * <p>
   * In other words: 0.1 % over the limit only has a small cost but 2% over increases it
   * dramatically to the point where it's only used as a last resort.
   */
  @ParameterizedTest(name = "slope of {0} should lead to traversal costs of {1}")
  @MethodSource("slopeCases")
  void shouldScaleCostWithMaxSlope(double slope, long expectedCost) {
    var edge = PathwayEdge.createPathwayEdge(
      from,
      to,
      new NonLocalizedString("pathway"),
      60,
      100,
      0,
      slope,
      true
    );

    var state = assertThatEdgeIsTraversable(edge, true);
    assertEquals(60, state.getElapsedTimeSeconds());
    assertEquals(expectedCost, (int) state.getWeight());
  }
```

This is the reference table for bit-exact cost parity. The full derivation, including why `0.09`
produces `239` rather than `240`, is in §3.6. The essential points:

- `traversalTime = 60` and `length = 100` are both set, and tier 1 wins — time is always 60 s.
- `maxSlope = 0.08` (test config), so the excess is `|slope| − 0.08`.
- The assertion truncates with `(int)`, and three of the six rows land one below the "obvious"
  integer purely because of IEEE-754 decimal representation.
- The JavaDoc states the design intent explicitly: no hard cut-off, cost proportional to excess.

#### `SignpostedAs` nested tests

`PathwayEdgeTest.java:205-233`

```java
  @Nested
  class SignpostedAs {

    @Test
    void signpostedAs() {
      var sign = I18NString.of("sign");
      var edge = pathwayEdge(sign);
      assertEquals(Optional.of(sign), edge.signpostedAs());
      assertEquals(sign, edge.getName());
    }

    @Test
    void nullSignpostedAs() {
      var edge = pathwayEdge(null);
      assertEquals(Optional.empty(), edge.signpostedAs());
      assertEquals(PathwayEdge.DEFAULT_NAME, edge.getName());
    }

    @Test
    void emptySignpostedAs() {
      var edge = PathwayEdge.createLowCostPathwayEdge(from, to, true);
      assertEquals(Optional.empty(), edge.signpostedAs());
      assertEquals(PathwayEdge.DEFAULT_NAME, edge.getName());
    }

    private PathwayEdge pathwayEdge(I18NString sign) {
      return PathwayEdge.createPathwayEdge(from, to, sign, 60, 100, 0, 0, false);
    }
  }
```

Pins the three-way contract from §3.1 / §4.6: a signpost surfaces as both `signpostedAs()` and
`getName()`; its absence yields `Optional.empty()` plus the `"pathway"` default name; and
`createLowCostPathwayEdge` always falls in the second category.

### 5.2 `ElevatorHopEdgeTest`

`/Users/ryanmahoney/Documents/OpenTripPlanner/street/src/test/java/org/opentripplanner/street/model/edge/ElevatorHopEdgeTest.java`

The hard-block cases (lines 27-51):

```java
  static Stream<Arguments> noTraverse() {
    return Stream.of(Accessibility.NO_INFORMATION, Accessibility.NOT_POSSIBLE).map(Arguments::of);
  }

  @ParameterizedTest(name = "{0} should be allowed to traverse when requesting onlyAccessible")
  @MethodSource("noTraverse")
  void shouldNotTraverse(Accessibility wheelchair) {
    var req = StreetSearchRequest.of();
    var feature = AccessibilityRequest.ofOnlyAccessible();
    req
      .withWheelchairEnabled(true)
      .withWheelchair(b ->
        b
          .withStop(feature)
          .withElevator(feature)
          .withInaccessibleStreetReluctance(25)
          .withMaxSlope(0.5)
          .withSlopeExceededReluctance(10)
          .withStairsReluctance(25)
          .build()
      );

    var result = traverse(wheelchair, 1, -1, req.build());
    assertTrue(State.isEmpty(result));
  }
```

Confirms `onlyConsiderAccessible` blocks **both** `NO_INFORMATION` and `NOT_POSSIBLE` — the rule from
§3.3.

The cost matrix (lines 53-91):

```java
  static Stream<Arguments> all() {
    return Stream.of(
      // no extra cost from accessibility
      Arguments.of(Accessibility.POSSIBLE, 1, -1, Duration.ofSeconds(20), 2.0, true, 40, 20),
      Arguments.of(Accessibility.POSSIBLE, 1, -1, Duration.ofSeconds(20), 2.0, false, 40, 20),
      // low extra cost from accessibility
      Arguments.of(Accessibility.NO_INFORMATION, 1, -1, Duration.ofSeconds(20), 2.0, true, 60, 20),
      Arguments.of(Accessibility.NO_INFORMATION, 1, -1, Duration.ofSeconds(20), 2.0, false, 40, 20),
      // high extra cost from accessibility
      Arguments.of(Accessibility.NOT_POSSIBLE, 1, -1, Duration.ofSeconds(20), 2.0, true, 3640, 20),
      Arguments.of(Accessibility.NOT_POSSIBLE, 1, -1, Duration.ofSeconds(20), 2.0, false, 40, 20),
      // a couple of test cases with different reluctances and a set travel time
      Arguments.of(Accessibility.POSSIBLE, 5, -1, Duration.ofSeconds(30), 1.0, false, 150, 150),
      Arguments.of(Accessibility.POSSIBLE, 5, 25, Duration.ofSeconds(20), 3.0, false, 75, 25)
    );
  }

  @ParameterizedTest(name = "{0} should allowed to traverse with a cost of {1}")
  @MethodSource("all")
  void allowByDefault(
    Accessibility wheelchair,
    double levels,
    int travelTime,
    Duration hopTime,
    double reluctance,
    boolean wheelchairEnabled,
    double expectedCost,
    int expectedDuration
  ) {
    var req = StreetSearchRequest.of()
      .withElevator(elevator -> elevator.withHopTime(hopTime).withReluctance(reluctance))
      .withWheelchairEnabled(wheelchairEnabled)
      .build();
    var result = traverse(wheelchair, levels, travelTime, req)[0];

    assertNotNull(result);
    assertEquals(expectedCost, result.weight);
    assertEquals(expectedDuration, result.getTimeDeltaSeconds());
  }
```

Decoded — the last two rows are the interesting ones:

| accessibility | levels | travelTime | hopTime | reluctance | wc? | cost | duration | rule |
|---|---|---|---|---|---|---|---|---|
| `POSSIBLE` | 1 | −1 | 20 s | 2.0 | yes | 40 | 20 | `2.0 × (20 × 1)` |
| `POSSIBLE` | 1 | −1 | 20 s | 2.0 | no | 40 | 20 | wheelchair block skipped |
| `NO_INFORMATION` | 1 | −1 | 20 s | 2.0 | yes | **60** | 20 | `40 + unknownCost(20)` |
| `NO_INFORMATION` | 1 | −1 | 20 s | 2.0 | **no** | **40** | 20 | penalty only when wheelchair enabled |
| `NOT_POSSIBLE` | 1 | −1 | 20 s | 2.0 | yes | **3640** | 20 | `40 + inaccessibleCost(3600)` |
| `NOT_POSSIBLE` | 1 | −1 | 20 s | 2.0 | no | 40 | 20 | — |
| `POSSIBLE` | **5** | −1 | 30 s | 1.0 | no | **150** | **150** | `hopTime × levels` = `30 × 5` |
| `POSSIBLE` | 5 | **25** | 20 s | 3.0 | no | **75** | **25** | `travelTime` wins over `hopTime × levels` |

The final row is the definitive pin on the `travelTime > 0` precedence: `levels = 5` and
`hopTime = 20` would give 100 s, but the explicit `travelTime = 25` overrides both, and cost is
`3.0 × 25 = 75`.

And the millisecond-level traversal check (lines 93-106):

```java
  @Test
  void testTraversal() {
    var edge = ElevatorHopEdge.createElevatorHopEdge(
      from,
      to,
      StreetTraversalPermission.ALL,
      null,
      2,
      62
    );
    var req = StreetSearchRequest.of().withMode(StreetMode.WALK);
    var res = edge.traverse(new State(from, req.build()))[0];
    assertEquals(62_000, res.getTimeDeltaMilliseconds());
  }
```

Note the `null` accessibility argument — permitted because the field is not null-checked, and harmless
because the wheelchair block is skipped when `wheelchairEnabled()` is false.

### 5.3 `GraphRoutingTest` builders

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/test/java/org/opentripplanner/routing/algorithm/GraphRoutingTest.java`

The pathway builder (lines 342-355):

```java
    public PathwayEdge pathway(Vertex from, Vertex to, int time, int length) {
      return PathwayEdge.createPathwayEdge(
        from,
        to,
        new NonLocalizedString(
          String.format("%s%s pathway", from.getDefaultName(), to.getDefaultName())
        ),
        time,
        length,
        0,
        0,
        false
      );
    }
```

Note the fixture defaults: **always signposted** (auto-generated `"AB pathway"` name), always
`steps = 0`, `slope = 0`, and **`wheelchairAccessible = false`**. Tests built on this helper therefore
always take the `FOLLOW_SIGNS` walk-step arm (§4.6) and, under a wheelchair request, always pay the
inaccessible-street reluctance.

The elevator builder (lines 203-231) shows the canonical multi-level shaft shape, which is what OSM
elevators produce and GTFS pathways do **not** (§2.7):

```java
    public List<ElevatorEdge> elevator(StreetTraversalPermission permission, Vertex... vertices) {
      List<ElevatorEdge> edges = new ArrayList<>();
      List<ElevatorHopVertex> onboardVertices = new ArrayList<>();

      for (int i = 0; i < vertices.length; i++) {
        Vertex v = vertices[i];

        var onboard = vertexFactory.elevator(v, v.getLabelString() + "_" + i);

        edges.add(ElevatorBoardEdge.createElevatorBoardEdge(v, onboard));
        edges.add(ElevatorAlightEdge.createElevatorAlightEdge(onboard, v));

        onboardVertices.add(onboard);
      }

      for (int i = 1; i < onboardVertices.size(); i++) {
        var from = onboardVertices.get(i - 1);
        var to = onboardVertices.get(i);

        edges.add(
          ElevatorHopEdge.createElevatorHopEdge(from, to, permission, Accessibility.POSSIBLE)
        );
        edges.add(
          ElevatorHopEdge.createElevatorHopEdge(to, from, permission, Accessibility.POSSIBLE)
        );
      }

      return edges;
    }
```

Here one shaft serves N levels with N hop vertices chained by 2(N−1) hop edges — one board/alight pair
per level. Contrast §2.7, where each GTFS pathway gets its **own** pair of hop vertices and there is no
chaining.

The entrance builder (lines 292-299) is notable for what it does **not** do:

```java
    public TransitEntranceVertex entrance(String id, double latitude, double longitude) {
      return new TransitEntranceVertex(
        id(id),
        new WgsCoordinate(latitude, longitude),
        I18NString.of(id),
        Accessibility.NO_INFORMATION
      );
    }
```

It bypasses `vertexFactory`, so the vertex is not added to the graph, and it hardcodes
`NO_INFORMATION` — which under default `wheelchair.stop = ofOnlyAccessible()` would hard-block the
entrance link (§3.2).

### 5.4 The test fixture feed

`/Users/ryanmahoney/Documents/OpenTripPlanner/application/src/test/resources/gtfs/simple/`

This is the **only** `pathways.txt` in the entire repository — verified by exhaustive find. Contents:

```
pathway_id,from_stop_id,to_stop_id,traversal_time,wheelchair_traversal_time,pathway_mode,is_bidirectional
pathways_1_1,entrance_a,A,34,68,1,0
pathways_1_2,A,entrance_a,34,68,1,0
pathways_2,entrance_b,B,10,20,1,1
```

and the relevant `stops.txt` rows:

```
stop_id,stop_name,stop_lat,stop_lon,wheelchair_boarding,location_type,parent_station
station,station,40,-73.00,1,1,
entrance_b,entrance to b,40.011,-73.011,0,2,
entrance_a,entrance to a,40.001,-73.001,0,2,station
A,A,40,-73.00,1,0,station
B,B,40,-73.01,1,0,
...
```

What the fixture exercises:

- **Two ways to express bidirectionality.** `pathways_1_1` / `pathways_1_2` are an explicit
  one-directional pair (`is_bidirectional = 0` on both), while `pathways_2` uses
  `is_bidirectional = 1`. The first form produces two independent `PathwayEdge` objects with
  independent `stair_count`/`slope`; the second produces the sign-negated reverse edge of §2.5. Both
  yield a traversable graph in both directions, but with different asymmetry semantics.
- **`wheelchair_traversal_time` is present and ignored** (§1.6): 68 s and 20 s appear in the file and
  nowhere in OTP's behaviour.
- **`pathway_mode = 1` (`WALKWAY`) throughout** — so `isPathwayModeWheelchairAccessible()` is `true`
  for all three, despite both entrances having `wheelchair_boarding = 0`. This is the mode-vs-endpoint
  divergence of §1.11.
- **Both entrances have `wheelchair_boarding = 0`** → `Accessibility.NO_INFORMATION` on the
  `TransitEntranceVertex` → under default `wheelchair.stop = ofOnlyAccessible()`, the
  `StreetTransitEntranceLink` **hard-blocks** wheelchair queries (§3.2), even though the pathways
  themselves are accessible.
- **`entrance_b` has no `parent_station`.** It is an orphan entrance whose pathway goes to `B`, which
  also has no parent. So the fixture covers the case where pathways connect elements outside any
  station.
- **`A` shares its coordinate with `station`** (both `40, -73.00`). Since `entrance_a` is at
  `40.001, -73.001`, the `pathways_1_*` edges have a real geometric distance — but the fixture always
  sets `traversal_time`, so tier 1 applies and the distance is used only for reporting (§4.5).
- **No `levels.txt`.** The fixture has no level data at all, so §2.7's `findStopLevel` returns `null`
  for every element and no elevator-level arithmetic is covered by it.
- **No `pathway_mode = 5`.** No elevator pathway exists in any fixture, so the entire
  `createElevatorEdgesAndAddThemToGraph` path (§2.7) — including the `findStopLevel` quirk and the
  hardcoded `Accessibility.POSSIBLE` — has **no GTFS-level integration test coverage**. Elevator
  behaviour is covered only by the unit tests of §5.2 and the programmatic builder of §5.3.
- **No `location_type = 3` or `4` rows.** Pathway nodes and boarding areas — and therefore the implicit
  boarding-area edges of §2.4 — likewise have no fixture coverage.
- **No `signposted_as` / `reversed_signposted_as`.** The `FOLLOW_SIGNS` walk-step arm (§4.6) is
  therefore not exercised from a GTFS feed; only from `GraphRoutingTest.pathway()` (§5.3) and
  `PathwayEdgeTest` (§5.1).

### 5.5 Related tests

| Test | Path | Covers |
|---|---|---|
| `PathwayMapperTest` | `application/src/test/java/org/opentripplanner/gtfs/mapping/PathwayMapperTest.java` | mode mapping, unset-field defaults, identity caching (§1.3) |
| `PathwayNodeMapperTest` | `.../gtfs/mapping/PathwayNodeMapperTest.java` | node field mapping |
| `PathwayTest` | `.../transit/model/site/PathwayTest.java` | domain-object contract |
| `PathwayNodeTest` | `.../transit/model/site/PathwayNodeTest.java` | domain-object contract |
| `DefaultTransitDataImportTest` | `.../model/impl/DefaultTransitDataImportTest.java` | pathway collection plumbing |
| `StatesToWalkStepsMapperTest` | `.../routing/algorithm/mapping/StatesToWalkStepsMapperTest.java` | walk-step generation (§4.6) |
| `BikeWalkingTest` | `.../street/integration/BikeWalkingTest.java` | pathway traversal while walking a bicycle (§3.0) |
| `PathwayEdgeTest` | `street/src/test/java/org/opentripplanner/street/model/edge/PathwayEdgeTest.java` | the full cost model (§5.1) |
| `ElevatorHopEdgeTest` | `street/src/test/.../ElevatorHopEdgeTest.java` | elevator cost and gating (§5.2) |

### 5.6 `doc/user/In-Station-Navigation.md`

`/Users/ryanmahoney/Documents/OpenTripPlanner/doc/user/In-Station-Navigation.md` states the intended
behaviour in prose. The two normative claims:

**Precedence** (lines 45-52, 63-70):

```
### GTFS pathways

If your GTFS input file contains [pathways](...)
this will override the OSM-generated instructions. It is therefore important that the pathways
contain as much precision as possible.

One advantage that pathways offer is the possibility to add information like "follow signs for X"
which OTP adds to the textual turn-by-turn instructions.
```

```
### Transfers

The above precedence rules of 

- GTFS pathways, if it exists
- then OSM data 

also apply when computing transfers from one stop to another.
```

The mechanism behind "pathways override OSM" is not a comparison at routing time — it is the
`hasPathways()` skip in `StreetLinkerModule` (§2.8). A stop with pathways is simply never linked to the
street network, so the OSM route into it does not exist. This also explains why a *boarding area alone*
(§2.4) suppresses OSM linking: it creates `PathwayEdge`s, and `hasPathways()` does not distinguish
explicit from implicit ones.

**Transfer time** (lines 87-99):

```
### Transfer time

The routing engine calculates the time to move from one stop to another by how long it thinks the
walking takes based on the navigation instructions outlined above. So, if OTP thinks that
it takes 5 minutes to walk from platform 1 to platform 8, then the routing algorithm will not suggest
a transit connection that departs less than 5 minutes after arriving at platform 1.

However, how fast the passenger is assumed to walk is controllable through the walk speed parameter.
This can be configured per installation or passed as an API call parameter.
```

Consistent with §3.1: walk speed affects tiers 2 and 3 but **not** tier 1. A pathway with an explicit
`traversal_time` is immune to the walk-speed parameter — a caveat the doc does not mention.

The doc also records the known data-quality failure modes (lines 105-109):

```
### Common data errors

- Stop coordinates not where passengers are expected to board
- All stops/platforms in a railway station having the same coordinates
- OSM platforms [not connected to the street network](...)
```

The second is exactly the degenerate case of §2.6: coincident coordinates make the geometric distance
fallback zero.

---

## 6. Behavioral contract checklist

Enumerated, each item independently testable. Section references point at the derivation.

### Import — field reading

1. `pathways.txt` fields read: `pathway_id`, `pathway_mode`, `from_stop_id`, `to_stop_id`,
   `signposted_as`, `reversed_signposted_as`, `is_bidirectional`, `traversal_time`, `length`,
   `stair_count`, `max_slope`. (§1.3)
2. `min_width` and `wheelchair_traversal_time` are read by the reader and **never used**. (§1.6)
3. `is_bidirectional` is true iff the value is exactly `1`. (§1.3)
4. Unset `traversal_time` → `0`; unset `length` → `0.0`; unset `stair_count` → `0`; unset `max_slope`
   → `0.0`. Absent and zero are indistinguishable after mapping. (§1.3)
5. A blank or absent `pathway_id` aborts the build with `IllegalArgumentException`. (§1.12)
6. `pathway_mode` → `PathwayMode`: `1→WALKWAY`, `2→STAIRS`, `3→MOVING_SIDEWALK`, `4→ESCALATOR`,
   `5→ELEVATOR`, `6→FARE_GATE`, `7→EXIT_GATE`, everything else (including `0`/absent) `→UNKNOWN`,
   never an error. (§1.5)
7. Endpoint dispatch on `location_type`: `0→RegularStop`, `2→Entrance`, `3→PathwayNode`,
   `4→BoardingArea`. (§1.4)
8. `location_type = 1` (station) or `≥ 5` as a pathway endpoint yields `null`, and the `Pathway`
   constructor's `Objects.requireNonNull` **aborts the entire graph build with an NPE** — no warning,
   no skip. (§1.4)
9. Station elements are mapped once per OBA instance and memoised, so the same element referenced by
   two pathways is the same object. (§1.3)
10. `wheelchair_boarding` → `Accessibility`: `0→NO_INFORMATION`, `1→POSSIBLE`, `2→NOT_POSSIBLE`,
    anything else **throws**. (§1.10)
11. A null accessibility on a `StationElement` builder is coerced to `NO_INFORMATION`. (§1.10)
12. All station-element types read: id, name, code, desc, lat/lon, `wheelchair_boarding`, `level_id`,
    `parent_station`. (§1.7)
13. `parent_station` is scoped by **the child stop's** agency id, not through `IdFactory`. (§1.7)
14. Pathway nodes default to name `"Pathway node"`, boarding areas to `"Boarding area"`, when
    `stop_name` is absent. Stops and entrances get no default name. (§1.7)
15. A boarding area's parent is a **stop**, not a station; entrances and pathway nodes resolve their
    parent from the station map. (§1.7)
16. A station element with no coordinate inherits its parent station's coordinate; with neither, a
    call to `getCoordinate()` throws `IllegalStateException`. (§1.8)
17. `levels.txt` is reachable only via `stops.txt.level_id`; an unreferenced level is invisible.
    `StopLevel.index` is a **`double`**. (§1.9)
18. `Pathway.isPathwayModeWheelchairAccessible()` is `mode != STAIRS && mode != ESCALATOR` — the
    **only** accessibility signal a pathway carries. It ignores endpoint `wheelchair_boarding`,
    `max_slope`, `stair_count`, `min_width`. `UNKNOWN` counts as accessible. (§1.11)
19. There is **no pathway validator and no repair pass**. The only soft failure is a missing endpoint
    vertex at edge-creation time, which produces a raw `LOG.warn` (not a `DataImportIssue`) and drops
    the edge. (§1.12)

### Graph construction

20. Build order: stops → entrances → station centroids → pathway nodes → boarding areas → pathway
    edges. (§2.1)
21. Vertex per `location_type`: `0→TransitStopVertex`, `2→TransitEntranceVertex`,
    `3→TransitPathwayNodeVertex`, `4→TransitBoardingAreaVertex`, plus opt-in
    `StationCentroidVertex`. The first four extend `StationElementVertex` and are keyed by
    `FeedScopedId`; `StationCentroidVertex` extends `Vertex` directly. (§2.2)
22. `TransitPathwayNodeVertex` and `TransitBoardingAreaVertex` carry **no** wheelchair accessibility,
    though their domain objects do. (§2.2)
23. `subwayAccessTime` is clamped to `≥ 0` and applied only to stops appearing in a `SUBWAY` trip
    pattern. (§2.3)
24. `streetToStopTime` is charged **only** on `StreetTransitStopLink`, and is zeroed when the stop has
    pathways. It is never charged on a `PathwayEdge`. (§2.3)
25. `hasPathways()` matches `PathwayEdge` on either edge list — **including** implicit boarding-area
    edges and **excluding** elevator triples. (§2.3)
26. A boarding area with a parent stop produces **two zero-cost bidirectional `PathwayEdge`s** with no
    `pathways.txt` row. (§2.4)
27. Those implicit edges are wheelchair-accessible **iff** the boarding area's accessibility is
    exactly `POSSIBLE` — stricter than the pathway-mode rule. (§2.4)
28. A boarding area whose parent platform vertex is absent throws in `Edge`'s constructor (no
    warn-and-skip). (§2.4)
29. Pathway `distance` = `length` if `length > 0` (strictly), else
    `SphericalDistanceLibrary.distance(fromCoord, toCoord)`. (§2.6)
30. That is the **accurate** great-circle `atan2` formula with `R = 6 371 010 m`, not `fastDistance`.
    `y = √((cos φ₂ sin Δλ)² + (cos φ₁ sin φ₂ − sin φ₁ cos φ₂ cos Δλ)²)`,
    `x = sin φ₁ sin φ₂ + cos φ₁ cos φ₂ cos Δλ`, `d = R · atan2(y, x)`. (§2.6)
31. `Coordinate.y` is latitude and `Coordinate.x` is longitude throughout. (§2.6)
32. Coincident endpoints ⇒ `distance = 0`, which is common because of the parent-station coordinate
    fallback. (§2.6, §1.8)
33. The distance is computed **once** and shared by forward and reverse edges. (§2.5)
34. Only `ELEVATOR` is decomposed. `WALKWAY`, `STAIRS`, `MOVING_SIDEWALK`, `ESCALATOR`, `FARE_GATE`,
    `EXIT_GATE`, `UNKNOWN` all become an ordinary `PathwayEdge`. (§2.5)
35. `PathwayMode` is **not stored on the edge**. After graph build, mode survives only as the
    `wheelchairAccessible` boolean and the elevator/non-elevator split. `FARE_GATE` and
    `MOVING_SIDEWALK` are indistinguishable at routing time. (§2.5)
36. A GTFS `ESCALATOR` pathway does **not** become an `EscalatorEdge`; `EscalatorPreferences` never
    applies to pathways. (§2.5, §3.4)
37. The reverse edge differs in exactly four ways: swapped endpoints, `reversed_signposted_as`,
    negated `stair_count`, negated `slope`. `traversalTime`, `distance` and `wheelchairAccessible`
    are identical. (§2.5)
38. `signposted_as`/`reversed_signposted_as` propagate as `null` when absent — no placeholder. (§2.5)
39. Elevator decomposition creates one `ElevatorHopVertex` **per (station element, pathway)**, labelled
    `"elevator/<vertexLabel>_<pathwayId>"`, and a `board → hop → alight` chain. Bidirectional ⇒ 2 hop
    vertices and 6 edges. (§2.7)
40. Two elevator pathways serving the same platform do **not** share hop vertices — no multi-level
    shaft can be expressed. (§2.7)
41. `ElevatorHopVertex extends StreetVertex`, has no `FeedScopedId`, and inherits its source vertex's
    coordinate. (§2.7)
42. Elevator permission is hardcoded `PEDESTRIAN_AND_BICYCLE`. (§2.7)
43. Elevator accessibility is hardcoded `Accessibility.POSSIBLE`, so a **GTFS pathway elevator is
    never blocked and never penalised** for wheelchair users, regardless of preferences or feed
    content. (§2.7)
44. `levels = |fromLevel.index − toLevel.index|` only when both resolve **and** differ; otherwise
    `levels = 1`. Equal indices give `1`, not `0`. (§2.7)
45. `findStopLevel` resolves via `getRegularStop(id)`, so it returns `null` for entrances, pathway
    nodes and boarding areas **even when `level_id` was set**. Entrance→platform elevators therefore
    always compute `levels = 1`. (§2.7)
46. `levels = 0` is unreachable from GTFS import. (§2.7, §3.3)
47. A nameless level presents as the `double` string of its index (e.g. `"2.0"`). (§2.7)
48. Level metadata is attached out-of-band to the board edge (departure level) and alight edge
    (arrival level), and does not affect cost. (§2.7)
49. All street linking is gated on `graph.hasStreets`. A GTFS-only build performs none. (§2.8)
50. `StreetLinkerModule` skips any stop where `hasPathways()` is true. (§2.8)
51. Entrances get bidirectional `StreetTransitEntranceLink`s, `WALK`-mode only. (§2.8)
52. Pathway nodes, boarding areas and elevator hop vertices are **never** street-linked. (§2.8)
53. A GTFS-only build still contains the complete in-station graph — all vertices, pathway edges and
    elevator triples. Only the street bridge is missing. (§2.8)

### Traversal — `PathwayEdge`

54. `PathwayEdge` is never traversable by car: `createEditorForWalking` returns `null` when
    `currentMode() == CAR`, yielding `State.empty()`. (§3.0, §3.1)
55. Every `PathwayEdge` traversal sets `backMode = WALK`, regardless of incoming mode. (§3.0)
56. When the incoming mode is `BICYCLE`, the bike mount/dismount cost and time are charged once, and
    never on the first traversed edge. (§3.0)
57. Time precedence, strictly ordered and mutually exclusive:
    1. `traversal_time != 0` ⇒ `time_ms = 1000 × traversalTime`;
    2. else `distance > 0` ⇒ `time_ms = (long)((1000.0 × distance) / walk.speed())`;
    3. else `steps > 0` ⇒ `time_ms = (long)((1000.0 × 0.4 × |steps|) / walk.speed())`;
    4. else no time at all. (§3.1)
58. Both time casts are `(long)`, i.e. **truncation toward zero**, not rounding. (§3.1)
59. `isStairs()` is `steps > 0` — strictly positive. (§3.1)
60. Tier 3 is unreachable whenever `distance > 0`, which after rule 29 is nearly always. (§3.1)
61. When no time results, the edge adds `incrementWeight(1)` and **zero time** — "analogous to
    FreeEdge". (§3.1)
62. `weight = (time_ms / 1000.0) × reluctance`. There is no distance term, no fixed per-edge cost, no
    turn cost. (§3.1)
63. Non-wheelchair reluctance: `walk.reluctance() × (isStairs() ? walk.stairsReluctance() : 1)`; when
    walking a bicycle, the `bike().walking()` pair is used instead. (§3.2)
64. Wheelchair reluctance, in this multiplication order:
    `(accessible ? 1.0 : inaccessibleStreetReluctance) × walk.reluctance()`, then
    `× wheelchair.stairsReluctance()` if `isStairs()`, then — if
    `|edgeSlope| − wheelchair.maxSlope() > 0` and `slopeExceededReluctance > 0` —
    `× (1.0 + 100.0 × slopeExceededBy × slopeExceededReluctance)`. (§3.2)
65. The wheelchair formula multiplies `inaccessibleStreetReluctance` **by** `walk.reluctance()`;
    at defaults that is `25 × 2.0 = 50`. (§3.2, §5.1)
66. The slope test uses `Math.abs(edgeSlope)`, so the negated reverse edge is penalised identically —
    **downhill is not cheaper than uphill**. (§3.2, §3.5)
67. `slopeExceededReluctance == 0` disables the slope term entirely. (§3.2)
68. `walk.stairsTimeFactor` (default 3.0) is **never applied to a `PathwayEdge`** — `StreetEdge` only.
    A stairs pathway takes the same time as a flat one of equal length. (§3.2, §3.4)
69. **A pathway is never hard-blocked for wheelchair users.** There is no accessibility-based
    `State.empty()` in `PathwayEdge.traverse`. (§3.2)
70. By contrast `StreetTransitEntityLink` **does** hard-block when
    `wheelchair.stop().onlyConsiderAccessible() && accessibility != POSSIBLE` — and `stop` defaults to
    `ofOnlyAccessible()`, so at defaults an entrance with `wheelchair_boarding` `0` or `2` is
    unreachable. (§3.2, §3.4)
71. `StreetTransitEntranceLink` costs exactly weight `1`, time `0` (its `getStreetToStopTime()` is
    hardcoded `0`), plus any accessibility penalty. (§3.2)
72. Descending a staircase (reverse edge, `steps < 0`) incurs **no stairs reluctance**; ascending it
    does. (§3.5)
73. `getSteps()` returns the signed value; nothing in the itinerary path consumes it. (§3.5)
74. `getDistanceMeters()` returns the raw `distance`. (§3.1)
75. `getEffectiveWalkDistance()` returns `0` when `traversalTime > 0`, else `distance` — so reported
    leg distance and effective walk distance legitimately disagree for timed pathways. (§3.1)
76. Geometry is always a freshly built straight two-point line string between endpoint coordinates;
    degenerate when they coincide. (§3.1)
77. `getName()` is the signpost if present, else `"pathway"`; `nameIsDerived()` is `true` exactly when
    there is no signpost. (§3.1)

### Traversal — elevator edges

78. `ElevatorBoardEdge`: `time = elevator.boardSlack()`,
    `weight = elevator.boardCost() + elevator.reluctance() × time`. At defaults: 90 s, 195. No
    wheelchair logic, no permission check. (§3.3)
79. `ElevatorHopEdge`: `time = travelTime > 0 ? travelTime : (int)(elevator.hopTime().toSeconds() ×
    levels)`, `weight = elevator.reluctance() × time`. At defaults with `levels = 1`: 20 s, 40. (§3.3)
80. The `hopTime × levels` product is cast to `int`, truncating. (§3.3)
81. `travelTime` of `0` and `-1` are both treated as unset (`> 0` test). (§3.3)
82. `ElevatorHopEdge` wheelchair gate: hard block iff `accessibility != POSSIBLE &&
    wheelchair.elevator().onlyConsiderAccessible()` — blocking `NO_INFORMATION` too; else
    `NO_INFORMATION → +unknownCost`, `NOT_POSSIBLE → +inaccessibleCost`. Dead for GTFS pathways by
    rule 43. (§3.3, §5.2)
83. `ElevatorHopEdge` permission: `WALK` needs `PEDESTRIAN`, `BICYCLE` needs `BICYCLE`, `CAR` needs
    `CAR`; `SCOOTER` and `FLEX` are unchecked. (§3.3)
84. `ElevatorHopEdge.getName()` returns `null` and its geometry is null, so it generates no walk step.
    (§3.3, §4.6)
85. `ElevatorAlightEdge`: `weight = 1`, **no time**, `getDistanceMeters() = 0`. It is the only elevator
    edge with a name (`"name.elevator"`) and the only one that generates narrative. (§3.3)
86. Worked example — default 1-level elevator, walking: **110 s total, weight 236**
    (90 s/195 + 20 s/40 + 0 s/1). (§3.3)
87. Wheelchair variants of that example: `POSSIBLE` 236, `NO_INFORMATION` 256, `NOT_POSSIBLE` 3836,
    and no state at all under `elevatorOnlyAccessible` — but unreachable for GTFS pathways. (§3.3)

### State mechanics

88. `time_ms` is absolute epoch milliseconds; `weight` is a `double`. (§3.0)
89. `getElapsedTimeSeconds()` = `(elapsedMs + 999) / 1000` — **ceiling**, and `abs`-taken so it is
    direction-agnostic. (§3.0)
90. Time is the only quantity that runs backwards on an `arriveBy` search; weight always accumulates
    forward. (§3.0)
91. Negative, `NaN` or infinite weight increments set `defectiveTraversal` and abandon the traversal —
    they do not throw. (§3.0)
92. A weight decrease relative to the parent state throws `NegativeWeightException`. (§3.0)
93. A refused traversal returns a zero-length `State[]`, never `null`. (§3.0)
94. A `StateEditor` may be used only once. (§3.0)

### Preference defaults

95. `WalkPreferences`: speed **1.33 m/s**, reluctance **2.0**, boardCost **600 s**, stairsReluctance
    **2.0**, stairsTimeFactor **3.0**, safetyFactor **1.0**. (§3.4)
96. `StreetEdgeReluctanceCalculator` reads the search-side `WalkRequest`, which carries the same
    values minus `boardCost`. (§3.4)
97. `WheelchairPreferences`: `trip = ofOnlyAccessible()`, `stop = ofOnlyAccessible()`,
    `elevator = ofCost(20, 3600)`, inaccessibleStreetReluctance **25**, maxSlope **0.083**,
    slopeExceededReluctance **1**, stairsReluctance **100**, `DEFAULT_COSTS = ofCost(600, 3600)`.
    (§3.4)
98. `ofOnlyAccessible()` leaves both costs at the sentinel **9 999 999 s**; every consumer must check
    `onlyConsiderAccessible()` first. (§3.4)
99. `ElevatorPreferences` has exactly four fields: boardCost **15**, boardSlack **90 s**, hopTime
    **20 s**, reluctance **2.0**. There is no `boardTime` and no `hopCost`. (§3.4)
100. `StreetPreferences`: turnReluctance **1.0**, maxDirectDuration **4 h for every mode**,
     routingTimeout **5 s**, elevator = `ElevatorPreferences.DEFAULT`. There is **no** dominance
     preference. (§3.4)

### Normalisation

101. `Units.reluctance` / `normalizedFactor`: 2 dp if `|v| < 2`, 1 dp if `|v| < 10`, else 0 dp. (§3.6)
102. `Units.speed`: `< 0` throws; `[0, 0.1)` clamps up to **0.1**; `[0.1, 2)` 2 dp; `[2, 10)` 1 dp;
     `[10, 340]` 0 dp; `> 340` throws. (§3.6)
103. `Units.ratio` uses **3 dp** and range-checks `[0.0, 1.0]` — this is what preserves
     `maxSlope = 0.083`. (§3.6)
104. Rounding is `BigDecimal.valueOf(v).setScale(n, HALF_UP)`; `NaN`/`Infinity` pass through. (§3.6)
105. **No pathway value passes through `Units`.** Edge `slope`, `length`, `traversal_time`,
     `stair_count` and the geometric distance fallback are all raw. Only the request's `maxSlope` is
     rounded. (§3.6)
106. Bit-exact cost parity requires IEEE-754 `double` arithmetic in the order
     `base → ×walkReluctance → ×stairs → ×slopeFactor`, then `× time_seconds`, with truncation applied
     only at the reporting boundary. Reference table: slope `0.07→120`, `0.08→120`, `0.09→**239**`,
     `0.091→**251**`, `0.0915→**257**`, `0.11→480` (with `traversalTime=60`, `maxSlope=0.08`,
     `slopeExceededReluctance=1`, `walk.reluctance=2.0`, accessible). (§3.6, §5.1)
107. The three "one below" values are artefacts of binary representation of decimal slopes, **not** of
     any rounding policy. (§3.6)
108. Leg generalized cost is truncated exactly once, at leg level:
     `(int)(lastWeight − firstWeight)`. (§3.6, §4.5)

### Query resolution

109. Four searches run per request — direct street, direct flex, transit, carpooling — sequentially by
     default (`ParallelRouting` is off). (§4.1)
110. Linking happens once, before all searches, and its temporary vertices/edges are disposed when
     `route()` returns. (§4.1)
111. `TransitRouter.route()` returns an empty result immediately when
     `!request.journey().transit().enabled()`, **before** the service-period check. (§4.1)
112. A via search disables the direct street search entirely. (§4.1)
113. When `directMode` is `NOT_SET`, `WALK` is substituted but the resulting itineraries are flagged
     for removal — so an in-station walk itinerary survives only with an explicit
     `directMode = WALK`. (§4.1)
114. `DirectStreetRouter` pre-check: proceed iff
     `SphericalDistanceLibrary.distance(firstFrom, firstTo) < maxDirectDuration(mode) × modeSpeed`
     (strict). For WALK at defaults the limit is `14 400 × 1.33 = 19 152 m`. It uses the **accurate**
     distance. (§4.2)
115. `PathNotFoundException` is swallowed into an empty list — no routing error. (§4.2)
116. Location resolution tries **stop id first**; the coordinate is used only if the id resolves to
     nothing. (§4.3)
117. Stop-id precedence: exact stop vertex → station centroid vertex → child stops of a
     station/multi-modal station/group. (§4.3)
118. `StreetIndex` indexes exactly two vertex types by `FeedScopedId`: `TransitStopVertex` and
     `StationCentroidVertex`. (§4.3)
119. **Entrance, pathway-node and boarding-area ids are unresolvable as origin or destination** —
     they are siblings, not subclasses, of `TransitStopVertex`, and `findStopOrChildStops` never
     consults `entrancesById`. (§4.3)
120. A coordinate location snaps to **`StreetEdge` only** — never to a `PathwayEdge`, elevator edge or
     transit link edge — searching 100 m then 1000 m. (§4.3)
121. Consequences of 119 + 120: in a GTFS-only graph the only addressable in-station query is
     stop-id → stop-id (or station id, expanding to child platforms). (§4.3)
122. An origin gets one outgoing `TemporaryFreeEdge`; a destination one incoming one; a via location
     both. (§4.3)
123. `isDisconnected` **exempts `TransitStopVertex`**: any transit stop in the vertex set makes the
     set "connected" regardless of edges. This is what lets an unlinked GTFS-only stop be an origin.
     (§4.3)
124. The guard is not an island check — it only asserts at least one edge in the required direction.
     (§4.3)
125. From and to sharing any vertex produces `WALKING_BETTER_THAN_TRANSIT` rather than a
     zero-length itinerary. (§4.3)
126. A failed coordinate link produces `OUTSIDE_BOUNDS` if the point is disjoint from the graph's
     convex hull, else `LOCATION_NOT_FOUND`. (§4.3)

### Search

127. Heuristic: `h(s) = SphericalDistanceLibrary.fastDistance(s.vertex, target) / streetSpeed`, in
     seconds. It uses **`fastDistance`** (under-estimating), unlike the router pre-check. (§4.4)
128. The heuristic is admissible because actual weights are `seconds × reluctance` with
     `reluctance ≥ 1`. (§4.4)
129. **The heuristic gives zero guidance across elevators and coincident-coordinate pathways** — all
     three elevator edges connect vertices at the same coordinate. In-station search is effectively
     Dijkstra. (§4.4)
130. Only the **first** to-vertex initialises the heuristic; a temporary destination vertex is unwound
     one `FreeEdge` back to its snapped street vertex. (§4.4)
131. Skip strategy: skip all edges once `getElapsedTimeSeconds() > maxDirectDuration(mode)`. (§4.4)
132. Dominance is **`MinimumWeight`** — explicitly forced, overriding the builder's `Pareto` default.
     The search optimises generalized cost only. (§4.4)
133. None of the dominance "plane" separators (rental, parking, car-pickup, no-thru, no-drop-off)
     apply to an in-station walk, so each vertex retains exactly one state and no vertex is revisited.
     (§4.4)
134. A direct street search returns **at most one path**. Exits: queue exhaustion, 5 s timeout, or a
     final state at a target vertex. (§4.4)
135. `arriveBy` reverses which edge list is walked; because the reverse pathway is a separate edge
     object, unidirectional pathways remain correctly one-way under `arriveBy`. (§4.4)

### Itinerary and walk steps

136. Leg distance is the plain sum of `getDistanceMeters()` over all back-edges **except**
     `BoardingLocationToStopLink`. Pathway and elevator edges are included. (§4.5)
137. All three elevator edges contribute `0` distance, and `createLowCostPathwayEdge` edges contribute
     `0` — so an entrance→elevator→platform itinerary reports duration and cost but almost no
     distance. (§4.5)
138. `sliceStates` never splits a pure walk. An entrance-to-platform route through any number of
     pathways and elevators is **exactly one `StreetLeg`**. (§4.5)
139. Leg duration is `lastState.time − firstState.time`; leg mode is the first non-null
     `currentMode()` after the first state, else `WALK`. (§4.5)
140. Walk-step dispatch order: `FreeEdge` (skip) → `StreetTransitEntranceLink` → `backMode == null`
     (skip) → null geometry (skip) → `ElevatorAlightEdge` → `EscalatorEdge` → stairs `StreetEdge` →
     `StationEntranceVertex` → **signposted `PathwayEdge`** → generic street logic. (§4.6)
141. A `PathwayEdge` produces a `FOLLOW_SIGNS` step **only if `signpostedAs()` is present**. (§4.6)
142. An unsignposted pathway falls through to generic street logic with the literal direction text
     `"pathway"` and `nameIsDerived() == true`; consecutive unsignposted pathways merge into one step.
     (§4.6)
143. In `createAndSaveStep` the geometric direction computed by `withDirections(...)` is **overwritten**
     by the explicit relative direction, and `nameIsDerived(false)` is hardcoded. (§4.6)
144. A GTFS `STAIRS` pathway never produces a stairs step (arm 7 matches `StreetEdge` only), and a
     GTFS `ESCALATOR` pathway never produces an escalator step. (§4.6)
145. The `ELEVATOR` step calls **no `addDistance`** — unlike the stairs and escalator steps — so it
     reports zero distance. (§4.6)
146. `ElevatorAlightEdge` precedes the pathway arm, so an elevator always yields `ELEVATOR`, never
     `FOLLOW_SIGNS`. (§4.6)
147. A `FOLLOW_SIGNS` pathway step has neither an entrance nor a vertical-transportation use, so it
     **is eligible for zag removal** and can be silently merged away. (§4.6)

### Documented intent vs. mechanism

148. "GTFS pathways override OSM instructions" is implemented as the `hasPathways()` skip in
     `StreetLinkerModule`, not as a routing-time comparison. A boarding area alone is therefore enough
     to suppress OSM linking for its platform. (§5.6, §2.8)
149. Walk speed affects tiers 2 and 3 only. A pathway with an explicit `traversal_time` is immune to
     the walk-speed parameter — a caveat the user documentation does not state. (§5.6, §3.1)

### Test-coverage gaps worth knowing

150. `application/src/test/resources/gtfs/simple/pathways.txt` is the **only** pathway fixture in the
     repository. It has no `levels.txt`, no `pathway_mode = 5`, no `location_type = 3` or `4`, and no
     `signposted_as`. (§5.4)
151. Consequently the elevator decomposition path (§2.7) — including the `findStopLevel` quirk and the
     hardcoded `POSSIBLE` — has **no GTFS-level integration coverage**; the implicit boarding-area
     edges (§2.4) have none either; and the `FOLLOW_SIGNS` arm is exercised only from unit tests.
     (§5.4)
152. `GraphRoutingTest.pathway(...)` always produces a signposted, zero-steps, zero-slope,
     **wheelchair-inaccessible** edge — so tests built on it always take the `FOLLOW_SIGNS` arm and
     always pay the inaccessible-street reluctance under a wheelchair request. (§5.3)

