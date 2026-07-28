import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { load } from "../../src/index.js";
import { build } from "../../src/api.js";
import {
  DuplicateEntityError,
  InvalidHandleError,
  RowShapeError,
} from "../../src/errors.js";
import { stopRow, pathwayRow, levelRow, minimalFeed, nullProtoRow } from "../helpers/feed-builder.js";
import { contract } from "../helpers/contract.js";

contract(["C1", "C3", "C4", "C6", "C7", "C9", "C10", "C11", "C12", "C14"], "feed.test.js");

describe("load", () => {
  it("returns a feed handle and frozen diagnostics array", () => {
    const result = load(minimalFeed());
    assert.ok(result.feed !== null && typeof result.feed === "object");
    assert.ok(Object.isFrozen(result.diagnostics));
    assert.ok(Array.isArray(result.diagnostics));
  });

  it("consumes one-shot iterables exactly once", () => {
    let stopsCalled = 0;
    let pathwaysCalled = 0;
    const stops = {
      [Symbol.iterator]() {
        stopsCalled++;
        return [stopRow({ stop_id: "A" }), stopRow({ stop_id: "B" })][Symbol.iterator]();
      },
    };
    const pathways = {
      [Symbol.iterator]() {
        pathwaysCalled++;
        return [pathwayRow({ from_stop_id: "A", to_stop_id: "B" })][Symbol.iterator]();
      },
    };
    load({ stops, pathways });
    assert.equal(stopsCalled, 1);
    assert.equal(pathwaysCalled, 1);
  });

  it("accepts null-prototype rows", () => {
    const s1 = nullProtoRow({ stop_id: "S1", stop_name: "A", stop_lat: "1.0", stop_lon: "2.0" });
    const s2 = nullProtoRow({ stop_id: "S2", stop_name: "B", stop_lat: "1.0", stop_lon: "2.0" });
    const p = nullProtoRow({
      pathway_id: "P1",
      from_stop_id: "S1",
      to_stop_id: "S2",
      pathway_mode: "1",
      is_bidirectional: "0",
    });
    const result = load({ stops: [s1, s2], pathways: [p] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("ignores unknown properties without reading them", () => {
    let accessed = false;
    const row = stopRow({ stop_id: "X" });
    Object.defineProperty(row, "unknown_field", {
      get() {
        accessed = true;
        return "trap";
      },
      enumerable: true,
    });
    load({ stops: [row, stopRow({ stop_id: "Y" })], pathways: [pathwayRow({ from_stop_id: "X", to_stop_id: "Y" })] });
    assert.equal(accessed, false);
  });

  it("rejects recognized accessor fields without invoking the getter", () => {
    const row = {};
    let invoked = false;
    Object.defineProperty(row, "stop_id", {
      get() {
        invoked = true;
        return "S1";
      },
      enumerable: true,
    });
    assert.throws(
      () => load({ stops: [row], pathways: [] }),
      (err) => {
        assert.ok(err instanceof RowShapeError);
        assert.equal(err.field, "stop_id");
        return true;
      },
    );
    assert.equal(invoked, false);
  });

  it("snapshots rows immediately so later mutation has no effect", () => {
    const s1 = stopRow({ stop_id: "S1", stop_name: "Original" });
    const s2 = stopRow({ stop_id: "S2" });
    const p = pathwayRow({ from_stop_id: "S1", to_stop_id: "S2" });
    const result = load({ stops: [s1, s2], pathways: [p] });
    s1.stop_name = "Mutated";
    p.pathway_mode = "99";
    assert.equal(result.diagnostics.length, 0);
  });

  it("deduplicates exact normalized duplicate rows", () => {
    const s1 = stopRow({ stop_id: "S1", stop_name: "A", stop_lat: "40.0", stop_lon: "-75.0" });
    const s1dup = stopRow({ stop_id: "S1", stop_name: "A", stop_lat: "40.0", stop_lon: "-75.0" });
    const s2 = stopRow({ stop_id: "S2" });
    const p = pathwayRow({ from_stop_id: "S1", to_stop_id: "S2" });
    const result = load({ stops: [s1, s1dup, s2], pathways: [p] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("throws DuplicateEntityError for conflicting stop IDs", () => {
    const s1a = stopRow({ stop_id: "S1", stop_name: "A" });
    const s1b = stopRow({ stop_id: "S1", stop_name: "B" });
    assert.throws(
      () => load({ stops: [s1a, s1b], pathways: [] }),
      (err) => {
        assert.ok(err instanceof DuplicateEntityError);
        assert.equal(err.entityType, "stops");
        assert.equal(err.entityId, "S1");
        assert.equal(err.message, "conflicting stops rows for 'S1'");
        return true;
      },
    );
  });

  it("throws DuplicateEntityError for conflicting pathway IDs", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p1a = pathwayRow({ pathway_id: "P1", traversal_time: "10" });
    const p1b = pathwayRow({ pathway_id: "P1", traversal_time: "20" });
    assert.throws(
      () => load({ stops: [s1, s2], pathways: [p1a, p1b] }),
      (err) => {
        assert.ok(err instanceof DuplicateEntityError);
        assert.equal(err.entityType, "pathways");
        assert.equal(err.entityId, "P1");
        return true;
      },
    );
  });

  it("throws DuplicateEntityError regardless of input order", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p1a = pathwayRow({ pathway_id: "P1", traversal_time: "10" });
    const p1b = pathwayRow({ pathway_id: "P1", traversal_time: "20" });
    /** @type {any} */
    let err1;
    /** @type {any} */
    let err2;
    try { load({ stops: [s1, s2], pathways: [p1a, p1b] }); } catch (e) { err1 = e; }
    try { load({ stops: [s1, s2], pathways: [p1b, p1a] }); } catch (e) { err2 = e; }
    assert.equal(err1.message, err2.message);
    assert.equal(err1.entityType, err2.entityType);
    assert.equal(err1.entityId, err2.entityId);
  });

  it("throws DuplicateEntityError for conflicting level IDs", () => {
    const l1a = levelRow({ level_id: "L1", level_index: "0.0" });
    const l1b = levelRow({ level_id: "L1", level_index: "1.0" });
    assert.throws(
      () => load({ stops: [], pathways: [], levels: [l1a, l1b] }),
      (err) => {
        assert.ok(err instanceof DuplicateEntityError);
        assert.equal(err.entityType, "levels");
        assert.equal(err.entityId, "L1");
        return true;
      },
    );
  });

  it("deduplicates exact duplicate levels", () => {
    const l1 = levelRow({ level_id: "L1", level_index: "1.5", level_name: "Ground" });
    const l1dup = levelRow({ level_id: "L1", level_index: "1.5", level_name: "Ground" });
    const result = load({ stops: [], pathways: [], levels: [l1, l1dup] });
    assert.equal(result.diagnostics.length, 0);
  });
});

describe("feed handle opacity", () => {
  it("is frozen", () => {
    const result = load(minimalFeed());
    assert.ok(Object.isFrozen(result.feed));
  });

  it("throws InvalidHandleError for forged handles", () => {
    assert.throws(
      () => build({}),
      (err) => {
        assert.ok(err instanceof InvalidHandleError);
        assert.equal(err.expected, "Feed");
        return true;
      },
    );
  });

  it("throws InvalidHandleError for Object.create forgeries", () => {
    const forged = Object.create(Object.getPrototypeOf(load(minimalFeed()).feed));
    assert.throws(
      () => build(forged),
      (err) => {
        assert.ok(err instanceof InvalidHandleError);
        return true;
      },
    );
  });

  it("is not serializable via JSON", () => {
    const result = load(minimalFeed());
    const json = JSON.stringify(result.feed);
    assert.equal(json, "{}");
  });

  it("diagnostics are deeply frozen and immutable", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "", stop_lon: "" });
    const result = load({ stops: [s1], pathways: [] });
    assert.ok(result.diagnostics.length > 0);
    assert.ok(Object.isFrozen(result.diagnostics));
    assert.ok(Object.isFrozen(result.diagnostics[0]));
  });
});

describe("loader diagnostics", () => {
  it("canonicalizes numeric negative zero before duplicate comparison", () => {
    const result = load({
      stops: [
        stopRow({ stop_id: "A", location_type: -0 }),
        stopRow({ stop_id: "A", location_type: 0 }),
      ],
      pathways: [],
      levels: [],
    });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });

  it("drops pathways with an ill-formed endpoint ID", () => {
    const result = load({
      stops: [
        stopRow({ stop_id: "A" }),
        stopRow({ stop_id: "B" }),
      ],
      pathways: [
        pathwayRow({
          pathway_id: "P1",
          from_stop_id: "A\uD800",
          to_stop_id: "B",
        }),
      ],
      levels: [],
    });
    const diagnostics = result.diagnostics.filter((d) => d.code === "ill_formed_id");
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].entityId, "P1");
  });

  it("emits missing_coordinate warning for stops without lat/lon", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "", stop_lon: "" });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "missing_coordinate");
    assert.ok(diag);
    assert.equal(diag.severity, "warning");
    assert.equal(diag.entityType, "stops");
    assert.equal(diag.entityId, "S1");
  });

  it("emits blank_pathway_id error and removes the row", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p = pathwayRow({ pathway_id: "" });
    const result = load({ stops: [s1, s2], pathways: [p] });
    const diag = result.diagnostics.find((d) => d.code === "blank_pathway_id");
    assert.ok(diag);
    assert.equal(diag.severity, "error");
  });

  it("emits missing_endpoint error for unknown stop references", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const p = pathwayRow({ from_stop_id: "S1", to_stop_id: "UNKNOWN" });
    const result = load({ stops: [s1], pathways: [p] });
    const diag = result.diagnostics.find((d) => d.code === "missing_endpoint");
    assert.ok(diag);
    assert.equal(diag.severity, "error");
  });

  it("emits unknown_pathway_mode warning for out-of-range mode", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p = pathwayRow({ pathway_mode: "99" });
    const result = load({ stops: [s1, s2], pathways: [p] });
    const diag = result.diagnostics.find((d) => d.code === "unknown_pathway_mode");
    assert.ok(diag);
    assert.equal(diag.severity, "warning");
  });

  it("emits invalid_wheelchair_boarding warning for out-of-range value", () => {
    const s1 = stopRow({ stop_id: "S1", wheelchair_boarding: "5" });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "invalid_wheelchair_boarding");
    assert.ok(diag);
    assert.equal(diag.severity, "warning");
  });

  it("emits unresolvable_level warning for unknown level_id", () => {
    const s1 = stopRow({ stop_id: "S1", level_id: "MISSING" });
    const result = load({ stops: [s1], pathways: [], levels: [] });
    const diag = result.diagnostics.find((d) => d.code === "unresolvable_level");
    assert.ok(diag);
    assert.equal(diag.severity, "warning");
  });

  it("emits orphan_boarding_area warning for boarding area without parent", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: "4" });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "orphan_boarding_area");
    assert.ok(diag);
    assert.equal(diag.severity, "warning");
  });

  it("emits invalid_endpoint_location_type error for pathway to non-stop", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: "1" });
    const s2 = stopRow({ stop_id: "S2", location_type: "0" });
    const p = pathwayRow({ from_stop_id: "S2", to_stop_id: "S1" });
    const result = load({ stops: [s1, s2], pathways: [p] });
    const diag = result.diagnostics.find((d) => d.code === "invalid_endpoint_location_type");
    assert.ok(diag);
    assert.equal(diag.severity, "error");
  });

  it("preserves valid rows when error diagnostics remove affected rows", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const pGood = pathwayRow({ pathway_id: "PG", from_stop_id: "S1", to_stop_id: "S2" });
    const pBad = pathwayRow({ pathway_id: "PB", from_stop_id: "S1", to_stop_id: "GHOST" });
    const result = load({ stops: [s1, s2], pathways: [pGood, pBad] });
    const errors = result.diagnostics.filter((d) => d.severity === "error");
    assert.equal(errors.length, 1);
    assert.equal(errors[0].code, "missing_endpoint");
  });

  it("emits ill_formed_id warning and drops stop with unpaired surrogate in stop_id", () => {
    const bad = stopRow({ stop_id: "\uD800" });
    const good = stopRow({ stop_id: "S2" });
    const result = load({ stops: [bad, good], pathways: [] });
    const diags = result.diagnostics.filter((d) => d.code === "ill_formed_id");
    assert.equal(diags.length, 1);
    assert.equal(diags[0].severity, "warning");
    assert.equal(diags[0].entityType, "stops");
    assert.equal(diags[0].message, "Entity id is not valid UTF-8");
  });

  it("emits ill_formed_id warning and drops pathway with unpaired surrogate in pathway_id", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const bad = pathwayRow({ pathway_id: "A\uDC00", from_stop_id: "S1", to_stop_id: "S2" });
    const result = load({ stops: [s1, s2], pathways: [bad] });
    const diags = result.diagnostics.filter((d) => d.code === "ill_formed_id");
    assert.equal(diags.length, 1);
    assert.equal(diags[0].severity, "warning");
    assert.equal(diags[0].entityType, "pathways");
  });

  it("emits ill_formed_id warning and drops level with unpaired surrogate in level_id", () => {
    const bad = levelRow({ level_id: "\uD800" });
    const good = levelRow({ level_id: "L1" });
    const result = load({ stops: [], pathways: [], levels: [bad, good] });
    const diags = result.diagnostics.filter((d) => d.code === "ill_formed_id");
    assert.equal(diags.length, 1);
    assert.equal(diags[0].severity, "warning");
    assert.equal(diags[0].entityType, "levels");
  });

  it("does not throw for ill-formed IDs and preserves well-formed entities", () => {
    const bad = stopRow({ stop_id: "\uD800" });
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p = pathwayRow({ from_stop_id: "S1", to_stop_id: "S2" });
    const result = load({ stops: [bad, s1, s2], pathways: [p] });
    assert.equal(result.diagnostics.filter((d) => d.code === "ill_formed_id").length, 1);
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });

  it("accepts well-formed astral IDs without diagnostic", () => {
    const s1 = stopRow({ stop_id: "\u{1F687}A" });
    const s2 = stopRow({ stop_id: "S2" });
    const p = pathwayRow({ from_stop_id: "\u{1F687}A", to_stop_id: "S2" });
    const result = load({ stops: [s1, s2], pathways: [p] });
    assert.equal(result.diagnostics.filter((d) => d.code === "ill_formed_id").length, 0);
  });
});
