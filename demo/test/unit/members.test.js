import { test } from "node:test";
import assert from "node:assert/strict";
import { readDirectory } from "../../web/src/zip.js";
import { createBudget, LIMITS } from "../../web/src/limits.js";
import { selectMembers } from "../../web/src/members.js";
import { makeZip } from "../helpers/make-zip.js";

const STOPS = "stop_id,stop_name\n1,Main St\n";
const PATHWAYS = "pathway_id,from_stop_id,to_stop_id,pathway_mode\n1,1,2,1\n";
const LEVELS = "level_id,level_index\n0,0\n";

function feedMembers() {
  return [
    { name: "stops.txt", data: STOPS, method: 8 },
    { name: "pathways.txt", data: PATHWAYS, method: 8 },
    { name: "levels.txt", data: LEVELS, method: 8 },
  ];
}

async function select(blob) {
  const budget = createBudget();
  const dir = await readDirectory(blob, budget);
  return { result: await selectMembers(blob, dir, budget, 0), budget };
}

async function makeMemberOverlapDirectory(blob) {
  const bytes = new Uint8Array(await blob.bytes());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = bytes.length - 22;
  const directoryOffset = view.getUint32(eocdOffset + 16, true);
  const localOffset = view.getUint32(directoryOffset + 42, true);
  const localNameLength = view.getUint16(localOffset + 26, true);
  const localExtraLength = view.getUint16(localOffset + 28, true);
  const payloadStart = localOffset + 30 + localNameLength + localExtraLength;
  const overlappingSize = directoryOffset - payloadStart + 1;
  view.setUint32(directoryOffset + 20, overlappingSize, true);
  view.setUint32(directoryOffset + 24, overlappingSize, true);
  return new Blob([bytes]);
}

test("GTFS/Stops.TXT resolves as stops.txt (case-insensitive, prefix ignored)", async () => {
  const blob = await makeZip([
    { name: "GTFS/Stops.TXT", data: STOPS, method: 8 },
    { name: "GTFS/Pathways.TXT", data: PATHWAYS, method: 8 },
    { name: "GTFS/Levels.TXT", data: LEVELS, method: 8 },
  ]);
  const { result } = await select(blob);
  assert.equal(result.members.length, 3);
  const stops = result.members.find((m) => m.role === "stops");
  assert.ok(stops);
  assert.equal(stops.name, "GTFS/Stops.TXT");
  assert.deepEqual(result.bytes.stops, new TextEncoder().encode(STOPS));
});

test("two members resolving to stops.txt throw zip_ambiguous_member", async () => {
  const blob = await makeZip([
    { name: "a/stops.txt", data: STOPS, method: 8 },
    { name: "b/Stops.txt", data: STOPS, method: 8 },
    { name: "pathways.txt", data: PATHWAYS, method: 8 },
  ]);
  const budget = createBudget();
  const dir = await readDirectory(blob, budget);
  await assert.rejects(
    () => selectMembers(blob, dir, budget, 0),
    (err) => err.code === "zip_ambiguous_member",
  );
});

test("a name containing byte 0xE9 throws zip_nonascii_name", async () => {
  const badName = new Uint8Array([
    0x73, 0x74, 0x6f, 0x70, 0x73, 0xe9, 0x2e, 0x74, 0x78, 0x74,
  ]);
  const blob = await makeZip([
    { name: badName, data: STOPS, method: 8 },
    { name: "pathways.txt", data: PATHWAYS, method: 8 },
  ]);
  const budget = createBudget();
  const dir = await readDirectory(blob, budget);
  await assert.rejects(
    () => selectMembers(blob, dir, budget, 0),
    (err) => err.code === "zip_nonascii_name",
  );
});

test("stops.txt without pathways.txt throws feed_no_pathways with budget.decompressed === 0", async () => {
  const blob = await makeZip([
    { name: "stops.txt", data: STOPS, method: 8 },
    { name: "levels.txt", data: LEVELS, method: 8 },
  ]);
  const budget = createBudget();
  const dir = await readDirectory(blob, budget);
  await assert.rejects(
    () => selectMembers(blob, dir, budget, 0),
    (err) => {
      assert.equal(err.code, "feed_no_pathways");
      assert.equal(budget.decompressed, 0);
      return true;
    },
  );
});

test("archive with neither stops nor pathways throws feed_missing_stops", async () => {
  const blob = await makeZip([
    { name: "agency.txt", data: "agency_id\n1\n", method: 8 },
  ]);
  const budget = createBudget();
  const dir = await readDirectory(blob, budget);
  await assert.rejects(
    () => selectMembers(blob, dir, budget, 0),
    (err) => err.code === "feed_missing_stops",
  );
});

test("archive with no levels.txt returns bytes.levels === null", async () => {
  const blob = await makeZip([
    { name: "stops.txt", data: STOPS, method: 8 },
    { name: "pathways.txt", data: PATHWAYS, method: 8 },
  ]);
  const { result } = await select(blob);
  assert.equal(result.bytes.levels, null);
  assert.deepEqual(result.bytes.stops, new TextEncoder().encode(STOPS));
  assert.deepEqual(result.bytes.pathways, new TextEncoder().encode(PATHWAYS));
});

test("member payload overlapping its central directory throws zip_overlapping_spans", async () => {
  const blob = await makeMemberOverlapDirectory(
    await makeZip([
      { name: "stops.txt", data: STOPS, method: 0 },
      { name: "pathways.txt", data: PATHWAYS, method: 0 },
    ]),
  );
  const budget = createBudget();
  const dir = await readDirectory(blob, budget);

  await assert.rejects(
    () => selectMembers(blob, dir, budget, 0),
    (err) => err.code === "zip_overlapping_spans",
  );
});

test("stored nested archive resolves with budget.nestedInflated === 0", async () => {
  const inner = await makeZip(feedMembers());
  const innerBytes = new Uint8Array(await inner.bytes());
  const outer = await makeZip([
    { name: "feed.zip", data: innerBytes, method: 0 },
  ]);
  const budget = createBudget();
  const dir = await readDirectory(outer, budget);
  const result = await selectMembers(outer, dir, budget, 0);
  assert.equal(result.members.length, 3);
  assert.equal(budget.nestedInflated, 0);
  assert.deepEqual(result.bytes.stops, new TextEncoder().encode(STOPS));
});

test("nested member payload overlapping its central directory throws zip_overlapping_spans", async () => {
  const inner = await makeMemberOverlapDirectory(
    await makeZip([
      { name: "stops.txt", data: STOPS, method: 0 },
      { name: "pathways.txt", data: PATHWAYS, method: 0 },
    ]),
  );
  const outer = await makeZip([
    { name: "feed.zip", data: new Uint8Array(await inner.bytes()), method: 0 },
  ]);
  const budget = createBudget();
  const dir = await readDirectory(outer, budget);

  await assert.rejects(
    () => selectMembers(outer, dir, budget, 0),
    (err) => err.code === "zip_overlapping_spans",
  );
});

test("deflated nested archive resolves with budget.nestedInflated > 0", async () => {
  const inner = await makeZip(feedMembers());
  const innerBytes = new Uint8Array(await inner.bytes());
  const outer = await makeZip([
    { name: "feed.zip", data: innerBytes, method: 8 },
  ]);
  const budget = createBudget();
  const dir = await readDirectory(outer, budget);
  const result = await selectMembers(outer, dir, budget, 0);
  assert.equal(result.members.length, 3);
  assert.ok(budget.nestedInflated > 0);
  assert.deepEqual(result.bytes.stops, new TextEncoder().encode(STOPS));
});

test("nested archives skip a stops-only sibling when another feed has pathways", async () => {
  const withPathways = await makeZip(feedMembers());
  const withoutPathways = await makeZip([
    { name: "stops.txt", data: STOPS, method: 8 },
  ]);
  const outer = await makeZip([
    {
      name: "google_bus.zip",
      data: new Uint8Array(await withPathways.bytes()),
      method: 0,
    },
    {
      name: "google_rail.zip",
      data: new Uint8Array(await withoutPathways.bytes()),
      method: 0,
    },
  ]);

  const budget = createBudget();
  const dir = await readDirectory(outer, budget);
  const result = await selectMembers(outer, dir, budget, 0);

  assert.equal(result.members.length, 3);
  assert.deepEqual(result.bytes.pathways, new TextEncoder().encode(PATHWAYS));
});

test("three levels of nesting throw zip_nesting_too_deep", async () => {
  const innermost = await makeZip(feedMembers());
  const innermostBytes = new Uint8Array(await innermost.bytes());
  const level2 = await makeZip([
    { name: "c.zip", data: innermostBytes, method: 0 },
  ]);
  const level2Bytes = new Uint8Array(await level2.bytes());
  const level1 = await makeZip([
    { name: "b.zip", data: level2Bytes, method: 0 },
  ]);
  const level1Bytes = new Uint8Array(await level1.bytes());
  const outer = await makeZip([
    { name: "a.zip", data: level1Bytes, method: 0 },
  ]);

  const budget = createBudget();
  const dir = await readDirectory(outer, budget);
  await assert.rejects(
    () => selectMembers(outer, dir, budget, 0),
    (err) => err.code === "zip_nesting_too_deep",
  );
});

test("nested archive above MAX_NESTED_ARCHIVE_BYTES throws budget_nested_archive", async () => {
  const inner = await makeZip(feedMembers());
  const innerBytes = new Uint8Array(await inner.bytes());
  const outer = await makeZip([
    { name: "feed.zip", data: innerBytes, method: 8 },
  ]);
  const budget = createBudget();
  budget.chargeNested(LIMITS.MAX_NESTED_ARCHIVE_BYTES - 10);
  const dir = await readDirectory(outer, budget);
  await assert.rejects(
    () => selectMembers(outer, dir, budget, 0),
    (err) => err.code === "budget_nested_archive",
  );
});

test("two nested archives each containing stops.txt throw zip_ambiguous_nested_archive", async () => {
  const inner1 = await makeZip([
    { name: "stops.txt", data: STOPS, method: 8 },
    { name: "pathways.txt", data: PATHWAYS, method: 8 },
  ]);
  const inner2 = await makeZip([
    { name: "stops.txt", data: STOPS, method: 8 },
    { name: "pathways.txt", data: PATHWAYS, method: 8 },
  ]);
  const outer = await makeZip([
    {
      name: "feed1.zip",
      data: new Uint8Array(await inner1.bytes()),
      method: 0,
    },
    {
      name: "feed2.zip",
      data: new Uint8Array(await inner2.bytes()),
      method: 0,
    },
  ]);
  const budget = createBudget();
  const dir = await readDirectory(outer, budget);
  await assert.rejects(
    () => selectMembers(outer, dir, budget, 0),
    (err) => err.code === "zip_ambiguous_nested_archive",
  );
});
