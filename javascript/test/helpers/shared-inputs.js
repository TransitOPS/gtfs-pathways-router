import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const VECTOR_PATH = join(__dirname, "../../../corpus/vectors/ordering-v1.json");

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

export function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes;
}

export function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}
