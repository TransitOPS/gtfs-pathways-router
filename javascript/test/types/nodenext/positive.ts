import {
  load,
  build,
  plan,
  route,
  DEFAULT_PREFERENCES,
  createPreferences,
  PathwaysRouterError,
  RoutingError,
  NoPathError,
  SameOriginAndDestinationError,
  UnknownElementError,
  DuplicateEntityError,
  InvalidHandleError,
  UnsafeIntegerError,
  NumericOverflowError,
  RowShapeError,
} from "gtfs-pathways-router";

import {
  loadFiles,
  FeedFileError,
} from "gtfs-pathways-router/node";

const stops: Record<string, unknown>[] = [
  { stop_id: "A", stop_lat: "0", stop_lon: "0" },
  { stop_id: "B", stop_lat: "0", stop_lon: "0" },
];
const pathways: Record<string, unknown>[] = [
  { pathway_id: "p1", from_stop_id: "A", to_stop_id: "B", pathway_mode: 1, is_bidirectional: 1 },
];

const loadResult = load({ stops, pathways });
const feed: typeof loadResult.feed = loadResult.feed;
const loadDiags: readonly object[] = loadResult.diagnostics;

const buildResult = build(feed);
const graph: typeof buildResult.graph = buildResult.graph;
const buildDiags: readonly object[] = buildResult.diagnostics;

const planResult = plan(graph, { from: "A", to: "B" });
const duration: number = planResult.duration;
const distance: number = planResult.distance;
const generalizedCost: number = planResult.generalizedCost;
const steps: ReadonlyArray<object> = planResult.steps;
const planDiags: readonly object[] = planResult.diagnostics;

const planWithOpts = plan(graph, { from: "A", to: "B", wheelchair: true, preferences: DEFAULT_PREFERENCES });

const routeResult = route({ stops, pathways, from: "A", to: "B" });
const itinerary: object = routeResult.itinerary;
const routeDiags: readonly object[] = routeResult.diagnostics;

const routeWithOpts = route({
  stops,
  pathways,
  from: "A",
  to: "B",
  wheelchair: false,
  preferences: createPreferences({ walk: { speed: 1.5 } }),
});

const prefs = DEFAULT_PREFERENCES;
const walkSpeed: number = prefs.walk.speed;
const walkReluctance: number = prefs.walk.reluctance;
const stairsReluctance: number = prefs.walk.stairsReluctance;
const wcInaccessible: number = prefs.wheelchair.inaccessibleStreetReluctance;
const wcMaxSlope: number = prefs.wheelchair.maxSlope;
const wcSlopeExceeded: number = prefs.wheelchair.slopeExceededReluctance;
const wcStairs: number = prefs.wheelchair.stairsReluctance;
const wcElevOnly: boolean = prefs.wheelchair.elevator.onlyConsiderAccessible;
const wcElevUnknown: number = prefs.wheelchair.elevator.unknownCost;
const wcElevInaccessible: number = prefs.wheelchair.elevator.inaccessibleCost;
const elevBoard: number = prefs.elevator.boardCostSeconds;
const elevSlack: number = prefs.elevator.boardSlackSeconds;
const elevHop: number = prefs.elevator.hopTimeSeconds;
const elevReluctance: number = prefs.elevator.reluctance;

const custom = createPreferences();
const custom2 = createPreferences({ elevator: { boardCostSeconds: 30 } });

const err1 = new PathwaysRouterError("msg", "code");
const code1: string = err1.code;

const err2 = new RoutingError("msg", "code");
const code2: string = err2.code;

const err3 = new NoPathError("A", "B");
const from: string = err3.from;
const to: string = err3.to;
const diag3: readonly unknown[] = err3.diagnostics;
const code3: string = err3.code;

const err4 = new SameOriginAndDestinationError("X");
const elemId4: string = err4.elementId;
const diag4: readonly unknown[] = err4.diagnostics;

const err5 = new UnknownElementError("Z", "origin");
const elemId5: string = err5.elementId;
const role5: string = err5.role;
const diag5: readonly unknown[] = err5.diagnostics;

const err6 = new DuplicateEntityError("stop", "S1");
const entityType6: string = err6.entityType;
const entityId6: string = err6.entityId;

const err7 = new InvalidHandleError("Feed");
const expected7: string = err7.expected;

const err8 = new UnsafeIntegerError("duration", "999");
const field8: string = err8.field;
const value8: string = err8.value;

const err9 = new NumericOverflowError("cost");
const field9: string = err9.field;

const err10 = new RowShapeError("stop", 0, "stop_id", "missing");
const entityType10: string = err10.entityType;
const rowIndex10: number = err10.rowIndex;
const field10: string = err10.field;
const reason10: string = err10.reason;

const err11 = new FeedFileError("/path/stops.txt");
const path11: string = err11.path;
const filename11: string = err11.filename;
const stage11: string = err11.stage;
const reason11: string = err11.reason;

const err12 = new FeedFileError("/path/stops.txt", { stage: "read", reason: "read_failed", cause: new Error("x") });

async function nodeSubpath() {
  const result = await loadFiles("/some/dir");
  const nodeFeed: typeof result.feed = result.feed;
  const nodeDiags: readonly object[] = result.diagnostics;

  const result2 = await loadFiles(new URL("file:///some/dir"));
}

const isRouting: boolean = err3 instanceof RoutingError;
const isBase: boolean = err3 instanceof PathwaysRouterError;
const isError: boolean = err3 instanceof Error;
