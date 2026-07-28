import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  SHARED_MODE,
  assertCanonicalPathsExist,
  loadContractRegistry,
  loadCorpusCases,
  normalizeContractRef,
} from "../helpers/shared-inputs.js";
import { getRegisteredIds } from "../helpers/contract.js";

import "../unit/feed.test.js";
import "../unit/geometry.test.js";
import "../unit/graph-builder.test.js";
import "../unit/traversal.test.js";
import "../unit/search.test.js";
import "../unit/steps.test.js";
import "../unit/preferences.test.js";
import "../unit/java-numbers.test.js";
import "../unit/itinerary.test.js";

if (SHARED_MODE === "repository") {
  assertCanonicalPathsExist();
  const { contractRows, divergenceRows } = loadContractRegistry();
  const cases = loadCorpusCases();

  const parityRows = contractRows.filter((r) => r.scope === "parity");

  const corpusContractIds = new Set();
  for (const corpusCase of cases) {
    for (const query of corpusCase.queries) {
      if (query.execution !== "library") continue;
      for (const item of query.contract_items) {
        const normalized = normalizeContractRef(item);
        if (normalized) corpusContractIds.add(normalized);
      }
    }
  }

  const localRegisteredIds = getRegisteredIds();
  const normalizedLocal = new Set();
  for (const id of localRegisteredIds) {
    const normalized = normalizeContractRef(id);
    if (normalized) normalizedLocal.add(normalized);
  }

  const unionCoverage = new Set([...corpusContractIds, ...normalizedLocal]);

  describe("contract coverage (repository)", () => {
    it("registry has exactly 152 contract rows", () => {
      assert.equal(contractRows.length, 152);
    });

    it("registry has exactly 9 divergence rows", () => {
      assert.equal(divergenceRows.length, 9);
    });

    it("registry IDs are C1-C152", () => {
      for (let i = 1; i <= 152; i++) {
        assert.ok(contractRows.some((r) => r.id === `C${i}`), `missing C${i}`);
      }
    });

    it("divergence IDs are D1-D9", () => {
      for (let i = 1; i <= 9; i++) {
        assert.ok(divergenceRows.some((r) => r.id === `D${i}`), `missing D${i}`);
      }
    });

    it("sub-references normalize to parent row", () => {
      assert.equal(normalizeContractRef("C57.1"), "C57");
      assert.equal(normalizeContractRef("C57.2"), "C57");
      assert.equal(normalizeContractRef("C999"), "C999");
      assert.equal(normalizeContractRef("D3"), null);
    });

    it("corpus contract_items reference only valid contract IDs", () => {
      const allContractIds = new Set(contractRows.map((r) => r.id));
      for (const id of corpusContractIds) {
        assert.ok(allContractIds.has(id), `corpus references unknown contract ID: ${id}`);
      }
    });

    it("parity-scoped rows are covered by union of corpus and local registrations", () => {
      const uncovered = [];
      for (const row of parityRows) {
        if (!unionCoverage.has(row.id)) {
          uncovered.push(row.id);
        }
      }
      assert.equal(uncovered.length, 0,
        `uncovered parity rows (${uncovered.length}): ${uncovered.join(", ")}`);
    });

    it("reports coverage summary", () => {
      /** @type {Record<string, number>} */
      const byScope = {};
      for (const row of contractRows) {
        byScope[row.scope] = (byScope[row.scope] || 0) + 1;
      }
      /** @type {Record<string, number>} */
      const byVerified = {};
      for (const row of contractRows) {
        byVerified[row.verified] = (byVerified[row.verified] || 0) + 1;
      }
      console.log("  Contract scope distribution:", JSON.stringify(byScope));
      console.log("  Contract verified distribution:", JSON.stringify(byVerified));
      console.log(`  Parity rows: ${parityRows.length}, covered: ${parityRows.filter((r) => unionCoverage.has(r.id)).length}`);
      console.log(`  Corpus contract IDs: ${corpusContractIds.size}, local registrations: ${normalizedLocal.size}, union: ${unionCoverage.size}`);
    });
  });
}
