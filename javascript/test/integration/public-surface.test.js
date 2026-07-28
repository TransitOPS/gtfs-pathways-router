import { describe, it } from "node:test";
import assert from "node:assert/strict";

import * as root from "../../src/index.js";
import * as node from "../../src/node.js";

const ROOT_NAMES = [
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

const NODE_EXTRA_NAMES = ["FeedFileError", "loadFiles"].sort();

describe("public surface", () => {
  it("root index.js exposes exactly the documented runtime names", () => {
    const exported = Object.keys(root).sort();
    assert.deepEqual(exported, ROOT_NAMES);
  });

  it("./node exposes all root values plus FeedFileError and loadFiles", () => {
    const exported = Object.keys(node).sort();
    const expected = [...ROOT_NAMES, ...NODE_EXTRA_NAMES].sort();
    assert.deepEqual(exported, expected);
  });

  it("root exports are all functions or objects", () => {
    for (const name of ROOT_NAMES) {
      const value = /** @type {Record<string, unknown>} */ (root)[name];
      assert.ok(
        typeof value === "function" || typeof value === "object",
        `${name} should be a function or object`,
      );
    }
  });

  it("node extra exports are functions", () => {
    assert.equal(typeof node.FeedFileError, "function");
    assert.equal(typeof node.loadFiles, "function");
  });
});
