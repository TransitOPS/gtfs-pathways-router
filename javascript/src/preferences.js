// @ts-check

import DecimalImport from "decimal.js";
import { deepCopyAndFreeze } from "./immutable.js";

const Decimal = /** @type {any} */ (DecimalImport);

const PrivateDecimal = Decimal.clone({
  precision: 400,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -7,
  toExpPos: 21,
  maxE: 9e15,
  minE: -9e15,
  modulo: Decimal.ROUND_DOWN,
  crypto: false,
});

/**
 * @param {number} value
 * @param {number} dp
 * @returns {number}
 */
function roundToDecimalPlaces(value, dp) {
  if (Number.isNaN(value)) return NaN;
  if (!Number.isFinite(value)) return value;
  const d = new PrivateDecimal(String(value)).toDecimalPlaces(dp);
  const result = d.toNumber();
  if (result === 0) return 0;
  return result;
}

/**
 * @param {number} value
 * @param {string} field
 * @returns {number}
 */
function normalizeReluctance(value, field) {
  if (Number.isNaN(value)) return NaN;
  if (!Number.isFinite(value)) throw new RangeError(`${field} must be finite`);
  if (value < 0 || value > Number.MAX_VALUE) throw new RangeError(`${field} out of range`);
  const abs = value < 2 ? 2 : value < 10 ? 1 : 0;
  return roundToDecimalPlaces(value, abs);
}

/**
 * @param {number} value
 * @param {string} field
 * @returns {number}
 */
function normalizeSpeed(value, field) {
  if (Number.isNaN(value)) return NaN;
  if (!Number.isFinite(value)) throw new RangeError(`${field} must be finite`);
  if (value < 0 || value > 340) throw new RangeError(`${field} out of range`);
  const clamped = value < 0.1 ? 0.1 : value;
  const dp = clamped < 2 ? 2 : clamped < 10 ? 1 : 0;
  return roundToDecimalPlaces(clamped, dp);
}

/**
 * @param {number} value
 * @param {string} field
 * @returns {number}
 */
function normalizeRatio(value, field) {
  if (Number.isNaN(value)) return NaN;
  if (!Number.isFinite(value)) throw new RangeError(`${field} must be finite`);
  const rounded = roundToDecimalPlaces(value, 3);
  if (rounded < 0 || rounded > 1) throw new RangeError(`${field} out of range`);
  return rounded;
}

/**
 * @typedef {{
 *   readonly walk: {
 *     readonly speed: number;
 *     readonly reluctance: number;
 *     readonly stairsReluctance: number;
 *   };
 *   readonly wheelchair: {
 *     readonly inaccessibleStreetReluctance: number;
 *     readonly maxSlope: number;
 *     readonly slopeExceededReluctance: number;
 *     readonly stairsReluctance: number;
 *     readonly elevator: {
 *       readonly onlyConsiderAccessible: boolean;
 *       readonly unknownCost: number;
 *       readonly inaccessibleCost: number;
 *     };
 *   };
 *   readonly elevator: {
 *     readonly boardCostSeconds: number;
 *     readonly boardSlackSeconds: number;
 *     readonly hopTimeSeconds: number;
 *     readonly reluctance: number;
 *   };
 * }} Preferences
 */

const RAW_DEFAULTS = {
  walk: {
    speed: 1.33,
    reluctance: 2.0,
    stairsReluctance: 2.0,
  },
  wheelchair: {
    inaccessibleStreetReluctance: 25.0,
    maxSlope: 0.083,
    slopeExceededReluctance: 1.0,
    stairsReluctance: 100.0,
    elevator: {
      onlyConsiderAccessible: false,
      unknownCost: 20,
      inaccessibleCost: 3600,
    },
  },
  elevator: {
    boardCostSeconds: 15,
    boardSlackSeconds: 90,
    hopTimeSeconds: 20,
    reluctance: 2.0,
  },
};

export const DEFAULT_PREFERENCES = /** @type {Preferences} */ (
  deepCopyAndFreeze(RAW_DEFAULTS)
);

const NUMERIC_FIELDS = {
  walk: {
    speed: normalizeSpeed,
    reluctance: normalizeReluctance,
    stairsReluctance: normalizeReluctance,
  },
  wheelchair: {
    inaccessibleStreetReluctance: normalizeReluctance,
    maxSlope: normalizeRatio,
    slopeExceededReluctance: normalizeReluctance,
    stairsReluctance: normalizeReluctance,
  },
  elevator: {
    reluctance: normalizeReluctance,
  },
};

const DURATION_FIELDS = new Set(["boardCostSeconds", "boardSlackSeconds", "hopTimeSeconds"]);

/**
 * @param {unknown} value
 * @param {string} field
 * @returns {number}
 */
function validateDuration(value, field) {
  if (typeof value !== "number") throw new TypeError(`${field} must be a primitive number`);
  if (Number.isNaN(value)) throw new TypeError(`${field} must not be NaN`);
  if (!Number.isFinite(value)) throw new TypeError(`${field} must be finite`);
  if (Object.is(value, -0)) throw new TypeError(`${field} must not be -0`);
  if (!Number.isInteger(value)) throw new TypeError(`${field} must be an integer`);
  if (!Number.isSafeInteger(value)) throw new TypeError(`${field} must be a safe integer`);
  if (value < 0) throw new TypeError(`${field} must be non-negative`);
  return value;
}

/**
 * @param {unknown} value
 * @param {string} field
 * @returns {number}
 */
function validateInt32Cost(value, field) {
  if (typeof value !== "number") throw new TypeError(`${field} must be a primitive number`);
  if (Number.isNaN(value)) throw new TypeError(`${field} must not be NaN`);
  if (!Number.isFinite(value)) throw new TypeError(`${field} must be finite`);
  if (!Number.isInteger(value)) throw new TypeError(`${field} must be an integer`);
  if (!Number.isSafeInteger(value)) throw new TypeError(`${field} must be a safe integer`);
  if (value < 0) throw new TypeError(`${field} must be non-negative`);
  if (value > 2147483647) throw new TypeError(`${field} must be within int32 range`);
  return value;
}

/**
 * @param {unknown} value
 * @param {string} field
 * @returns {boolean}
 */
function validateBoolean(value, field) {
  if (typeof value !== "boolean") throw new TypeError(`${field} must be a primitive boolean`);
  return value;
}

/**
 * @param {unknown} value
 * @param {string} field
 * @returns {number}
 */
function validateNumeric(value, field) {
  if (typeof value !== "number") throw new TypeError(`${field} must be a primitive number`);
  return value;
}

/**
 * @param {Record<string, unknown>} [overrides]
 * @returns {Preferences}
 */
export function createPreferences(overrides = {}) {
  if (overrides === null || typeof overrides !== "object" || Array.isArray(overrides)) {
    throw new TypeError("overrides must be a plain object");
  }

  const result = {
    walk: {
      speed: RAW_DEFAULTS.walk.speed,
      reluctance: RAW_DEFAULTS.walk.reluctance,
      stairsReluctance: RAW_DEFAULTS.walk.stairsReluctance,
    },
    wheelchair: {
      inaccessibleStreetReluctance: RAW_DEFAULTS.wheelchair.inaccessibleStreetReluctance,
      maxSlope: RAW_DEFAULTS.wheelchair.maxSlope,
      slopeExceededReluctance: RAW_DEFAULTS.wheelchair.slopeExceededReluctance,
      stairsReluctance: RAW_DEFAULTS.wheelchair.stairsReluctance,
      elevator: {
        onlyConsiderAccessible: RAW_DEFAULTS.wheelchair.elevator.onlyConsiderAccessible,
        unknownCost: RAW_DEFAULTS.wheelchair.elevator.unknownCost,
        inaccessibleCost: RAW_DEFAULTS.wheelchair.elevator.inaccessibleCost,
      },
    },
    elevator: {
      boardCostSeconds: RAW_DEFAULTS.elevator.boardCostSeconds,
      boardSlackSeconds: RAW_DEFAULTS.elevator.boardSlackSeconds,
      hopTimeSeconds: RAW_DEFAULTS.elevator.hopTimeSeconds,
      reluctance: RAW_DEFAULTS.elevator.reluctance,
    },
  };

  const ov = /** @type {Record<string, unknown>} */ (overrides);

  if (ov.walk !== undefined) {
    if (ov.walk === null || typeof ov.walk !== "object" || Array.isArray(ov.walk)) {
      throw new TypeError("overrides.walk must be a plain object");
    }
    const walk = /** @type {Record<string, unknown>} */ (ov.walk);
    for (const key of Object.keys(walk)) {
      const normalizer = NUMERIC_FIELDS.walk[/** @type {keyof typeof NUMERIC_FIELDS.walk} */ (key)];
      if (!normalizer) continue;
      const raw = validateNumeric(walk[key], `walk.${key}`);
      result.walk[/** @type {keyof typeof result.walk} */ (key)] = normalizer(raw, `walk.${key}`);
    }
  }

  if (ov.wheelchair !== undefined) {
    if (ov.wheelchair === null || typeof ov.wheelchair !== "object" || Array.isArray(ov.wheelchair)) {
      throw new TypeError("overrides.wheelchair must be a plain object");
    }
    const wc = /** @type {Record<string, unknown>} */ (ov.wheelchair);
    for (const key of Object.keys(wc)) {
      if (key === "elevator") continue;
      const normalizer =
        NUMERIC_FIELDS.wheelchair[/** @type {keyof typeof NUMERIC_FIELDS.wheelchair} */ (key)];
      if (!normalizer) continue;
      const raw = validateNumeric(wc[key], `wheelchair.${key}`);
      /** @type {any} */ (result.wheelchair)[key] =
        normalizer(raw, `wheelchair.${key}`);
    }

    if (wc.elevator !== undefined) {
      if (wc.elevator === null || typeof wc.elevator !== "object" || Array.isArray(wc.elevator)) {
        throw new TypeError("overrides.wheelchair.elevator must be a plain object");
      }
      const elev = /** @type {Record<string, unknown>} */ (wc.elevator);
      if ("onlyConsiderAccessible" in elev) {
        result.wheelchair.elevator.onlyConsiderAccessible = validateBoolean(
          elev.onlyConsiderAccessible,
          "wheelchair.elevator.onlyConsiderAccessible",
        );
      }
      if ("unknownCost" in elev) {
        result.wheelchair.elevator.unknownCost = validateInt32Cost(
          elev.unknownCost,
          "wheelchair.elevator.unknownCost",
        );
      }
      if ("inaccessibleCost" in elev) {
        result.wheelchair.elevator.inaccessibleCost = validateInt32Cost(
          elev.inaccessibleCost,
          "wheelchair.elevator.inaccessibleCost",
        );
      }
    }
  }

  if (ov.elevator !== undefined) {
    if (ov.elevator === null || typeof ov.elevator !== "object" || Array.isArray(ov.elevator)) {
      throw new TypeError("overrides.elevator must be a plain object");
    }
    const elev = /** @type {Record<string, unknown>} */ (ov.elevator);
    for (const key of Object.keys(elev)) {
      if (DURATION_FIELDS.has(key)) {
        result.elevator[/** @type {keyof typeof result.elevator} */ (key)] = validateDuration(
          elev[key],
          `elevator.${key}`,
        );
      } else if (key === "reluctance") {
        const raw = validateNumeric(elev[key], "elevator.reluctance");
        result.elevator.reluctance = normalizeReluctance(raw, "elevator.reluctance");
      }
    }
  }

  return /** @type {Preferences} */ (deepCopyAndFreeze(result));
}
