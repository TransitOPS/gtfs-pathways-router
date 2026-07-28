import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { COMPATIBILITY } from "../../src/compat.js";

describe("COMPATIBILITY", () => {
  it("exposes contract C1-C152", () => {
    assert.equal(COMPATIBILITY.contract.first, 1);
    assert.equal(COMPATIBILITY.contract.last, 152);
    assert.equal(COMPATIBILITY.contract.count, 152);
  });

  it("exposes divergences D1-D9", () => {
    assert.equal(COMPATIBILITY.divergences.first, 1);
    assert.equal(COMPATIBILITY.divergences.last, 9);
    assert.equal(COMPATIBILITY.divergences.count, 9);
  });

  it("exposes ordering-v1", () => {
    assert.equal(COMPATIBILITY.ordering, "ordering-v1");
  });

  it("exposes corpus format 1", () => {
    assert.equal(COMPATIBILITY.corpus, 1);
  });

  it("exposes the pinned OTP identity", () => {
    assert.equal(
      COMPATIBILITY.otp.commit,
      "e72f02dcf071292eb5c82e03eb3613a30cf3a9ed",
    );
    assert.equal(COMPATIBILITY.otp.serializationVersionId, 244);
  });

  it("is deeply frozen", () => {
    assert.ok(Object.isFrozen(COMPATIBILITY));
    assert.ok(Object.isFrozen(COMPATIBILITY.contract));
    assert.ok(Object.isFrozen(COMPATIBILITY.divergences));
    assert.ok(Object.isFrozen(COMPATIBILITY.otp));
  });

  it("is not coupled to package version 0.1.0", () => {
    const values = JSON.stringify(COMPATIBILITY);
    assert.ok(!values.includes("0.1.0"));
  });
});
