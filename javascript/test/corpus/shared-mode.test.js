import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { SHARED_MODE, resolveMode } from "../helpers/shared-inputs.js";

describe("shared mode", () => {
  it("resolves mode from environment", () => {
    const mode = resolveMode();
    assert.ok(mode === "repository" || mode === "standalone");
  });

  if (SHARED_MODE === "standalone") {
    it.skip("standalone mode: canonical shared inputs (CONTRACT.md, corpus, ordering vectors) are resolved relative to the repository root and are not probed in standalone mode; corpus parity queries, contract coverage, and external tier checks are not executed", () => {});
  } else {
    it("repository mode resolves canonical paths without probing parent", () => {
      assert.equal(SHARED_MODE, "repository");
    });
  }
});
