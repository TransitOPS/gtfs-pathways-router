// @ts-check

import { InvalidHandleError } from "./errors.js";
import { loadFeed, unwrapFeed } from "./feed.js";
import { buildGraph } from "./graph.js";

/**
 * @param {{
 *   stops: Iterable<Record<string, unknown>>;
 *   pathways: Iterable<Record<string, unknown>>;
 *   levels?: Iterable<Record<string, unknown>>;
 * }} input
 * @returns {{ feed: import("./feed.js").Feed, diagnostics: readonly object[] }}
 */
export function load(input) {
  if (input === null || typeof input !== "object") {
    throw new TypeError("input must be an object");
  }
  const { stops, pathways, levels } = /** @type {Record<string, unknown>} */ (input);
  if (stops === null || stops === undefined || typeof stops[Symbol.iterator] !== "function") {
    throw new TypeError("input.stops must be iterable");
  }
  if (pathways === null || pathways === undefined || typeof pathways[Symbol.iterator] !== "function") {
    throw new TypeError("input.pathways must be iterable");
  }
  if (levels !== undefined && levels !== null && typeof levels[Symbol.iterator] !== "function") {
    throw new TypeError("input.levels must be iterable when provided");
  }
  return loadFeed({
    stops: /** @type {Iterable<Record<string, unknown>>} */ (stops),
    pathways: /** @type {Iterable<Record<string, unknown>>} */ (pathways),
    levels: levels != null ? /** @type {Iterable<Record<string, unknown>>} */ (levels) : undefined,
  });
}

/**
 * @param {unknown} feed
 * @returns {{ graph: import("./graph.js").Graph, diagnostics: readonly object[] }}
 */
export function build(feed) {
  const feedRecord = unwrapFeed(feed);
  return buildGraph(feedRecord);
}
