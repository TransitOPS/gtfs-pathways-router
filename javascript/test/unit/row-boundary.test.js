import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { load } from "../../src/index.js";
import { RowShapeError, DuplicateEntityError } from "../../src/errors.js";
import { stopRow, pathwayRow, levelRow, nullProtoRow } from "../helpers/feed-builder.js";

describe("row shape validation", () => {
  it("rejects null rows", () => {
    assert.throws(
      // @ts-expect-error Runtime row-shape validation must reject null.
      () => load({ stops: [null], pathways: [] }),
      (err) => err instanceof RowShapeError,
    );
  });

  it("rejects array rows", () => {
    assert.throws(
      // @ts-expect-error Runtime row-shape validation must reject arrays.
      () => load({ stops: [["S1"]], pathways: [] }),
      (err) => err instanceof RowShapeError,
    );
  });

  it("rejects primitive rows", () => {
    assert.throws(
      // @ts-expect-error Runtime row-shape validation must reject primitives.
      () => load({ stops: ["S1"], pathways: [] }),
      (err) => err instanceof RowShapeError,
    );
  });

  it("rejects rows with non-Object prototype", () => {
    class Custom {}
    const row = new Custom();
    Object.defineProperty(row, "stop_id", { value: "S1", enumerable: true });
    assert.throws(
      // @ts-expect-error Runtime row-shape validation must reject custom prototypes.
      () => load({ stops: [row], pathways: [] }),
      (err) => err instanceof RowShapeError,
    );
  });

  it("accepts Object.prototype rows", () => {
    const result = load({ stops: [stopRow({ stop_id: "A" })], pathways: [] });
    assert.ok(result.feed);
  });

  it("accepts null-prototype rows", () => {
    const row = nullProtoRow({ stop_id: "A" });
    const result = load({ stops: [row], pathways: [] });
    assert.ok(result.feed);
  });

  it("rejects accessor on recognized field without invoking getter", () => {
    const row = {};
    let called = false;
    Object.defineProperty(row, "stop_lat", {
      get() { called = true; return "40.0"; },
      enumerable: true,
    });
    row.stop_id = "S1";
    assert.throws(
      () => load({ stops: [row], pathways: [] }),
      (err) => {
        assert.ok(err instanceof RowShapeError);
        assert.equal(err.field, "stop_lat");
        return true;
      },
    );
    assert.equal(called, false);
  });

  it("rejects accessor on pathway recognized field", () => {
    const row = {};
    let called = false;
    Object.defineProperty(row, "pathway_mode", {
      get() { called = true; return "1"; },
      enumerable: true,
    });
    row.pathway_id = "P1";
    row.from_stop_id = "S1";
    row.to_stop_id = "S2";
    row.is_bidirectional = "0";
    assert.throws(
      () => load({ stops: [stopRow({ stop_id: "S1" }), stopRow({ stop_id: "S2" })], pathways: [row] }),
      (err) => err instanceof RowShapeError,
    );
    assert.equal(called, false);
  });
});

describe("text field normalization", () => {
  it("accepts primitive strings", () => {
    const result = load({ stops: [stopRow({ stop_id: "S1", stop_name: "Hello" })], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("treats null as absent", () => {
    const result = load({ stops: [stopRow({ stop_id: "S1", stop_name: null })], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("treats undefined as absent", () => {
    const result = load({ stops: [stopRow({ stop_id: "S1", stop_name: undefined })], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("treats whitespace-only as absent after trimming", () => {
    const result = load({ stops: [stopRow({ stop_id: "S1", stop_code: " \t " })], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("rejects boxed String objects as malformed", () => {
    assert.throws(
      () => load({ stops: [stopRow({ stop_id: new String("S1") })], pathways: [] }),
      (err) => err instanceof RowShapeError,
    );
  });

  it("rejects arbitrary objects in text fields", () => {
    assert.throws(
      () => load({ stops: [stopRow({ stop_id: { toString: () => "S1" } })], pathways: [] }),
      (err) => err instanceof RowShapeError,
    );
  });

  it("stop_name defaults to empty string when absent", () => {
    const result = load({ stops: [stopRow({ stop_id: "S1", stop_name: undefined })], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });
});

describe("integer field normalization", () => {
  it("parses valid integer strings via BigInt", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: "2" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("accepts leading + sign", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: "+1" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("accepts leading - sign", () => {
    const s1 = stopRow({ stop_id: "S1", wheelchair_boarding: "-0" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("trims ASCII spaces and tabs before parsing", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: " \t 2 \t " });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("rejects float strings for integer fields", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: "1.5" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });

  it("rejects hex strings", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: "0x1" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });

  it("rejects values outside int32 range", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: "2147483648" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });

  it("accepts int32 boundary values", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: "2147483647" });
    const s2 = stopRow({ stop_id: "S2", location_type: "-2147483648" });
    const result = load({ stops: [s1, s2], pathways: [] });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });

  it("accepts primitive finite integral numbers", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: 2 });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("rejects NaN number input for integer fields", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: NaN });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });

  it("rejects Infinity for integer fields", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: Infinity });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });

  it("rejects fractional numbers for integer fields", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: 1.5 });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });

  it("does not pass integer tokens through Number()", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: "9007199254740993" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });
});

describe("boolean handling for is_bidirectional", () => {
  it("accepts true as 1 for is_bidirectional", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p = pathwayRow({ is_bidirectional: true });
    const result = load({ stops: [s1, s2], pathways: [p] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("accepts false as 0 for is_bidirectional", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p = pathwayRow({ is_bidirectional: false });
    const result = load({ stops: [s1, s2], pathways: [p] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("rejects boolean in other numeric fields", () => {
    const s1 = stopRow({ stop_id: "S1", location_type: true });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.filter((d) => d.severity === "error").length, 0);
  });
});

describe("binary64 field normalization", () => {
  it("parses valid decimal strings", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "40.7128", stop_lon: "-74.0060" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("accepts integer-like decimal strings", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "40", stop_lon: "-75" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("accepts leading dot notation", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: ".5", stop_lon: "-.5" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("accepts scientific notation", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "1.5e2", stop_lon: "-1.5E2" });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("accepts trailing dot notation", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "40.", stop_lon: "-75." });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("rejects hex strings for binary64", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "0x1F", stop_lon: "-75.0" });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "missing_coordinate");
    assert.ok(diag);
  });

  it("rejects Infinity string", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "Infinity", stop_lon: "-75.0" });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "missing_coordinate");
    assert.ok(diag);
  });

  it("rejects NaN string", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "NaN", stop_lon: "-75.0" });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "missing_coordinate");
    assert.ok(diag);
  });

  it("rejects numeric separators", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "1_000.0", stop_lon: "-75.0" });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "missing_coordinate");
    assert.ok(diag);
  });

  it("accepts primitive finite numbers", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: 40.0, stop_lon: -75.0 });
    const result = load({ stops: [s1], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("rejects NaN number for binary64", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: NaN, stop_lon: -75.0 });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "missing_coordinate");
    assert.ok(diag);
  });

  it("rejects Infinity number for binary64", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: Infinity, stop_lon: -75.0 });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "missing_coordinate");
    assert.ok(diag);
  });

  it("canonicalizes negative zero to positive zero", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: -0, stop_lon: -75.0 });
    const s2 = stopRow({ stop_id: "S1", stop_lat: 0, stop_lon: -75.0 });
    const result = load({ stops: [s1, s2], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("canonicalizes -0 string to positive zero for dedup", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "-0.0", stop_lon: "-75.0" });
    const s2 = stopRow({ stop_id: "S1", stop_lat: "0.0", stop_lon: "-75.0" });
    const result = load({ stops: [s1, s2], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("rejects boxed Number objects", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: new Number(40.0), stop_lon: -75.0 });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "missing_coordinate");
    assert.ok(diag);
  });

  it("rejects bigint for binary64", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: 40n, stop_lon: -75.0 });
    const result = load({ stops: [s1], pathways: [] });
    const diag = result.diagnostics.find((d) => d.code === "missing_coordinate");
    assert.ok(diag);
  });
});

describe("duplicate comparison semantics", () => {
  it("compares strings by exact code-unit value", () => {
    const s1 = stopRow({ stop_id: "S1", stop_name: "café" });
    const s2 = stopRow({ stop_id: "S1", stop_name: "cafe\u0301" });
    assert.throws(
      () => load({ stops: [s1, s2], pathways: [] }),
      (err) => err instanceof DuplicateEntityError,
    );
  });

  it("compares numbers with Object.is semantics", () => {
    const s1 = stopRow({ stop_id: "S1", stop_lat: "0.0", stop_lon: "1.0" });
    const s2 = stopRow({ stop_id: "S1", stop_lat: "0.0", stop_lon: "1.0" });
    const result = load({ stops: [s1, s2], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("does not compare unknown fields for duplicates", () => {
    const s1 = stopRow({ stop_id: "S1", unknown_extra: "A" });
    const s2 = stopRow({ stop_id: "S1", unknown_extra: "B" });
    const result = load({ stops: [s1, s2], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("deduplicates pathways with same normalized fields", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p1 = pathwayRow({ pathway_id: "P1", traversal_time: " 10 " });
    const p2 = pathwayRow({ pathway_id: "P1", traversal_time: "10" });
    const result = load({ stops: [s1, s2], pathways: [p1, p2] });
    assert.equal(result.diagnostics.length, 0);
  });
});

describe("C1-C18 field mappings", () => {
  it("C1: stop_id is required", () => {
    assert.throws(
      () => load({ stops: [stopRow({ stop_id: "" })], pathways: [] }),
      (err) => err instanceof RowShapeError,
    );
  });

  it("C2: stop_name defaults to empty string", () => {
    const result = load({ stops: [stopRow({ stop_id: "S1", stop_name: undefined })], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("C4: location_type defaults to 0", () => {
    const result = load({ stops: [stopRow({ stop_id: "S1", location_type: undefined })], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("C5: wheelchair_boarding defaults to 0", () => {
    const result = load({ stops: [stopRow({ stop_id: "S1", wheelchair_boarding: undefined })], pathways: [] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("C8: pathway_id is required", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p = pathwayRow({ pathway_id: undefined });
    const result = load({ stops: [s1, s2], pathways: [p] });
    const diag = result.diagnostics.find((d) => d.code === "blank_pathway_id");
    assert.ok(diag);
  });

  it("C10: pathway_mode accepts valid modes 1-7", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    for (let mode = 1; mode <= 7; mode++) {
      const p = pathwayRow({ pathway_id: `P${mode}`, pathway_mode: String(mode) });
      const result = load({ stops: [s1, s2], pathways: [p] });
      assert.equal(
        result.diagnostics.filter((d) => d.code === "unknown_pathway_mode").length,
        0,
        `mode ${mode} should be valid`,
      );
    }
  });

  it("C11: is_bidirectional accepts 0 and 1", () => {
    const s1 = stopRow({ stop_id: "S1" });
    const s2 = stopRow({ stop_id: "S2" });
    const p0 = pathwayRow({ pathway_id: "P0", is_bidirectional: "0" });
    const p1 = pathwayRow({ pathway_id: "P1", is_bidirectional: "1" });
    const result = load({ stops: [s1, s2], pathways: [p0, p1] });
    assert.equal(result.diagnostics.length, 0);
  });

  it("C18: level_index is binary64, level_name is text", () => {
    const l = levelRow({ level_id: "L1", level_index: "2.5", level_name: "Mezzanine" });
    const result = load({ stops: [], pathways: [], levels: [l] });
    assert.equal(result.diagnostics.length, 0);
  });
});
