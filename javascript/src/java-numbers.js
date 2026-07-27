// @ts-check

import { NumericOverflowError, UnsafeIntegerError } from "./errors.js";

const INT64_MAX = 9223372036854775807n;
const INT64_MIN = -9223372036854775808n;
const INT32_MAX = 2147483647;
const INT32_MIN = -2147483648;
const TWO_63 = 2 ** 63;
const NEG_TWO_63 = -(2 ** 63);
const TWO_31 = 2 ** 31;
const NEG_TWO_31 = -(2 ** 31);

/**
 * @param {number} value
 * @returns {bigint}
 */
export function javaDoubleToLong(value) {
  if (Number.isNaN(value)) return 0n;
  if (value >= TWO_63) return INT64_MAX;
  if (value <= NEG_TWO_63) return INT64_MIN;
  return BigInt(Math.trunc(value));
}

/**
 * @param {number} value
 * @returns {number}
 */
export function javaDoubleToInt(value) {
  if (Number.isNaN(value)) return 0;
  if (value >= TWO_31) return INT32_MAX;
  if (value <= NEG_TWO_31) return INT32_MIN;
  return Math.trunc(value) || 0;
}

/**
 * @param {number} value
 * @returns {bigint}
 */
export function javaMathRound(value) {
  if (Number.isNaN(value)) return 0n;
  return javaDoubleToLong(Math.floor(value + 0.5));
}

/**
 * @param {bigint} a
 * @param {bigint} b
 * @returns {bigint}
 */
export function checkedElapsedAdd(a, b) {
  const result = a + b;
  if (result < 0n || result > INT64_MAX) {
    throw new NumericOverflowError("elapsedMs");
  }
  return result;
}

/**
 * @param {bigint} numerator
 * @param {bigint} denominator
 * @returns {bigint}
 */
export function bigintCeilDiv(numerator, denominator) {
  if (numerator === 0n) return 0n;
  return (numerator + denominator - 1n) / denominator;
}

/**
 * @param {string} field
 * @param {bigint} value
 * @returns {number}
 */
export function safeToNumber(field, value) {
  if (value < BigInt(Number.MIN_SAFE_INTEGER) || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new UnsafeIntegerError(field, value.toString());
  }
  return Number(value);
}

/**
 * @param {number} int32Seconds
 * @returns {bigint}
 */
export function traversalTimeToMs(int32Seconds) {
  return 1000n * BigInt(int32Seconds);
}

/**
 * @param {number} lastWeight
 * @returns {bigint}
 */
export function generalizedCost(lastWeight) {
  return (javaMathRound(lastWeight * 100) + 50n) / 100n;
}

/**
 * @param {bigint} elapsedMs
 * @returns {bigint}
 */
export function durationFromElapsedMs(elapsedMs) {
  return (elapsedMs + 999n) / 1000n;
}
