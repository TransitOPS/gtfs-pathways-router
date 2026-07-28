import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  SHARED_MODE,
  assertCanonicalPathsExist,
  loadOtpPin,
  loadCorpusCases,
} from "../helpers/shared-inputs.js";
import { assertCorpusQuery } from "../helpers/corpus-runner.js";

if (SHARED_MODE === "repository") {
  assertCanonicalPathsExist();
  loadOtpPin();
  const cases = loadCorpusCases();

  describe("corpus cases (repository)", () => {
    for (const corpusCase of cases) {
      if (corpusCase.tier === "external") continue;

      describe(corpusCase.meta.id, () => {
        for (const query of corpusCase.queries) {
          if (query.execution === "reference-only") {
            it(`${query.id} [reference-only]`, () => {
              assert.equal(query.expected.error, "no_route");
            });
            continue;
          }

          it(query.id, () => {
            assertCorpusQuery(corpusCase.feedDir, query);
          });
        }
      });
    }
  });
}
