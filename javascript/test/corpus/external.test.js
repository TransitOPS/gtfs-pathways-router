import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import {
  SHARED_MODE,
  assertCanonicalPathsExist,
  assertNoExternalBytes,
  loadCorpusCases,
} from "../helpers/shared-inputs.js";
import { assertCorpusQuery } from "../helpers/corpus-runner.js";

if (SHARED_MODE === "repository") {
  assertCanonicalPathsExist();

  describe("external tier (repository)", () => {
    it("no GTFS/archive/OSM bytes under corpus/cases/external/", () => {
      assertNoExternalBytes();
    });

    const caseDir = process.env.PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR;
    const externalCase = loadCorpusCases().find(
      (candidate) =>
        candidate.tier === "external" && basename(candidate.dir) === "olney",
    );

    assert.ok(externalCase, "expected the SEPTA Olney external case metadata");

    it("prepared SEPTA Olney slice matches pinned provenance", {
      skip: caseDir
        ? false
        : "PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR is not set",
    }, () => {
      assert.ok(caseDir);
      const source = JSON.parse(
        readFileSync(join(externalCase.dir, "source.json"), "utf8"),
      );
      const manifest = JSON.parse(
        readFileSync(join(caseDir, "manifest.json"), "utf8"),
      );

      assert.equal(manifest.version, 1);
      assert.equal(manifest.publisher, source.publisher);
      assert.equal(manifest.release_version, source.release_version);
      assert.equal(manifest.source_url, source.url);
      assert.equal(manifest.outer_sha256, source.sha256);
      assert.equal(manifest.member, source.member);
      assert.equal(manifest.member_sha256, source.member_sha256[source.member]);
      assert.deepEqual(manifest.station_closure, source.station_closure);
      assert.deepEqual(manifest.counts, source.expected_slice);
      assert.equal(manifest.osm_downloaded, false);

      for (const filename of ["stops.txt", "pathways.txt", "levels.txt"]) {
        assert.ok(
          existsSync(join(caseDir, "feed", filename)),
          `prepared feed is missing ${filename}`,
        );
      }
    });

    for (const query of externalCase.queries) {
      if (query.execution === "reference-only") {
        it(`${query.id} remains reference-only`, () => {
          assert.equal(query.expected.error, "no_route");
        });
        continue;
      }

      it(query.id, {
        skip: caseDir
          ? false
          : "PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR is not set",
      }, () => {
        assert.ok(caseDir);
        assertCorpusQuery(join(caseDir, "feed"), query);
      });
    }
  });
}
