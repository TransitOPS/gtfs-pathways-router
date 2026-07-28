// @ts-check

import { deepCopyAndFreeze } from "./immutable.js";

export class PathwaysRouterError extends Error {
  /** @type {string} */
  code;

  /**
   * @param {string} message
   * @param {string} code
   */
  constructor(message, code) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    if (new.target === PathwaysRouterError) {
      Object.freeze(this);
    }
  }
}

export class RoutingError extends PathwaysRouterError {
  /**
   * @param {string} message
   * @param {string} code
   */
  constructor(message, code) {
    super(message, code);
    if (new.target === RoutingError) {
      Object.freeze(this);
    }
  }
}

export class NoPathError extends RoutingError {
  /** @type {string} */
  from;
  /** @type {string} */
  to;
  /** @type {readonly unknown[]} */
  diagnostics;

  /**
   * @param {string} from
   * @param {string} to
   * @param {{diagnostics?: readonly unknown[]}} [options]
   */
  constructor(from, to, { diagnostics = [] } = {}) {
    super(`no path from '${from}' to '${to}'`, "no_path");
    this.from = from;
    this.to = to;
    this.diagnostics = /** @type {readonly unknown[]} */ (
      deepCopyAndFreeze([...diagnostics])
    );
    Object.freeze(this);
  }
}

export class SameOriginAndDestinationError extends RoutingError {
  /** @type {string} */
  elementId;
  /** @type {readonly unknown[]} */
  diagnostics;

  /**
   * @param {string} elementId
   * @param {{diagnostics?: readonly unknown[]}} [options]
   */
  constructor(elementId, { diagnostics = [] } = {}) {
    super(`origin and destination are both '${elementId}'`, "same_origin_and_destination");
    this.elementId = elementId;
    this.diagnostics = /** @type {readonly unknown[]} */ (
      deepCopyAndFreeze([...diagnostics])
    );
    Object.freeze(this);
  }
}

export class UnknownElementError extends RoutingError {
  /** @type {string} */
  elementId;
  /** @type {string} */
  role;
  /** @type {readonly unknown[]} */
  diagnostics;

  /**
   * @param {string} elementId
   * @param {string} role
   * @param {{diagnostics?: readonly unknown[]}} [options]
   */
  constructor(elementId, role, { diagnostics = [] } = {}) {
    super(`unknown ${role} element '${elementId}'`, "unknown_element");
    this.elementId = elementId;
    this.role = role;
    this.diagnostics = /** @type {readonly unknown[]} */ (
      deepCopyAndFreeze([...diagnostics])
    );
    Object.freeze(this);
  }
}

export class DuplicateEntityError extends PathwaysRouterError {
  /** @type {string} */
  entityType;
  /** @type {string} */
  entityId;

  /**
   * @param {string} entityType
   * @param {string} entityId
   */
  constructor(entityType, entityId) {
    super(`conflicting ${entityType} rows for '${entityId}'`, "conflicting_duplicate");
    this.entityType = entityType;
    this.entityId = entityId;
    Object.freeze(this);
  }
}

export class InvalidHandleError extends PathwaysRouterError {
  /** @type {string} */
  expected;

  /**
   * @param {"Feed" | "Graph"} expected
   */
  constructor(expected) {
    super(`expected a ${expected} handle returned by the library`, "invalid_handle");
    this.expected = expected;
    Object.freeze(this);
  }
}

export class UnsafeIntegerError extends PathwaysRouterError {
  /** @type {string} */
  field;
  /** @type {string} */
  value;

  /**
   * @param {string} field
   * @param {string} value
   */
  constructor(field, value) {
    super(
      `${field} is outside JavaScript's safe-integer range: ${value}`,
      "unsafe_integer_output",
    );
    this.field = field;
    this.value = value;
    Object.freeze(this);
  }
}

export class NumericOverflowError extends PathwaysRouterError {
  /** @type {string} */
  field;

  /**
   * @param {string} field
   */
  constructor(field) {
    super(`${field} exceeds signed 64-bit range`, "signed_64_overflow");
    this.field = field;
    Object.freeze(this);
  }
}

export class RowShapeError extends PathwaysRouterError {
  /** @type {string} */
  entityType;
  /** @type {number} */
  rowIndex;
  /** @type {string} */
  field;
  /** @type {string} */
  reason;

  /**
   * @param {string} entityType
   * @param {number} rowIndex
   * @param {string} field
   * @param {string} reason
   */
  constructor(entityType, rowIndex, field, reason) {
    super(`invalid ${entityType} row ${rowIndex}: ${reason} at '${field}'`, "invalid_row");
    this.entityType = entityType;
    this.rowIndex = rowIndex;
    this.field = field;
    this.reason = reason;
    Object.freeze(this);
  }
}

const VALID_STAGES = new Set(["resolve", "read", "decode", "csv", "header", "record"]);
const VALID_REASONS = new Set([
  "invalid_url",
  "missing_required_file",
  "read_failed",
  "invalid_utf8",
  "malformed_csv",
  "duplicate_header",
  "missing_header",
  "empty_header",
  "record_width",
]);

export class FeedFileError extends PathwaysRouterError {
  /** @type {string} */
  path;
  /** @type {string} */
  filename;
  /** @type {string} */
  stage;
  /** @type {string} */
  reason;

  /**
   * @param {string} path
   * @param {{stage?: string, reason?: string, cause?: Error}} [options]
   */
  constructor(path, { stage = "resolve", reason = "invalid_url", cause } = {}) {
    if (!VALID_STAGES.has(stage)) {
      throw new TypeError(`invalid FeedFileError stage: ${stage}`);
    }
    if (!VALID_REASONS.has(reason)) {
      throw new TypeError(`invalid FeedFileError reason: ${reason}`);
    }
    const filename = path.split("/").pop() ?? path;
    super(`failed to ${stage} GTFS file '${filename}': ${reason}`, `feed_file_${reason}`);
    this.path = path;
    this.filename = filename;
    this.stage = stage;
    this.reason = reason;
    if (cause !== undefined) {
      this.cause = cause;
    }
    Object.freeze(this);
  }
}
