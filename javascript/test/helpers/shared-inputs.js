import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const JS_ROOT = join(__dirname, "../..");

const CANONICAL_PATHS = Object.freeze({
  contract: join(JS_ROOT, "../CONTRACT.md"),
  porting: join(JS_ROOT, "../PORTING.md"),
  otpPin: join(JS_ROOT, "../corpus/otp-pin.json"),
  orderingVectors: join(JS_ROOT, "../corpus/vectors/ordering-v1.json"),
  casesDir: join(JS_ROOT, "../corpus/cases"),
});

const VECTOR_PATH = CANONICAL_PATHS.orderingVectors;

function loadVectors() {
  let raw;
  try {
    raw = readFileSync(VECTOR_PATH, "utf8");
  } catch {
    throw new Error(`ordering-v1 vectors not found at ${VECTOR_PATH}`);
  }

  const data = JSON.parse(raw);

  if (data.format !== 1) {
    throw new Error(`unsupported ordering-v1 format: ${data.format}`);
  }
  if (data.ordering_version !== "ordering-v1") {
    throw new Error(`unsupported ordering version: ${data.ordering_version}`);
  }

  const normative = data.normative;
  if (!normative || !Array.isArray(normative.encode) || !Array.isArray(normative.reject) ||
      !Array.isArray(normative.order) || !Array.isArray(normative.weight_encode)) {
    throw new Error("ordering-v1 vectors missing required normative sections");
  }

  const conformance = data.conformance;
  if (!conformance || !Array.isArray(conformance.encode)) {
    throw new Error("ordering-v1 vectors missing conformance.encode");
  }

  return Object.freeze({
    normative: Object.freeze({
      encode: Object.freeze(normative.encode.map(Object.freeze)),
      reject: Object.freeze(normative.reject.map(Object.freeze)),
      order: Object.freeze(normative.order.map(Object.freeze)),
      weight_encode: Object.freeze(normative.weight_encode.map(Object.freeze)),
    }),
    conformance: Object.freeze({
      encode: Object.freeze(conformance.encode.map(Object.freeze)),
    }),
  });
}

export const orderingVectors = loadVectors();

/** @param {string} hex */
export function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

/** @param {Uint8Array} bytes */
export function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function resolveMode() {
  const raw = process.env.PATHWAYS_ROUTER_SHARED_MODE;
  if (raw === undefined || raw === "" || raw === "repository") return "repository";
  if (raw === "standalone") return "standalone";
  throw new Error(`unsupported PATHWAYS_ROUTER_SHARED_MODE: ${raw}`);
}

export const SHARED_MODE = resolveMode();

export function assertCanonicalPathsExist() {
  const missing = [];
  for (const [label, p] of Object.entries(CANONICAL_PATHS)) {
    if (!existsSync(p)) missing.push(`${label}: ${p}`);
  }
  if (missing.length > 0) {
    throw new Error(`canonical shared inputs missing:\n  ${missing.join("\n  ")}`);
  }
}

const EXPECTED_OTP_COMMIT = "e72f02dcf071292eb5c82e03eb3613a30cf3a9ed";
const EXPECTED_SERIALIZATION_VERSION = 244;
const EXPECTED_ORDERING_VERSION = "ordering-v1";
const EXPECTED_CONTRACT_COUNT = 152;
const EXPECTED_DIVERGENCE_COUNT = 9;

export function loadOtpPin() {
  const raw = readFileSync(CANONICAL_PATHS.otpPin, "utf8");
  const pin = JSON.parse(raw);
  if (pin.commit !== EXPECTED_OTP_COMMIT) {
    throw new Error(`OTP pin commit mismatch: expected ${EXPECTED_OTP_COMMIT}, got ${pin.commit}`);
  }
  if (pin.serialization_version_id !== EXPECTED_SERIALIZATION_VERSION) {
    throw new Error(`OTP serialization version mismatch: expected ${EXPECTED_SERIALIZATION_VERSION}, got ${pin.serialization_version_id}`);
  }
  if (pin.ordering_version !== EXPECTED_ORDERING_VERSION) {
    throw new Error(`OTP ordering version mismatch: expected ${EXPECTED_ORDERING_VERSION}, got ${pin.ordering_version}`);
  }
  return Object.freeze(pin);
}

/** @param {string} markdown */
export function parseContractRegistry(markdown) {
  const lines = markdown.split("\n");
  const rows = [];
  let inContractTable = false;
  let inDivergenceTable = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("## Contract Registry")) {
      inContractTable = true;
      inDivergenceTable = false;
      continue;
    }
    if (trimmed.startsWith("## Divergences")) {
      inContractTable = false;
      inDivergenceTable = true;
      continue;
    }
    if (trimmed.startsWith("## ") && !trimmed.startsWith("## Contract") && !trimmed.startsWith("## Divergences")) {
      inContractTable = false;
      inDivergenceTable = false;
      continue;
    }

    if (inContractTable && trimmed.startsWith("|") && !trimmed.startsWith("| id") && !trimmed.startsWith("| ---")) {
      const cells = splitTableRow(trimmed);
      if (cells.length < 5) continue;
      const id = cells[0].trim();
      if (!/^C\d+$/.test(id)) continue;
      const scope = cells[cells.length - 3].trim();
      const verified = cells[cells.length - 2].trim();
      rows.push(Object.freeze({ id, scope, verified }));
    }

    if (inDivergenceTable && trimmed.startsWith("|") && !trimmed.startsWith("| ID") && !trimmed.startsWith("| ---")) {
      const cells = splitTableRow(trimmed);
      if (cells.length < 2) continue;
      const id = cells[0].trim();
      if (!/^D\d+$/.test(id)) continue;
      rows.push(Object.freeze({ id, scope: "divergence", verified: "documented" }));
    }
  }

  return Object.freeze(rows);
}

/** @param {string} line */
function splitTableRow(line) {
  const stripped = line.replace(/^\|/, "").replace(/\|$/, "");
  const cells = [];
  let current = "";
  let inBacktick = false;
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === "`") {
      inBacktick = !inBacktick;
      current += ch;
    } else if (ch === "|" && !inBacktick) {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells;
}

export function loadContractRegistry() {
  const markdown = readFileSync(CANONICAL_PATHS.contract, "utf8");
  const rows = parseContractRegistry(markdown);
  const contractRows = rows.filter((r) => r.id.startsWith("C"));
  const divergenceRows = rows.filter((r) => r.id.startsWith("D"));
  if (contractRows.length !== EXPECTED_CONTRACT_COUNT) {
    throw new Error(`CONTRACT.md has ${contractRows.length} contract rows, expected ${EXPECTED_CONTRACT_COUNT}`);
  }
  if (divergenceRows.length !== EXPECTED_DIVERGENCE_COUNT) {
    throw new Error(`CONTRACT.md has ${divergenceRows.length} divergence rows, expected ${EXPECTED_DIVERGENCE_COUNT}`);
  }
  return Object.freeze({ rows, contractRows, divergenceRows });
}

/** @param {string} ref */
export function normalizeContractRef(ref) {
  const match = /^(C\d+)/.exec(ref);
  if (!match) return null;
  return match[1];
}

const VALID_SOURCES = new Set([
  "hand-computed",
  "otp-capture",
  "official-septa-gtfs+pinned-otp",
  "reference-only",
]);

/**
 * @param {any} data
 * @param {string} filePath
 */
export function decodeQueryV1(data, filePath) {
  if (data.version !== 1) {
    throw new Error(`${filePath}: unsupported query version: ${data.version}`);
  }
  if (typeof data.id !== "string" || data.id.length === 0) {
    throw new Error(`${filePath}: missing or invalid query id`);
  }
  if (typeof data.execution !== "string") {
    throw new Error(`${filePath}: missing execution field`);
  }
  if (data.execution !== "library" && data.execution !== "reference-only") {
    throw new Error(`${filePath}: unsupported execution: ${data.execution}`);
  }
  if (!data.request || typeof data.request !== "object") {
    throw new Error(`${filePath}: missing request object`);
  }
  if (typeof data.request.from !== "string" || typeof data.request.to !== "string") {
    throw new Error(`${filePath}: request.from and request.to must be strings`);
  }
  if (!data.expected || typeof data.expected !== "object") {
    throw new Error(`${filePath}: missing expected object`);
  }
  if (!VALID_SOURCES.has(data.expected.source)) {
    throw new Error(`${filePath}: unsupported expected.source: ${data.expected.source}`);
  }
  if (!Array.isArray(data.contract_items)) {
    throw new Error(`${filePath}: missing contract_items array`);
  }
  for (const item of data.contract_items) {
    if (typeof item !== "string" || !/^C\d+(\.\d+)?$/.test(item)) {
      throw new Error(`${filePath}: invalid contract_item: ${item}`);
    }
  }
  if (data.expected.source === "reference-only") {
    if (data.expected.error !== "no_route") {
      throw new Error(`${filePath}: reference-only cases must have expected.error = "no_route"`);
    }
  } else {
    if (data.expected.itinerary === undefined && data.expected.error === undefined) {
      throw new Error(`${filePath}: non-reference-only case must have expected.itinerary or expected.error`);
    }
  }
  return data;
}

/** @param {string} str */
export function snakeToCamel(str) {
  return str.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
}

/** @param {unknown} snakePrefs */
export function mapPreferences(snakePrefs) {
  if (!snakePrefs || typeof snakePrefs !== "object") return undefined;
  /** @type {Record<string, any>} */
  const result = {};
  for (const [sectionKey, sectionVal] of Object.entries(snakePrefs)) {
    if (sectionVal === null || typeof sectionVal !== "object") {
      result[snakeToCamel(sectionKey)] = sectionVal;
      continue;
    }
    /** @type {Record<string, any>} */
    const mapped = {};
    for (const [k, v] of Object.entries(sectionVal)) {
      if (v !== null && typeof v === "object" && !Array.isArray(v)) {
        /** @type {Record<string, any>} */
        const nested = {};
        for (const [nk, nv] of Object.entries(v)) {
          nested[snakeToCamel(nk)] = nv;
        }
        mapped[snakeToCamel(k)] = nested;
      } else {
        mapped[snakeToCamel(k)] = v;
      }
    }
    result[snakeToCamel(sectionKey)] = mapped;
  }
  return result;
}

/** @param {string} dir */
function collectQueryFiles(dir) {
  const queriesDir = join(dir, "queries");
  if (!existsSync(queriesDir)) return [];
  const files = readdirSync(queriesDir).filter((f) => f.endsWith(".json")).sort();
  return files.map((f) => join(queriesDir, f));
}

export function loadCorpusCases() {
  const casesDir = CANONICAL_PATHS.casesDir;
  if (!existsSync(casesDir)) {
    throw new Error(`corpus cases directory not found: ${casesDir}`);
  }

  const syntheticDir = join(casesDir, "synthetic");
  const externalDir = join(casesDir, "external");
  /** @type {any[]} */
  const cases = [];

  if (existsSync(syntheticDir)) {
    for (const entry of readdirSync(syntheticDir).sort()) {
      const caseDir = join(syntheticDir, entry);
      if (!statSync(caseDir).isDirectory()) continue;
      const metaPath = join(caseDir, "meta.json");
      const meta = JSON.parse(readFileSync(metaPath, "utf8"));
      const queryFiles = collectQueryFiles(caseDir);
      const queries = queryFiles.map((qf) => {
        const raw = JSON.parse(readFileSync(qf, "utf8"));
        return decodeQueryV1(raw, qf);
      });
      cases.push(Object.freeze({
        tier: "synthetic",
        dir: caseDir,
        meta: Object.freeze(meta),
        queries: Object.freeze(queries),
        feedDir: join(caseDir, "feed"),
      }));
    }
  }

  if (existsSync(externalDir)) {
    for (const entry of readdirSync(externalDir).sort()) {
      const caseDir = join(externalDir, entry);
      if (!statSync(caseDir).isDirectory()) continue;
      const queryFiles = collectQueryFiles(caseDir);
      const queries = queryFiles.map((qf) => {
        const raw = JSON.parse(readFileSync(qf, "utf8"));
        return decodeQueryV1(raw, qf);
      });
      cases.push(Object.freeze({
        tier: "external",
        dir: caseDir,
        meta: null,
        queries: Object.freeze(queries),
        feedDir: null,
      }));
    }
  }

  return Object.freeze(cases);
}

export function assertNoExternalBytes() {
  const externalDir = join(CANONICAL_PATHS.casesDir, "external");
  if (!existsSync(externalDir)) return;
  /** @type {string[]} */
  const violations = [];
  walkForBinary(externalDir, violations);
  if (violations.length > 0) {
    throw new Error(`GTFS/archive/OSM bytes found under corpus/cases/external/:\n  ${violations.join("\n  ")}`);
  }
}

/**
 * @param {string} dir
 * @param {string[]} violations
 */
function walkForBinary(dir, violations) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkForBinary(full, violations);
    } else {
      const ext = entry.split(".").pop()?.toLowerCase() ?? "";
      if (["zip", "gz", "tar", "osm", "pbf", "txt", "csv"].includes(ext) && ext !== "json") {
        violations.push(full);
      }
    }
  }
}
