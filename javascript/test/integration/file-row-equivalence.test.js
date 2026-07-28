import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { loadFiles, FeedFileError } from "../../src/node.js";
import { load } from "../../src/index.js";

const STOPS_CSV =
  "stop_id,stop_name,stop_lat,stop_lon\nS1,Stop One,40.0,-75.0\nS2,Stop Two,40.1,-75.1\n";
const PATHWAYS_CSV =
  "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\nP1,S1,S2,1,0\n";
const LEVELS_CSV = "level_id,level_index,level_name\nL1,0.0,Ground\n";

/** @type {string} */
let dir;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "gtfs-equiv-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("node entrypoint exports", () => {
  it("exports loadFiles as a function", () => {
    assert.equal(typeof loadFiles, "function");
  });

  it("exports FeedFileError", () => {
    assert.equal(typeof FeedFileError, "function");
  });
});

describe("root isolation", () => {
  it("root import does not export loadFiles", async () => {
    const root = await import("../../src/index.js");
    assert.equal("loadFiles" in root, false);
  });

  it("root import does not export FeedFileError", async () => {
    const root = await import("../../src/index.js");
    assert.equal("FeedFileError" in root, false);
  });

  it("node re-exports all root values identically", async () => {
    const root = await import("../../src/index.js");
    const node = await import("../../src/node.js");
    for (const key of Object.keys(root)) {
      assert.equal(
        /** @type {Record<string, unknown>} */ (node)[key],
        /** @type {Record<string, unknown>} */ (root)[key],
        `mismatch on export '${key}'`,
      );
    }
  });
});

describe("file-row equivalence", () => {
  it("produces identical diagnostics for equivalent file and row inputs", async () => {
    await writeFile(join(dir, "stops.txt"), STOPS_CSV);
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    await writeFile(join(dir, "levels.txt"), LEVELS_CSV);

    const fileResult = await loadFiles(dir);

    const rowResult = load({
      stops: [
        { stop_id: "S1", stop_name: "Stop One", stop_lat: "40.0", stop_lon: "-75.0" },
        { stop_id: "S2", stop_name: "Stop Two", stop_lat: "40.1", stop_lon: "-75.1" },
      ],
      pathways: [
        {
          pathway_id: "P1",
          from_stop_id: "S1",
          to_stop_id: "S2",
          pathway_mode: "1",
          is_bidirectional: "0",
        },
      ],
      levels: [{ level_id: "L1", level_index: "0.0", level_name: "Ground" }],
    });

    assert.deepEqual(fileResult.diagnostics, rowResult.diagnostics);
  });

  it("produces identical diagnostics with no levels file", async () => {
    await writeFile(join(dir, "stops.txt"), STOPS_CSV);
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);

    const fileResult = await loadFiles(dir);

    const rowResult = load({
      stops: [
        { stop_id: "S1", stop_name: "Stop One", stop_lat: "40.0", stop_lon: "-75.0" },
        { stop_id: "S2", stop_name: "Stop Two", stop_lat: "40.1", stop_lon: "-75.1" },
      ],
      pathways: [
        {
          pathway_id: "P1",
          from_stop_id: "S1",
          to_stop_id: "S2",
          pathway_mode: "1",
          is_bidirectional: "0",
        },
      ],
      levels: [],
    });

    assert.deepEqual(fileResult.diagnostics, rowResult.diagnostics);
  });

  it("produces identical diagnostics for faulty inputs", async () => {
    await writeFile(
      join(dir, "stops.txt"),
      "stop_id,stop_name,stop_lat,stop_lon\nS1,A,40.0,-75.0\nS2,B,40.1,-75.1\n",
    );
    await writeFile(
      join(dir, "pathways.txt"),
      "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\nP1,S1,S9,1,0\n",
    );

    const fileResult = await loadFiles(dir);

    const rowResult = load({
      stops: [
        { stop_id: "S1", stop_name: "A", stop_lat: "40.0", stop_lon: "-75.0" },
        { stop_id: "S2", stop_name: "B", stop_lat: "40.1", stop_lon: "-75.1" },
      ],
      pathways: [
        {
          pathway_id: "P1",
          from_stop_id: "S1",
          to_stop_id: "S9",
          pathway_mode: "1",
          is_bidirectional: "0",
        },
      ],
      levels: [],
    });

    assert.deepEqual(fileResult.diagnostics, rowResult.diagnostics);
  });
});
