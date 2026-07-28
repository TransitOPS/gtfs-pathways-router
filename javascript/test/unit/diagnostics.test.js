import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createDiagnostic } from "../../src/diagnostics.js";

describe("createDiagnostic", () => {
  it("creates a frozen diagnostic with exact fields", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "blank_pathway_id",
      entityType: "pathways",
      entityId: null,
      message: "pathway_id is blank",
      detail: null,
    });
    assert.ok(Object.isFrozen(d));
    assert.equal(d.severity, "warning");
    assert.equal(d.code, "blank_pathway_id");
    assert.equal(d.entityType, "pathways");
    assert.equal(d.entityId, null);
    assert.equal(d.message, "pathway_id is blank");
    assert.equal(d.detail, null);
  });

  it("freezes detail objects recursively", () => {
    const detail = { stop_id: "S1", nested: { x: 1 } };
    const d = createDiagnostic({
      severity: "error",
      code: "missing_endpoint",
      entityType: "pathways",
      entityId: "P1",
      message: "missing endpoint",
      detail,
    });
    const frozenDetail = /** @type {any} */ (d.detail);
    assert.ok(Object.isFrozen(d.detail));
    assert.ok(Object.isFrozen(frozenDetail.nested));
    detail.nested.x = 999;
    assert.equal(frozenDetail.nested.x, 1);
  });

  it("produces exact values for blank_pathway_id", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "blank_pathway_id",
      entityType: "pathways",
      entityId: null,
      message: "pathway row has a blank pathway_id; row skipped",
      detail: null,
    });
    assert.equal(d.code, "blank_pathway_id");
    assert.equal(d.severity, "warning");
  });

  it("produces exact values for invalid_endpoint_location_type", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "invalid_endpoint_location_type",
      entityType: "pathways",
      entityId: "P1",
      message: "endpoint has invalid location_type",
      detail: { stop_id: "S1" },
    });
    assert.equal(d.code, "invalid_endpoint_location_type");
  });

  it("produces exact values for missing_endpoint", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "missing_endpoint",
      entityType: "pathways",
      entityId: "P1",
      message: "endpoint not found",
      detail: { stop_id: "S2" },
    });
    assert.equal(d.code, "missing_endpoint");
  });

  it("produces exact values for unknown_pathway_mode", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "unknown_pathway_mode",
      entityType: "pathways",
      entityId: "P1",
      message: "unknown pathway_mode",
      detail: { pathway_mode: 99 },
    });
    assert.equal(d.code, "unknown_pathway_mode");
  });

  it("produces exact values for invalid_wheelchair_boarding", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "invalid_wheelchair_boarding",
      entityType: "stops",
      entityId: "S1",
      message: "invalid wheelchair_boarding",
      detail: { wheelchair_boarding: 5 },
    });
    assert.equal(d.code, "invalid_wheelchair_boarding");
  });

  it("produces exact values for missing_coordinate", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "missing_coordinate",
      entityType: "stops",
      entityId: "S1",
      message: "missing coordinate",
      detail: null,
    });
    assert.equal(d.code, "missing_coordinate");
  });

  it("produces exact values for unresolvable_level", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "unresolvable_level",
      entityType: "stops",
      entityId: "S1",
      message: "unresolvable level",
      detail: { level_id: "L1" },
    });
    assert.equal(d.code, "unresolvable_level");
  });

  it("produces exact values for orphan_boarding_area", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "orphan_boarding_area",
      entityType: "stops",
      entityId: "S1",
      message: "orphan boarding area",
      detail: null,
    });
    assert.equal(d.code, "orphan_boarding_area");
  });

  it("produces exact values for ill_formed_id", () => {
    const d = createDiagnostic({
      severity: "warning",
      code: "ill_formed_id",
      entityType: "stops",
      entityId: null,
      message: "Entity id is not valid UTF-8",
      detail: null,
    });
    assert.equal(d.code, "ill_formed_id");
    assert.equal(d.severity, "warning");
    assert.equal(d.message, "Entity id is not valid UTF-8");
    assert.equal(d.entityId, null);
  });
});
