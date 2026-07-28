import {
  load,
  build,
  plan,
  route,
  DEFAULT_PREFERENCES,
} from "gtfs-pathways-router";

const stops: Record<string, unknown>[] = [];
const pathways: Record<string, unknown>[] = [];

const { feed } = load({ stops, pathways });
const { graph } = build(feed);
const result = plan(graph, { from: "A", to: "B" });

// @ts-expect-error readonly durationSeconds cannot be assigned
result.durationSeconds = 99;

// @ts-expect-error readonly distanceMeters cannot be assigned
result.distanceMeters = 99;

// @ts-expect-error readonly generalizedCost cannot be assigned
result.generalizedCost = 99;

// @ts-expect-error readonly steps cannot be assigned
result.steps = [];

// @ts-expect-error plan itineraries do not carry diagnostics
const planDiagnostics = result.diagnostics;

// @ts-expect-error DEFAULT_PREFERENCES is deeply readonly
DEFAULT_PREFERENCES.walk.speed = 5;

// @ts-expect-error DEFAULT_PREFERENCES nested elevator is deeply readonly
DEFAULT_PREFERENCES.wheelchair.elevator.unknownCost = 0;

// @ts-expect-error invalid option key rejected
plan(graph, { from: "A", to: "B", mode: "fast" });

// @ts-expect-error from must be string
plan(graph, { from: 123, to: "B" });

// @ts-expect-error missing required to
plan(graph, { from: "A" });

// @ts-expect-error Feed is not assignable to Graph
const g: typeof graph = feed;

// @ts-expect-error Graph is not assignable to Feed
const f: typeof feed = graph;

const routeResult = route({ stops, pathways, from: "A", to: "B" });

// @ts-expect-error readonly itinerary cannot be assigned
routeResult.itinerary = {};

// @ts-expect-error readonly diagnostics cannot be assigned
routeResult.diagnostics = [];

// @ts-expect-error FeedFileError is not exported from root
import { FeedFileError } from "gtfs-pathways-router";

// @ts-expect-error loadFiles is not exported from root
import { loadFiles } from "gtfs-pathways-router";

// @ts-expect-error private source path not in exports map
import { unwrapFeed } from "gtfs-pathways-router/src/feed.js";

// @ts-expect-error private source path not in exports map
import { search } from "gtfs-pathways-router/src/search.js";
