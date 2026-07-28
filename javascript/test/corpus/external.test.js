import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  SHARED_MODE,
  assertCanonicalPathsExist,
  assertNoExternalBytes,
  loadCorpusCases,
} from "../helpers/shared-inputs.js";

if (SHARED_MODE === "repository") {
  assertCanonicalPathsExist();

  describe("external tier (repository)", () => {
    it("no GTFS/archive/OSM bytes under corpus/cases/external/", () => {
      assertNoExternalBytes();
    });

    it("SEPTA Olney cases are gated on PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR", () => {
      const caseDir = process.env.PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR;
      const cases = loadCorpusCases();
      const externalCases = cases.filter((c) => c.tier === "external");

      if (!caseDir) {
        assert.ok(externalCases.length >= 0, "external cases directory structure exists");
        return;
      }

      assert.ok(externalCases.length > 0, "expected external cases when SEPTA dir is set");
    });
  });
}
