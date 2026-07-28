import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { sha256File, verifyNodeEvidenceFile } from "./verify-node-evidence.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @typedef {"prepack" | "artifact"} GatePhase
 * @typedef {{
 *   readonly label: string;
 *   readonly command: string;
 *   readonly args: readonly string[];
 *   readonly phase: GatePhase;
 * }} ReleaseGate
 * @typedef {{
 *   readonly tarballPath: string;
 *   readonly sha256: string;
 *   readonly cleanup: () => void;
 * }} ReleaseArtifact
 */

/**
 * @param {string} rootDir
 * @param {readonly string[]} directories
 * @returns {string[]}
 */
function testFiles(rootDir, directories) {
  return directories.flatMap((directory) =>
    readdirSync(join(rootDir, "test", directory), {
      recursive: true,
      encoding: "utf8",
    })
      .filter((entry) => entry.endsWith(".test.js"))
      .map((entry) => join("test", directory, entry)),
  );
}

/**
 * @param {NodeJS.ProcessEnv} env
 */
export function assertReleaseEnvironment(env) {
  const mode = env.PATHWAYS_ROUTER_SHARED_MODE;
  if (mode === "standalone") {
    throw new Error("release authorization requires repository shared-input mode");
  }
  if (mode !== undefined && mode !== "" && mode !== "repository") {
    throw new Error(`unsupported PATHWAYS_ROUTER_SHARED_MODE: ${mode}`);
  }
  if (!env.PATHWAYS_ROUTER_NODE_EVIDENCE) {
    throw new Error("PATHWAYS_ROUTER_NODE_EVIDENCE must name the six-runtime evidence file");
  }
  if (!env.PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR) {
    throw new Error(
      "PATHWAYS_ROUTER_SEPTA_OLNEY_CASE_DIR must name the prepared SEPTA Olney case",
    );
  }
}

/**
 * @param {string} rootDir
 * @returns {ReleaseArtifact}
 */
export function createReleaseArtifact(rootDir) {
  const directory = mkdtempSync(join(tmpdir(), "gtfs-release-"));
  try {
    const packed = spawnSync("npm", ["pack", "--pack-destination", directory], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    if (packed.error) throw packed.error;
    if (packed.status !== 0) {
      throw new Error(`npm pack failed: ${(packed.stderr || packed.stdout).trim()}`);
    }
    const tarballs = readdirSync(directory).filter((file) => file.endsWith(".tgz"));
    if (tarballs.length !== 1) {
      throw new Error(`expected one release tarball, found ${tarballs.length}`);
    }
    const tarballPath = join(directory, tarballs[0]);
    return Object.freeze({
      tarballPath,
      sha256: sha256File(tarballPath),
      cleanup() {
        rmSync(directory, { recursive: true, force: true });
      },
    });
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

/**
 * @param {string} rootDir
 * @returns {readonly ReleaseGate[]}
 */
export function releaseGateCommands(rootDir) {
  return [
    Object.freeze({ label: "lint", command: "npm", args: ["run", "lint"], phase: "prepack" }),
    Object.freeze({ label: "checked JavaScript", command: "npm", args: ["run", "typecheck"], phase: "prepack" }),
    Object.freeze({ label: "generated declarations", command: "node", args: ["scripts/build-types.mjs"], phase: "prepack" }),
    Object.freeze({
      label: "unit and release tests",
      command: "node",
      args: ["--test", ...testFiles(rootDir, ["unit", "release"])],
      phase: "prepack",
    }),
    Object.freeze({
      label: "integration and property tests",
      command: "node",
      args: ["--test", ...testFiles(rootDir, ["integration", "property"])],
      phase: "prepack",
    }),
    Object.freeze({
      label: "repository parity",
      command: "node",
      args: ["--test", ...testFiles(rootDir, ["corpus"])],
      phase: "prepack",
    }),
    Object.freeze({
      label: "packed consumers and declarations",
      command: "node",
      args: ["--test", "--test-concurrency=1", ...testFiles(rootDir, ["distribution"])],
      phase: "artifact",
    }),
    Object.freeze({
      label: "packed Chromium",
      command: "npx",
      args: ["playwright", "test", "test/browser/native/native.test.js", "test/browser/bundled/bundled.test.js"],
      phase: "artifact",
    }),
    Object.freeze({
      label: "package inspection",
      command: "node",
      args: ["scripts/package-check.mjs"],
      phase: "artifact",
    }),
  ];
}

/**
 * @param {ReleaseGate} gate
 * @param {{rootDir: string, env: NodeJS.ProcessEnv}} options
 */
export function runCommand(gate, options) {
  const result = spawnSync(gate.command, gate.args, {
    cwd: options.rootDir,
    env: options.env,
    encoding: "utf8",
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.signal !== null) {
    throw new Error(`${gate.label} terminated by ${result.signal}`);
  }
  if (result.status !== 0) {
    throw new Error(`${gate.label} failed with exit ${result.status}`);
  }
}

/**
 * @param {{
 *   rootDir?: string;
 *   env?: NodeJS.ProcessEnv;
 *   artifactFactory?: (rootDir: string) => ReleaseArtifact;
 *   evidenceVerifier?: (evidencePath: string, expectedSha256: string) => unknown;
 *   commandRunner?: (
 *     gate: ReleaseGate,
 *     options: {rootDir: string, env: NodeJS.ProcessEnv},
 *   ) => void;
 * }} [options]
 */
export function runReleaseCheck({
  rootDir = root,
  env = process.env,
  artifactFactory = createReleaseArtifact,
  evidenceVerifier = verifyNodeEvidenceFile,
  commandRunner = runCommand,
} = {}) {
  assertReleaseEnvironment(env);
  const repositoryEnv = { ...env, PATHWAYS_ROUTER_SHARED_MODE: "repository" };
  const commands = releaseGateCommands(rootDir);
  for (const gate of commands.filter((entry) => entry.phase === "prepack")) {
    console.log(`\n== ${gate.label} ==`);
    commandRunner(gate, { rootDir, env: repositoryEnv });
  }

  const artifact = artifactFactory(rootDir);
  try {
    evidenceVerifier(
      resolve(/** @type {string} */ (env.PATHWAYS_ROUTER_NODE_EVIDENCE)),
      artifact.sha256,
    );
    const gateEnv = {
      ...repositoryEnv,
      PATHWAYS_ROUTER_RELEASE_TARBALL: artifact.tarballPath,
      PATHWAYS_ROUTER_RELEASE_TARBALL_SHA256: artifact.sha256,
    };
    for (const gate of commands.filter((entry) => entry.phase === "artifact")) {
      console.log(`\n== ${gate.label} ==`);
      commandRunner(gate, { rootDir, env: gateEnv });
      if (sha256File(artifact.tarballPath) !== artifact.sha256) {
        throw new Error(`release tarball hash changed during ${gate.label}`);
      }
    }
    console.log(`\nRelease check: PASS (${artifact.sha256})`);
    return Object.freeze({ tarballSha256: artifact.sha256 });
  } finally {
    artifact.cleanup();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runReleaseCheck();
  } catch (error) {
    console.error(`Release check: FAIL: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}
