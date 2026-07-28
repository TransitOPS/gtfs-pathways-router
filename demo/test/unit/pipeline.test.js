import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { packAndInstallRouter } from "../helpers/packed-router.js";
import { makeGtfsZip, makeZip } from "../helpers/make-zip.js";

const demoDir = resolve(import.meta.dirname, "../..");

let router;
let runPipeline, getSession, releaseSession, collectStationsWithPathways;
let plan;

before(async () => {
  router = packAndInstallRouter();
  execFileSync("npm", ["install", "--no-save", router.tarballPath], {
    cwd: demoDir,
    stdio: "pipe",
  });
  const mod = await import("../../web/src/pipeline.js");
  runPipeline = mod.runPipeline;
  getSession = mod.getSession;
  releaseSession = mod.releaseSession;
  collectStationsWithPathways = mod.collectStationsWithPathways;
  const routerMod = await import("gtfs-pathways-router");
  plan = routerMod.plan;
});

after(() => {
  if (router) router.cleanup();
});

test("well-formed archive returns summary with correct rowCounts and members", async () => {
  const file = await makeGtfsZip("bidirectional");
  const summary = await runPipeline(file, {});

  assert.equal(summary.rowCounts.stops, 2);
  assert.equal(summary.rowCounts.pathways, 1);
  assert.equal(summary.rowCounts.levels, 0);
  assert.deepEqual(summary.stations, [
    { id: "A", name: "Entrance A", pathwayCount: 1 },
    { id: "B", name: "Platform B", pathwayCount: 1 },
  ]);
  assert.equal(summary.diagnosticSummary.cleanStationCount, 2);
  assert.equal(summary.diagnosticSummary.errorStationCount, 0);
  assert.equal(summary.diagnosticSummary.warningStationCount, 0);

  assert.equal(summary.members.length, 3);
  const roles = summary.members.map((m) => m.role).sort();
  assert.deepEqual(roles, ["levels", "pathways", "stops"]);

  for (const m of summary.members) {
    assert.equal(m.method, 8);
    assert.equal(m.depth, 0);
    assert.equal(typeof m.name, "string");
    assert.equal(typeof m.compressedBytes, "number");
    assert.equal(typeof m.uncompressedBytes, "number");
  }

  releaseSession(summary.sessionId);
});

test("station listing rolls child stops up to their top-level station", () => {
  const stations = collectStationsWithPathways(
    [
      { stop_id: "STATION", stop_name: "Main Station", parent_station: "" },
      { stop_id: "PLATFORM", stop_name: "Platform 1", parent_station: "STATION" },
      { stop_id: "ENTRANCE", stop_name: "North entrance", parent_station: "STATION" },
      { stop_id: "OTHER", stop_name: "Other", parent_station: "" },
    ],
    [
      {
        pathway_id: "INTERNAL",
        from_stop_id: "PLATFORM",
        to_stop_id: "ENTRANCE",
      },
      {
        pathway_id: "TRANSFER",
        from_stop_id: "PLATFORM",
        to_stop_id: "OTHER",
      },
    ],
  );

  assert.deepEqual(stations, [
    { id: "STATION", name: "Main Station", pathwayCount: 2 },
    { id: "OTHER", name: "Other", pathwayCount: 1 },
  ]);
});

test("structuredClone(summary) deep-equals the summary", async () => {
  const file = await makeGtfsZip("bidirectional");
  const summary = await runPipeline(file, {});

  const cloned = structuredClone(summary);
  assert.deepEqual(cloned, summary);

  releaseSession(summary.sessionId);
});

test("timings has a numeric entry for every stage plus total", async () => {
  const file = await makeGtfsZip("bidirectional");
  const summary = await runPipeline(file, {});

  const stages = [
    "reading-directory",
    "validating",
    "decompressing",
    "parsing",
    "loading",
    "building",
    "total",
  ];

  for (const key of stages) {
    assert.equal(
      typeof summary.timings[key],
      "number",
      `timings.${key} is numeric`,
    );
  }

  const stageSum = stages
    .filter((s) => s !== "total")
    .reduce((acc, s) => acc + summary.timings[s], 0);
  assert.ok(
    summary.timings.total >= stageSum - 1,
    `total (${summary.timings.total}) >= sum of stages - 1ms (${stageSum - 1})`,
  );

  releaseSession(summary.sessionId);
});

test("onProgress is called once per stage in order before the promise settles", async () => {
  const file = await makeGtfsZip("bidirectional");
  const calls = [];

  const summary = await runPipeline(file, {
    onProgress(stage, done, total) {
      calls.push({ stage, done, total });
    },
  });

  const expectedOrder = [
    "reading-directory",
    "validating",
    "decompressing",
    "parsing",
    "loading",
    "building",
  ];

  assert.equal(calls.length, 6);
  for (let i = 0; i < expectedOrder.length; i++) {
    assert.equal(calls[i].stage, expectedOrder[i]);
    assert.equal(calls[i].done, i + 1);
    assert.equal(calls[i].total, 6);
  }

  assert.ok(summary.sessionId);
  releaseSession(summary.sessionId);
});

test("degraded feed produces diagnostics", async () => {
  const stops =
    "stop_id,stop_name,stop_lat,stop_lon,location_type\nA,Stop A,40.0,-75.0,0\n";
  const pathways =
    "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\nPW1,A,GHOST,1,0\n";

  const file = await makeZip([
    { name: "stops.txt", data: stops, method: 8 },
    { name: "pathways.txt", data: pathways, method: 8 },
  ]);

  const summary = await runPipeline(file, {});
  assert.ok(summary.diagnostics.length > 0, "expected at least one diagnostic");

  releaseSession(summary.sessionId);
});

test("64 MiB padding yields summary.bytes.sliced < 1 MiB", async () => {
  const padding = new Uint8Array(64 * 1024 * 1024);
  for (let i = 0; i < padding.length; i += 4096) {
    padding[i] = i & 0xff;
  }

  const gtfsMembers = [
    {
      name: "stops.txt",
      data: new TextEncoder().encode(
        "stop_id,stop_name,stop_lat,stop_lon,location_type\nA,Entrance A,40.0,-75.0,2\nB,Platform B,40.0,-75.0,0\n",
      ),
      method: 8,
    },
    {
      name: "pathways.txt",
      data: new TextEncoder().encode(
        "pathway_id,pathway_mode,from_stop_id,to_stop_id,is_bidirectional,traversal_time,length,stair_count,signposted_as,reversed_signposted_as\nPW-STAIRS,2,A,B,1,45,30.0,12,Stairs Up,Stairs Down\n",
      ),
      method: 8,
    },
    {
      name: "levels.txt",
      data: new TextEncoder().encode("level_id,level_index,level_name\n"),
      method: 8,
    },
    { name: "stop_times.txt", data: padding, method: 0 },
  ];

  const file = await makeZip(gtfsMembers);
  assert.ok(file.size > 64 * 1024 * 1024);

  const summary = await runPipeline(file, {});
  assert.ok(
    summary.bytes.sliced < 1_048_576,
    `sliced (${summary.bytes.sliced}) should be < 1 MiB`,
  );

  releaseSession(summary.sessionId);
});

test("aborting mid-run rejects with pipeline_cancelled and stores nothing", async () => {
  const file = await makeGtfsZip("bidirectional");
  const controller = new AbortController();

  const promise = runPipeline(file, {
    signal: controller.signal,
    onProgress(stage) {
      if (stage === "validating") {
        controller.abort();
      }
    },
  });

  await assert.rejects(promise, (err) => {
    assert.equal(err.code, "pipeline_cancelled");
    return true;
  });
});

test("getSession returns a record whose graph works with plan()", async () => {
  const file = await makeGtfsZip("bidirectional");
  const summary = await runPipeline(file, {});

  const session = getSession(summary.sessionId);
  assert.ok(session, "session exists");
  assert.ok(session.feed, "session has feed");
  assert.ok(session.graph, "session has graph");
  assert.ok(session.rows, "session has rows");

  const itinerary = plan(session.graph, { from: "A", to: "B" });
  assert.ok(itinerary.durationSeconds >= 0);
  assert.ok(itinerary.distanceMeters >= 0);
  assert.ok(Array.isArray(itinerary.steps));

  releaseSession(summary.sessionId);
});

test("releaseSession returns true once and false thereafter", async () => {
  const file = await makeGtfsZip("bidirectional");
  const summary = await runPipeline(file, {});

  assert.equal(releaseSession(summary.sessionId), true);
  assert.equal(releaseSession(summary.sessionId), false);
  assert.equal(getSession(summary.sessionId), undefined);
});
