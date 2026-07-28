import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { packAndInstall } from "../helpers/packed-package.js";

const ROOT_EXPORTS = [
  "DEFAULT_PREFERENCES",
  "DuplicateEntityError",
  "InvalidHandleError",
  "NoPathError",
  "NumericOverflowError",
  "PathwaysRouterError",
  "RoutingError",
  "RowShapeError",
  "SameOriginAndDestinationError",
  "UnknownElementError",
  "UnsafeIntegerError",
  "build",
  "createPreferences",
  "load",
  "plan",
  "route",
].sort();

const NODE_EXPORTS = [...ROOT_EXPORTS, "FeedFileError", "loadFiles"].sort();

describe("consumer installation", () => {
  /** @type {ReturnType<typeof packAndInstall>} */
  let packed;

  before(() => {
    packed = packAndInstall();
  });

  after(() => {
    if (packed) packed.cleanup();
  });

  it("static import of root exposes exact named exports", () => {
    const script = `
      import * as mod from "gtfs-pathways-router";
      const names = Object.keys(mod).sort();
      console.log(JSON.stringify(names));
    `;
    const entry = join(packed.installDir, "check-root.mjs");
    writeFileSync(entry, script);
    const out = execFileSync("node", [entry], {
      cwd: packed.installDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    assert.deepEqual(JSON.parse(out.trim()), ROOT_EXPORTS);
  });

  it("static import of ./node exposes root + loadFiles + FeedFileError", () => {
    const script = `
      import * as mod from "gtfs-pathways-router/node";
      const names = Object.keys(mod).sort();
      console.log(JSON.stringify(names));
    `;
    const entry = join(packed.installDir, "check-node.mjs");
    writeFileSync(entry, script);
    const out = execFileSync("node", [entry], {
      cwd: packed.installDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    assert.deepEqual(JSON.parse(out.trim()), NODE_EXPORTS);
  });

  it("dynamic import() from CommonJS succeeds for root", () => {
    const script = `
      async function main() {
        const mod = await import("gtfs-pathways-router");
        const names = Object.keys(mod).sort();
        console.log(JSON.stringify(names));
      }
      main();
    `;
    const entry = join(packed.installDir, "check-cjs-root.cjs");
    writeFileSync(entry, script);
    const out = execFileSync("node", [entry], {
      cwd: packed.installDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    assert.deepEqual(JSON.parse(out.trim()), ROOT_EXPORTS);
  });

  it("dynamic import() from CommonJS succeeds for ./node", () => {
    const script = `
      async function main() {
        const mod = await import("gtfs-pathways-router/node");
        const names = Object.keys(mod).sort();
        console.log(JSON.stringify(names));
      }
      main();
    `;
    const entry = join(packed.installDir, "check-cjs-node.cjs");
    writeFileSync(entry, script);
    const out = execFileSync("node", [entry], {
      cwd: packed.installDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    assert.deepEqual(JSON.parse(out.trim()), NODE_EXPORTS);
  });

  it("synchronous require() of root fails (ESM-only)", () => {
    const script = `
      try {
        require("gtfs-pathways-router");
        console.log("LOADED");
      } catch (e) {
        console.log("FAILED:" + e.code);
      }
    `;
    const entry = join(packed.installDir, "check-require-root.cjs");
    writeFileSync(entry, script);
    const out = execFileSync("node", [entry], {
      cwd: packed.installDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    assert.ok(out.trim().startsWith("FAILED:"), `expected require to fail, got: ${out.trim()}`);
  });

  it("synchronous require() of ./node fails", () => {
    const script = `
      try {
        require("gtfs-pathways-router/node");
        console.log("LOADED");
      } catch (e) {
        console.log("FAILED:" + e.code);
      }
    `;
    const entry = join(packed.installDir, "check-require-node.cjs");
    writeFileSync(entry, script);
    const out = execFileSync("node", [entry], {
      cwd: packed.installDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    assert.ok(out.trim().startsWith("FAILED:"), `expected require to fail, got: ${out.trim()}`);
  });

  it("undeclared subpath gtfs-pathways-router/src/feed.js is inaccessible", () => {
    const script = `
      async function main() {
        try {
          await import("gtfs-pathways-router/src/feed.js");
          console.log("LOADED");
        } catch (e) {
          console.log("FAILED:" + e.code);
        }
      }
      main();
    `;
    const entry = join(packed.installDir, "check-subpath.mjs");
    writeFileSync(entry, script);
    const out = execFileSync("node", [entry], {
      cwd: packed.installDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    assert.ok(out.trim().startsWith("FAILED:"), `expected subpath to be blocked, got: ${out.trim()}`);
  });
});
