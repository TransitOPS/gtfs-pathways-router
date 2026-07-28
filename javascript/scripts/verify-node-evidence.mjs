import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const EVIDENCE_SCHEMA_VERSION = 1;
export const COMMAND_CONTRACT_VERSION = 1;

/**
 * @typedef {{
 *   readonly role: string;
 *   readonly major: number;
 *   readonly floor: string;
 *   readonly exact: boolean;
 * }} NodeRoleRequirement
 */

export const REQUIRED_NODE_ROLES = /** @type {readonly NodeRoleRequirement[]} */ (Object.freeze([
  Object.freeze({ role: "22-floor@22.13.0", major: 22, floor: "22.13.0", exact: true }),
  Object.freeze({ role: "22-latest", major: 22, floor: "22.13.0", exact: false }),
  Object.freeze({ role: "24-floor@24.0.0", major: 24, floor: "24.0.0", exact: true }),
  Object.freeze({ role: "24-latest", major: 24, floor: "24.0.0", exact: false }),
  Object.freeze({ role: "26-floor@26.0.0", major: 26, floor: "26.0.0", exact: true }),
  Object.freeze({ role: "26-latest", major: 26, floor: "26.0.0", exact: false }),
]));

const TOP_LEVEL_KEYS = new Set(["schemaVersion", "records"]);
const RECORD_KEYS = new Set([
  "schemaVersion",
  "role",
  "resolvedVersion",
  "tarballSha256",
  "commandContractVersion",
  "result",
]);

/**
 * @param {Record<string, unknown>} value
 * @param {ReadonlySet<string>} allowed
 * @param {string} label
 */
function assertClosedKeys(value, allowed, label) {
  const extra = Object.keys(value).filter((key) => !allowed.has(key));
  if (extra.length > 0) {
    throw new Error(`${label} has unknown fields: ${extra.join(", ")}`);
  }
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {[number, number, number]}
 */
function parseVersion(value, label) {
  if (typeof value !== "string") {
    throw new Error(`${label} must be a version string`);
  }
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (match === null) {
    throw new Error(`${label} must be an exact Node version`);
  }
  return /** @type {[number, number, number]} */ (match.slice(1).map(Number));
}

/**
 * @param {[number, number, number]} left
 * @param {[number, number, number]} right
 */
function compareVersions(left, right) {
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

/**
 * @param {unknown} value
 * @param {string} label
 */
function assertSha256(value, label) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) {
    throw new Error(`${label} must be a lowercase SHA-256`);
  }
}

/**
 * @param {string} path
 */
export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/**
 * @param {unknown} document
 * @param {string} expectedTarballSha256
 */
export function validateNodeEvidence(document, expectedTarballSha256) {
  assertSha256(expectedTarballSha256, "expected tarball hash");
  if (document === null || typeof document !== "object" || Array.isArray(document)) {
    throw new Error("evidence document must be an object");
  }
  const evidence = /** @type {Record<string, any>} */ (document);
  assertClosedKeys(evidence, TOP_LEVEL_KEYS, "evidence document");
  if (evidence.schemaVersion !== EVIDENCE_SCHEMA_VERSION) {
    throw new Error(`unsupported evidence schema version: ${evidence.schemaVersion}`);
  }
  if (!Array.isArray(evidence.records)) {
    throw new Error("evidence records must be an array");
  }

  const requirements = new Map(REQUIRED_NODE_ROLES.map((entry) => [entry.role, entry]));
  const seen = new Set();

  for (const [index, recordValue] of evidence.records.entries()) {
    const label = `evidence record ${index}`;
    if (recordValue === null || typeof recordValue !== "object" || Array.isArray(recordValue)) {
      throw new Error(`${label} must be an object`);
    }
    const record = /** @type {Record<string, any>} */ (recordValue);
    assertClosedKeys(record, RECORD_KEYS, label);
    if (record.schemaVersion !== EVIDENCE_SCHEMA_VERSION) {
      throw new Error(`${label} has unsupported schema version`);
    }
    if (typeof record.role !== "string" || !requirements.has(record.role)) {
      throw new Error(`${label} has unknown role: ${record.role}`);
    }
    if (seen.has(record.role)) {
      throw new Error(`duplicate Node evidence role: ${record.role}`);
    }
    seen.add(record.role);

    if (record.commandContractVersion !== COMMAND_CONTRACT_VERSION) {
      throw new Error(`${record.role} has stale command contract`);
    }
    if (record.result !== "pass") {
      throw new Error(`${record.role} did not pass`);
    }
    assertSha256(record.tarballSha256, `${record.role} tarball hash`);
    if (record.tarballSha256 !== expectedTarballSha256) {
      throw new Error(`${record.role} is bound to a different tarball`);
    }

    const requirement = requirements.get(record.role);
    if (requirement === undefined) {
      throw new Error(`${label} has unknown role: ${record.role}`);
    }
    const actual = parseVersion(record.resolvedVersion, `${record.role} resolvedVersion`);
    const floor = parseVersion(requirement.floor, `${record.role} floor`);
    if (actual[0] !== requirement.major) {
      throw new Error(`${record.role} resolved the wrong Node major`);
    }
    const comparison = compareVersions(actual, floor);
    if ((requirement.exact && comparison !== 0) || (!requirement.exact && comparison < 0)) {
      throw new Error(`${record.role} resolved below or away from its required floor`);
    }
  }

  const missing = REQUIRED_NODE_ROLES
    .map((entry) => entry.role)
    .filter((role) => !seen.has(role));
  if (missing.length > 0) {
    throw new Error(`missing Node evidence roles: ${missing.join(", ")}`);
  }
  if (evidence.records.length !== REQUIRED_NODE_ROLES.length) {
    throw new Error(`expected exactly ${REQUIRED_NODE_ROLES.length} Node evidence records`);
  }

  return Object.freeze({
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    tarballSha256: expectedTarballSha256,
    roles: Object.freeze([...seen]),
  });
}

/**
 * @param {string[]} argv
 */
function parseArgs(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith("--") || value === undefined) {
      throw new Error("usage: verify-node-evidence.mjs --evidence <path> (--tarball <path> | --sha256 <hash>)");
    }
    args.set(key, value);
  }
  return args;
}

/**
 * @param {string} evidencePath
 * @param {string} expectedTarballSha256
 */
export function verifyNodeEvidenceFile(evidencePath, expectedTarballSha256) {
  const document = JSON.parse(readFileSync(evidencePath, "utf8"));
  return validateNodeEvidence(document, expectedTarballSha256);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const evidencePath = args.get("--evidence");
    const tarballPath = args.get("--tarball");
    const suppliedHash = args.get("--sha256");
    if (!evidencePath || (tarballPath === undefined) === (suppliedHash === undefined)) {
      throw new Error("provide --evidence and exactly one of --tarball or --sha256");
    }
    const expectedHash = tarballPath
      ? sha256File(tarballPath)
      : /** @type {string} */ (suppliedHash);
    verifyNodeEvidenceFile(evidencePath, expectedHash);
    console.log("Node evidence: PASS");
  } catch (error) {
    console.error(`Node evidence: FAIL: ${error instanceof Error ? error.message : error}`);
    process.exitCode = 1;
  }
}
