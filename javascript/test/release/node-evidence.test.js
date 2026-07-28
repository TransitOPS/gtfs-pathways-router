import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  COMMAND_CONTRACT_VERSION,
  EVIDENCE_SCHEMA_VERSION,
  REQUIRED_NODE_ROLES,
  validateNodeEvidence,
} from "../../scripts/verify-node-evidence.mjs";

const HASH = "a".repeat(64);

function validDocument() {
  return {
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    records: REQUIRED_NODE_ROLES.map((requirement) => ({
      schemaVersion: EVIDENCE_SCHEMA_VERSION,
      role: requirement.role,
      resolvedVersion: requirement.exact ? requirement.floor : `${requirement.major}.99.0`,
      tarballSha256: HASH,
      commandContractVersion: COMMAND_CONTRACT_VERSION,
      result: "pass",
    })),
  };
}

describe("Node release evidence", () => {
  it("accepts exactly one passing current-tarball record for every required role", () => {
    const result = validateNodeEvidence(validDocument(), HASH);
    assert.deepEqual(result.roles, REQUIRED_NODE_ROLES.map((entry) => entry.role));
  });

  it("rejects missing and duplicate roles", () => {
    const missing = validDocument();
    missing.records.pop();
    assert.throws(() => validateNodeEvidence(missing, HASH), /missing Node evidence roles/);

    const duplicate = validDocument();
    duplicate.records[5] = { ...duplicate.records[0] };
    assert.throws(() => validateNodeEvidence(duplicate, HASH), /duplicate Node evidence role/);
  });

  it("rejects stale, failed, and differently-bound evidence", () => {
    const stale = validDocument();
    stale.records[0].commandContractVersion = 0;
    assert.throws(() => validateNodeEvidence(stale, HASH), /stale command contract/);

    const failed = validDocument();
    failed.records[0].result = "fail";
    assert.throws(() => validateNodeEvidence(failed, HASH), /did not pass/);

    const wrongHash = validDocument();
    wrongHash.records[0].tarballSha256 = "b".repeat(64);
    assert.throws(() => validateNodeEvidence(wrongHash, HASH), /different tarball/);
  });

  it("rejects wrong-major, below-floor, and non-exact floor runtimes", () => {
    const wrongMajor = validDocument();
    wrongMajor.records[1].resolvedVersion = "24.0.0";
    assert.throws(() => validateNodeEvidence(wrongMajor, HASH), /wrong Node major/);

    const belowFloor = validDocument();
    belowFloor.records[1].resolvedVersion = "22.12.9";
    assert.throws(() => validateNodeEvidence(belowFloor, HASH), /required floor/);

    const movedFloor = validDocument();
    movedFloor.records[0].resolvedVersion = "22.13.1";
    assert.throws(() => validateNodeEvidence(movedFloor, HASH), /required floor/);
  });

  it("rejects malformed and open-ended schemas", () => {
    const extra = validDocument();
    /** @type {any} */ (extra.records[0]).runner = "local";
    assert.throws(() => validateNodeEvidence(extra, HASH), /unknown fields/);

    const malformed = validDocument();
    malformed.records[0].resolvedVersion = "22";
    assert.throws(() => validateNodeEvidence(malformed, HASH), /exact Node version/);
  });
});
