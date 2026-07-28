// @ts-check

import { NoPathError, SameOriginAndDestinationError, UnknownElementError } from "./errors.js";
import { loadFeed, unwrapFeed } from "./feed.js";
import { buildGraph, unwrapGraph } from "./graph.js";
import { buildItinerary } from "./itinerary.js";
import { DEFAULT_PREFERENCES } from "./preferences.js";
import { search } from "./search.js";

/**
 * @typedef {Readonly<{
 *   severity: "error" | "warning";
 *   code: string;
 *   entityType: string;
 *   entityId: string | null;
 *   message: string;
 *   detail: Readonly<Record<string, unknown>> | null;
 * }>} Diagnostic
 * @typedef {Readonly<{
 *   relativeDirection: "depart" | "hard_left" | "left" | "slightly_left" | "continue" | "slightly_right" | "right" | "hard_right" | "follow_signs" | "elevator";
 *   streetName: string;
 *   distanceMeters: number;
 *   nameDerived: boolean;
 * }>} PublicStep
 * @typedef {Readonly<{
 *   durationSeconds: number;
 *   distanceMeters: number;
 *   generalizedCost: number;
 *   steps: ReadonlyArray<PublicStep>;
 * }>} PublicItinerary
 */

/**
 * @param {{
 *   stops: Iterable<Record<string, unknown>>;
 *   pathways: Iterable<Record<string, unknown>>;
 *   levels?: Iterable<Record<string, unknown>>;
 * }} input
 * @returns {{ feed: import("./feed.js").Feed, diagnostics: readonly Diagnostic[] }}
 */
export function load(input) {
  if (input === null || typeof input !== "object") {
    throw new TypeError("input must be an object");
  }
  const { stops, pathways, levels } = /** @type {Record<string, unknown>} */ (input);
  if (stops === null || stops === undefined ||
      typeof /** @type {any} */ (stops)[Symbol.iterator] !== "function") {
    throw new TypeError("input.stops must be iterable");
  }
  if (pathways === null || pathways === undefined ||
      typeof /** @type {any} */ (pathways)[Symbol.iterator] !== "function") {
    throw new TypeError("input.pathways must be iterable");
  }
  if (levels !== undefined && levels !== null &&
      typeof /** @type {any} */ (levels)[Symbol.iterator] !== "function") {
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
 * @returns {{ graph: import("./graph.js").Graph, diagnostics: readonly Diagnostic[] }}
 */
export function build(feed) {
  const feedRecord = unwrapFeed(feed);
  return buildGraph(feedRecord);
}

/**
 * @param {import("./graph.js").Graph} graph
 * @param {{
 *   readonly from: string;
 *   readonly to: string;
 *   readonly wheelchair?: boolean;
 *   readonly preferences?: object;
 * }} request
 * @returns {PublicItinerary}
 */
export function plan(graph, request) {
  const record = /** @type {{vertices: Map<string, any>}} */ (unwrapGraph(graph));
  const vertices = record.vertices;

  const from = request.from;
  const to = request.to;

  if (from === to) {
    throw new SameOriginAndDestinationError(from, { diagnostics: [] });
  }

  if (!vertices.has(from)) {
    throw new UnknownElementError(from, "origin", { diagnostics: [] });
  }

  if (!vertices.has(to)) {
    throw new UnknownElementError(to, "destination", { diagnostics: [] });
  }

  const wheelchair = request.wheelchair === true;
  const preferences = request.preferences !== undefined ? request.preferences : DEFAULT_PREFERENCES;

  const result = search(graph, from, to, preferences, wheelchair);

  if (result === null) {
    throw new NoPathError(from, to, { diagnostics: [] });
  }

  return buildItinerary(result.states);
}

/**
 * @param {{
 *   readonly stops: Iterable<Record<string, unknown>>;
 *   readonly pathways: Iterable<Record<string, unknown>>;
 *   readonly levels?: Iterable<Record<string, unknown>>;
 *   readonly from: string;
 *   readonly to: string;
 *   readonly wheelchair?: boolean;
 *   readonly preferences?: object;
 * }} input
 * @returns {Readonly<{itinerary: PublicItinerary, diagnostics: readonly Diagnostic[]}>}
 */
export function route(input) {
  const { feed, diagnostics: loadDiagnostics } = load(input);
  const { graph, diagnostics: buildDiagnostics } = build(feed);

  const accumulated = [...loadDiagnostics, ...buildDiagnostics];

  try {
    const itinerary = plan(graph, {
      from: input.from,
      to: input.to,
      wheelchair: input.wheelchair,
      preferences: input.preferences,
    });
    return /** @type {any} */ (Object.freeze({
      itinerary,
      diagnostics: Object.freeze(accumulated.map((d) => Object.freeze({ ...d }))),
    }));
  } catch (err) {
    if (err instanceof NoPathError || err instanceof SameOriginAndDestinationError || err instanceof UnknownElementError) {
      const frozenDiags = Object.freeze(accumulated.map((d) => Object.freeze({ ...d })));
      if (err instanceof NoPathError) {
        throw new NoPathError(err.from, err.to, { diagnostics: frozenDiags });
      }
      if (err instanceof SameOriginAndDestinationError) {
        throw new SameOriginAndDestinationError(err.elementId, { diagnostics: frozenDiags });
      }
      throw new UnknownElementError(err.elementId, err.role, { diagnostics: frozenDiags });
    }
    throw err;
  }
}
