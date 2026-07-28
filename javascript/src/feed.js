// @ts-check

import { deepCopyAndFreeze, createTokenStorage } from "./immutable.js";
import { createDiagnostic } from "./diagnostics.js";
import { DuplicateEntityError, InvalidHandleError, RowShapeError } from "./errors.js";

/**
 * @typedef {Readonly<{
 *   severity: "error" | "warning";
 *   code: string;
 *   entityType: string;
 *   entityId: string | null;
 *   message: string;
 *   detail: Readonly<Record<string, unknown>> | null;
 * }>} PublicDiagnostic
 */

const { token, store, retrieve } = createTokenStorage();

const STOP_FIELDS = [
  "stop_id", "stop_name", "stop_code", "stop_desc", "stop_lat",
  "stop_lon", "location_type", "wheelchair_boarding", "level_id", "parent_station",
];

const PATHWAY_FIELDS = [
  "pathway_id", "from_stop_id", "to_stop_id", "pathway_mode",
  "is_bidirectional", "traversal_time", "length", "stair_count",
  "max_slope", "signposted_as", "reversed_signposted_as",
];

const LEVEL_FIELDS = ["level_id", "level_index", "level_name"];

const INTEGER_RE = /^[+-]?[0-9]+$/;
const BINARY64_RE = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
const TRIM_RE = /^[ \t]+|[ \t]+$/g;

const INT32_MIN = -2147483648n;
const INT32_MAX = 2147483647n;

const VALID_ENDPOINT_TYPES = new Set([0, 2, 3, 4]);
const VALID_PATHWAY_MODES = new Set([1, 2, 3, 4, 5, 6, 7]);
const VALID_WHEELCHAIR = new Set([0, 1, 2]);

export class Feed {
  /** @type {undefined} */
  #brand;
  /** @param {unknown} t */
  constructor(t) {
    if (t !== token) {
      throw new InvalidHandleError("Feed");
    }
    Object.freeze(this);
  }
}

/**
 * @param {unknown} handle
 * @returns {Record<string, any>}
 */
export function unwrapFeed(handle) {
  if (!(handle instanceof Feed)) {
    throw new InvalidHandleError("Feed");
  }
  const record = retrieve(token, handle);
  if (record === undefined) {
    throw new InvalidHandleError("Feed");
  }
  return /** @type {Record<string, any>} */ (record);
}

/**
 * @param {Record<string, any>} record
 * @returns {Feed}
 */
export function createFeed(record) {
  const handle = new Feed(token);
  store(token, handle, record);
  return handle;
}

/**
 * @param {unknown} row
 * @param {string} entityType
 * @param {number} index
 * @param {string[]} fields
 */
function validateRowShape(row, entityType, index, fields) {
  if (row === null || typeof row !== "object" || Array.isArray(row)) {
    throw new RowShapeError(entityType, index, "", "row is not a plain object");
  }
  const proto = Object.getPrototypeOf(row);
  if (proto !== Object.prototype && proto !== null) {
    throw new RowShapeError(entityType, index, "", "row prototype is not Object.prototype or null");
  }
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(row, field)) {
      const desc = Object.getOwnPropertyDescriptor(row, field);
      if (desc && (desc.get !== undefined || desc.set !== undefined)) {
        throw new RowShapeError(entityType, index, field, "accessor descriptor on recognized field");
      }
    }
  }
}

/**
 * @param {unknown} value
 * @returns {string | null | undefined}
 */
function normalizeText(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.replace(TRIM_RE, "");
  if (trimmed === "") {
    return null;
  }
  return trimmed;
}

/**
 * @param {unknown} value
 * @param {boolean} allowBoolean
 * @returns {number | null | undefined}
 */
function normalizeInteger(value, allowBoolean = false) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "boolean") {
    if (allowBoolean) {
      return value ? 1 : 0;
    }
    return undefined;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < -2147483648 || value > 2147483647) {
      return undefined;
    }
    return value === 0 ? 0 : value;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.replace(TRIM_RE, "");
  if (trimmed === "") {
    return null;
  }
  if (!INTEGER_RE.test(trimmed)) {
    return undefined;
  }
  const big = BigInt(trimmed);
  if (big < INT32_MIN || big > INT32_MAX) {
    return undefined;
  }
  return Number(big);
}

/**
 * @param {unknown} value
 * @returns {number | null | undefined}
 */
function normalizeBinary64(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return undefined;
    }
    return value === 0 ? 0 : value;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.replace(TRIM_RE, "");
  if (trimmed === "") {
    return null;
  }
  if (!BINARY64_RE.test(trimmed)) {
    return undefined;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    return undefined;
  }
  return num === 0 ? 0 : num;
}

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function optionalText(value) {
  const result = normalizeText(value);
  return result === undefined ? null : result;
}

/**
 * @param {Record<string, unknown>} row
 * @param {string} entityType
 * @param {number} index
 * @returns {{ record: object, id: string } | null}
 */
function normalizeStop(row, entityType, index) {
  const rawId = row["stop_id"];
  const id = normalizeText(rawId);
  if (id === undefined) {
    throw new RowShapeError(entityType, index, "stop_id", "malformed text value");
  }
  if (id === null) {
    throw new RowShapeError(entityType, index, "stop_id", "required field is absent");
  }

  const name = optionalText(row["stop_name"]);
  const code = optionalText(row["stop_code"]);
  const desc = optionalText(row["stop_desc"]);

  const latRaw = normalizeBinary64(row["stop_lat"]);
  const lat = latRaw === undefined ? null : latRaw;

  const lonRaw = normalizeBinary64(row["stop_lon"]);
  const lon = lonRaw === undefined ? null : lonRaw;

  const locRaw = normalizeInteger(row["location_type"]);
  const locationType = locRaw === undefined || locRaw === null ? 0 : locRaw;

  const wheelRaw = normalizeInteger(row["wheelchair_boarding"]);
  const wheelchairMalformed = wheelRaw === undefined;
  const wheelchair = wheelchairMalformed || wheelRaw === null ? 0 : wheelRaw;

  const levelId = optionalText(row["level_id"]);
  const parentStation = optionalText(row["parent_station"]);

  return {
    id,
    record: Object.freeze({
      stopId: id,
      stopName: name !== null ? name : "",
      stopCode: code,
      stopDesc: desc,
      stopLat: lat,
      stopLon: lon,
      locationType,
      wheelchairBoarding: wheelchair,
      wheelchairMalformed,
      levelId,
      parentStation,
    }),
  };
}

/**
 * @param {Record<string, unknown>} row
 * @param {string} entityType
 * @param {number} index
 * @returns {{ record: object, id: string | null, malformedMode?: boolean, malformedWheelchair?: boolean } | null}
 */
function normalizePathway(row, entityType, index) {
  const rawId = row["pathway_id"];
  const id = normalizeText(rawId);
  if (id === undefined) {
    throw new RowShapeError(entityType, index, "pathway_id", "malformed text value");
  }

  const fromStopId = normalizeText(row["from_stop_id"]);
  if (fromStopId === undefined) {
    throw new RowShapeError(entityType, index, "from_stop_id", "malformed text value");
  }
  if (fromStopId === null) {
    throw new RowShapeError(entityType, index, "from_stop_id", "required field is absent");
  }

  const toStopId = normalizeText(row["to_stop_id"]);
  if (toStopId === undefined) {
    throw new RowShapeError(entityType, index, "to_stop_id", "malformed text value");
  }
  if (toStopId === null) {
    throw new RowShapeError(entityType, index, "to_stop_id", "required field is absent");
  }

  const modeRaw = normalizeInteger(row["pathway_mode"]);
  const malformedMode = modeRaw === undefined;
  const pathwayMode = malformedMode || modeRaw === null ? 1 : modeRaw;

  const bidirRaw = normalizeInteger(row["is_bidirectional"], true);
  const isBidirectional = bidirRaw === undefined || bidirRaw === null ? 0 : bidirRaw;

  const ttRaw = normalizeInteger(row["traversal_time"]);
  const traversalTime = ttRaw === undefined ? null : ttRaw;

  const lenRaw = normalizeBinary64(row["length"]);
  const length = lenRaw === undefined ? null : lenRaw;

  const scRaw = normalizeInteger(row["stair_count"]);
  const stairCount = scRaw === undefined ? null : scRaw;

  const msRaw = normalizeBinary64(row["max_slope"]);
  const maxSlope = msRaw === undefined ? null : msRaw;

  const signpostedAs = optionalText(row["signposted_as"]);
  const reversedSignpostedAs = optionalText(row["reversed_signposted_as"]);

  return {
    id,
    malformedMode,
    record: Object.freeze({
      pathwayId: id,
      fromStopId,
      toStopId,
      pathwayMode,
      isBidirectional,
      traversalTime,
      length,
      stairCount,
      maxSlope,
      signpostedAs,
      reversedSignpostedAs,
    }),
  };
}

/**
 * @param {Record<string, unknown>} row
 * @param {string} entityType
 * @param {number} index
 * @returns {{ record: object, id: string } | null}
 */
function normalizeLevel(row, entityType, index) {
  const rawId = row["level_id"];
  const id = normalizeText(rawId);
  if (id === undefined) {
    throw new RowShapeError(entityType, index, "level_id", "malformed text value");
  }
  if (id === null) {
    throw new RowShapeError(entityType, index, "level_id", "required field is absent");
  }

  const levelIndex = normalizeBinary64(row["level_index"]);
  if (levelIndex === undefined) {
    throw new RowShapeError(entityType, index, "level_index", "malformed binary64 value");
  }
  if (levelIndex === null) {
    throw new RowShapeError(entityType, index, "level_index", "required field is absent");
  }

  const levelName = normalizeText(row["level_name"]);
  if (levelName === undefined) {
    throw new RowShapeError(entityType, index, "level_name", "malformed text value");
  }

  return {
    id,
    record: Object.freeze({
      levelId: id,
      levelIndex,
      levelName,
    }),
  };
}

/**
 * @param {string} id
 * @returns {boolean}
 */
function isWellFormedId(id) {
  return id.isWellFormed();
}

/**
 * @param {Map<string, object>} existing
 * @param {string} id
 * @param {object} record
 * @param {string} entityType
 */
function insertOrDeduplicate(existing, id, record, entityType) {
  const prev = existing.get(id);
  if (prev === undefined) {
    existing.set(id, record);
    return;
  }
  if (recordsEqual(prev, record)) {
    return;
  }
  throw new DuplicateEntityError(entityType, id);
}

/**
 * @param {object} a
 * @param {object} b
 * @returns {boolean}
 */
function recordsEqual(a, b) {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    const va = /** @type {Record<string, unknown>} */ (a)[key];
    const vb = /** @type {Record<string, unknown>} */ (b)[key];
    if (typeof va === "string" && typeof vb === "string") {
      if (va !== vb) return false;
    } else if (typeof va === "number" && typeof vb === "number") {
      if (!Object.is(va, vb)) return false;
    } else if (va !== vb) {
      return false;
    }
  }
  return true;
}

/**
 * @param {{
 *   stops: Iterable<Record<string, unknown>>;
 *   pathways: Iterable<Record<string, unknown>>;
 *   levels?: Iterable<Record<string, unknown>>;
 * }} input
 * @returns {{ feed: Feed, diagnostics: readonly PublicDiagnostic[] }}
 */
export function loadFeed(input) {
  /** @type {Map<string, Record<string, any>>} */
  const stops = new Map();
  /** @type {Map<string, Record<string, any>>} */
  const pathways = new Map();
  /** @type {Map<string, Record<string, any>>} */
  const levels = new Map();
  /** @type {PublicDiagnostic[]} */
  const diagnostics = [];

  let stopIndex = 0;
  for (const row of input.stops) {
    validateRowShape(row, "stops", stopIndex, STOP_FIELDS);
    const result = normalizeStop(/** @type {Record<string, unknown>} */ (row), "stops", stopIndex);
    if (result !== null) {
      if (!isWellFormedId(result.id)) {
        diagnostics.push(createDiagnostic({
          severity: "warning",
          code: "ill_formed_id",
          entityType: "stops",
          entityId: null,
          message: "Entity id is not valid UTF-8",
          detail: null,
        }));
      } else {
        insertOrDeduplicate(stops, result.id, result.record, "stops");
      }
    }
    stopIndex++;
  }

  let levelIndex = 0;
  const levelIter = input.levels ?? [];
  for (const row of levelIter) {
    validateRowShape(row, "levels", levelIndex, LEVEL_FIELDS);
    const result = normalizeLevel(/** @type {Record<string, unknown>} */ (row), "levels", levelIndex);
    if (result !== null) {
      if (!isWellFormedId(result.id)) {
        diagnostics.push(createDiagnostic({
          severity: "warning",
          code: "ill_formed_id",
          entityType: "levels",
          entityId: null,
          message: "Entity id is not valid UTF-8",
          detail: null,
        }));
      } else {
        insertOrDeduplicate(levels, result.id, result.record, "levels");
      }
    }
    levelIndex++;
  }

  /** @type {Array<{ id: string | null, record: object, malformedMode?: boolean }>} */
  const parsedPathways = [];
  let pathwayIndex = 0;
  for (const row of input.pathways) {
    validateRowShape(row, "pathways", pathwayIndex, PATHWAY_FIELDS);
    const result = normalizePathway(/** @type {Record<string, unknown>} */ (row), "pathways", pathwayIndex);
    if (result !== null) {
      parsedPathways.push(result);
    }
    pathwayIndex++;
  }

  for (const { id, record, malformedMode } of parsedPathways) {
    if (id === null) {
      diagnostics.push(createDiagnostic({
        severity: "error",
        code: "blank_pathway_id",
        entityType: "pathways",
        entityId: null,
        message: "pathway has blank pathway_id",
        detail: null,
      }));
      continue;
    }

    if (!isWellFormedId(id)) {
      diagnostics.push(createDiagnostic({
        severity: "warning",
        code: "ill_formed_id",
        entityType: "pathways",
        entityId: null,
        message: "Entity id is not valid UTF-8",
        detail: null,
      }));
      continue;
    }

    const rec = /** @type {Record<string, unknown>} */ (record);
    const fromId = /** @type {string} */ (rec.fromStopId);
    const toId = /** @type {string} */ (rec.toStopId);
    const mode = /** @type {number} */ (rec.pathwayMode);

    if (!isWellFormedId(fromId) || !isWellFormedId(toId)) {
      diagnostics.push(createDiagnostic({
        severity: "warning",
        code: "ill_formed_id",
        entityType: "pathways",
        entityId: id,
        message: "Entity id is not valid UTF-8",
        detail: null,
      }));
      continue;
    }

    if (!stops.has(fromId) || !stops.has(toId)) {
      diagnostics.push(createDiagnostic({
        severity: "error",
        code: "missing_endpoint",
        entityType: "pathways",
        entityId: id,
        message: `pathway '${id}' references unknown stop`,
        detail: Object.freeze({ from_stop_id: fromId, to_stop_id: toId }),
      }));
      continue;
    }

    const fromStop = /** @type {Record<string, unknown>} */ (stops.get(fromId));
    const toStop = /** @type {Record<string, unknown>} */ (stops.get(toId));
    const fromLocType = /** @type {number} */ (fromStop.locationType);
    const toLocType = /** @type {number} */ (toStop.locationType);

    if (!VALID_ENDPOINT_TYPES.has(fromLocType) || !VALID_ENDPOINT_TYPES.has(toLocType)) {
      diagnostics.push(createDiagnostic({
        severity: "error",
        code: "invalid_endpoint_location_type",
        entityType: "pathways",
        entityId: id,
        message: `pathway '${id}' has endpoint with invalid location_type`,
        detail: null,
      }));
      continue;
    }

    if (malformedMode || !VALID_PATHWAY_MODES.has(mode)) {
      diagnostics.push(createDiagnostic({
        severity: "warning",
        code: "unknown_pathway_mode",
        entityType: "pathways",
        entityId: id,
        message: `pathway '${id}' has unknown pathway_mode ${mode}`,
        detail: null,
      }));
    }

    insertOrDeduplicate(pathways, id, record, "pathways");
  }

  for (const [id, record] of stops) {
    const rec = /** @type {Record<string, unknown>} */ (record);
    const lat = rec.stopLat;
    const lon = rec.stopLon;
    const wheelchair = /** @type {number} */ (rec.wheelchairBoarding);
    const locationType = /** @type {number} */ (rec.locationType);
    const levelId = /** @type {string | null} */ (rec.levelId);
    const parentStation = /** @type {string | null} */ (rec.parentStation);

    if (lat === null || lon === null) {
      diagnostics.push(createDiagnostic({
        severity: "warning",
        code: "missing_coordinate",
        entityType: "stops",
        entityId: id,
        message: `stop '${id}' is missing coordinates`,
        detail: null,
      }));
    }

    if (rec.wheelchairMalformed || !VALID_WHEELCHAIR.has(wheelchair)) {
      diagnostics.push(createDiagnostic({
        severity: "warning",
        code: "invalid_wheelchair_boarding",
        entityType: "stops",
        entityId: id,
        message: `stop '${id}' has invalid wheelchair_boarding ${wheelchair}`,
        detail: null,
      }));
    }

    if (levelId !== null && !levels.has(levelId)) {
      diagnostics.push(createDiagnostic({
        severity: "warning",
        code: "unresolvable_level",
        entityType: "stops",
        entityId: id,
        message: `stop '${id}' references unknown level '${levelId}'`,
        detail: null,
      }));
    }

    if (locationType === 4 && parentStation === null) {
      diagnostics.push(createDiagnostic({
        severity: "warning",
        code: "orphan_boarding_area",
        entityType: "stops",
        entityId: id,
        message: `boarding area '${id}' has no parent_station`,
        detail: null,
      }));
    }
  }

  const feedRecord = Object.freeze({
    stops: new Map(stops),
    pathways: new Map(pathways),
    levels: new Map(levels),
  });

  const feed = createFeed(feedRecord);
  const frozenDiagnostics = /** @type {readonly PublicDiagnostic[]} */ (
    deepCopyAndFreeze(diagnostics)
  );

  return { feed, diagnostics: frozenDiagnostics };
}
