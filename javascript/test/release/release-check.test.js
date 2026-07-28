import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertReleaseEnvironment,
  releaseGateCommands,
  runReleaseCheck,
} from "../../scripts/release-check.mjs";
import { sha256File } from "../../scripts/verify-node-evidence.mjs";

/** @type {string[]} */
const temporaryDirectories = [];

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
});

function artifact() {
  const directory = mkdtempSync(join(tmpdir(), "gtfs-release-test-"));
  temporaryDirectories.push(directory);
  const tarballPath = join(directory, "package.tgz");
  writeFileSync(tarballPath, "one immutable tarball");
  return {
    tarballPath,
    sha256: sha256File(tarballPath),
    cleanup() {},
  };
}

describe("release environment", () => {
  it("rejects standalone mode and absent six-runtime evidence", () => {
    assert.throws(
      () => assertReleaseEnvironment({
        PATHWAYS_ROUTER_SHARED_MODE: "standalone",
        PATHWAYS_ROUTER_NODE_EVIDENCE: "/tmp/evidence.json",
      }),
      /repository shared-input mode/,
    );
    assert.throws(
      () => assertReleaseEnvironment({ PATHWAYS_ROUTER_SHARED_MODE: "repository" }),
      /PATHWAYS_ROUTER_NODE_EVIDENCE/,
    );
    assert.throws(
      () => assertReleaseEnvironment({
        PATHWAYS_ROUTER_SHARED_MODE: "repository",
        PATHWAYS_ROUTER_NODE_EVIDENCE: "/tmp/evidence.json",
      }),
      /PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR/,
    );
  });
});

describe("release orchestration", () => {
  it("defines every normative local and artifact-bound gate", () => {
    const labels = releaseGateCommands(process.cwd()).map((gate) => gate.label);
    assert.deepEqual(labels, [
      "lint",
      "checked JavaScript",
      "generated declarations",
      "unit and release tests",
      "integration and property tests",
      "repository parity",
      "packed consumers and declarations",
      "packed Chromium",
      "package inspection",
    ]);
  });

  it("passes one tarball and hash through all artifact-bound gates", () => {
    const built = artifact();
    const commands = [];
    let verified = false;
    const result = runReleaseCheck({
      rootDir: process.cwd(),
      env: {
        PATHWAYS_ROUTER_SHARED_MODE: "repository",
        PATHWAYS_ROUTER_NODE_EVIDENCE: "/evidence.json",
        PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR: "/septa/olney",
      },
      artifactFactory() {
        return built;
      },
      evidenceVerifier(path, hash) {
        assert.equal(path, "/evidence.json");
        assert.equal(hash, built.sha256);
        verified = true;
      },
      commandRunner(gate, options) {
        commands.push(gate.label);
        if (gate.phase === "artifact") {
          assert.equal(options.env.PATHWAYS_ROUTER_RELEASE_TARBALL, built.tarballPath);
          assert.equal(options.env.PATHWAYS_ROUTER_RELEASE_TARBALL_SHA256, built.sha256);
        }
      },
    });
    assert.equal(verified, true);
    assert.equal(commands.length, releaseGateCommands(process.cwd()).length);
    assert.equal(result.tarballSha256, built.sha256);
  });

  it("rejects hash drift after an artifact-bound gate", () => {
    const built = artifact();
    assert.throws(
      () => runReleaseCheck({
        rootDir: process.cwd(),
        env: {
          PATHWAYS_ROUTER_SHARED_MODE: "repository",
          PATHWAYS_ROUTER_NODE_EVIDENCE: "/evidence.json",
          PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR: "/septa/olney",
        },
        artifactFactory() {
          return built;
        },
        evidenceVerifier() {},
        commandRunner(gate) {
          if (gate.phase === "artifact") {
            writeFileSync(built.tarballPath, `${readFileSync(built.tarballPath, "utf8")} drift`);
          }
        },
      }),
      /release tarball hash changed/,
    );
  });
});
