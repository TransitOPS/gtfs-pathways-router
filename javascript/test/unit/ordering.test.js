import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { encodeVertexKey, encodeEdgeKey, encodeWeight, encodeQueueKey, compareBytes } from "../../src/ordering.js";
import { orderingVectors, hexToBytes, bytesToHex } from "../helpers/shared-inputs.js";

describe("ordering-v1 encode vectors", () => {
  for (const vec of orderingVectors.normative.encode) {
    it(`normative encode: ${vec.id}`, () => {
      const key = vec.key;
      let result;
      if (key.space === "v") {
        result = encodeVertexKey(key);
      } else {
        result = encodeEdgeKey(key);
      }
      assert.equal(bytesToHex(result), vec.bytes_hex);
    });
  }

  for (const vec of orderingVectors.conformance.encode) {
    it(`conformance encode: ${vec.id}`, () => {
      const key = vec.key;
      let result;
      if (key.space === "v") {
        result = encodeVertexKey(key);
      } else {
        result = encodeEdgeKey(key);
      }
      assert.equal(bytesToHex(result), vec.bytes_hex);
    });
  }
});

describe("ordering-v1 reject vectors", () => {
  for (const vec of orderingVectors.normative.reject) {
    if (vec.reason === "ill_formed_unicode") {
      it(`rejects ill-formed unicode: ${vec.id}`, () => {
        const key = vec.key;
        const id = key.id;
        if (id.ill_formed.encoding === "utf16-code-units") {
          const units = id.ill_formed.units_hex;
          const codeUnits = [];
          for (let i = 0; i < units.length; i += 4) {
            codeUnits.push(parseInt(units.slice(i, i + 4), 16));
          }
          const illFormedString = String.fromCharCode(...codeUnits);
          const testKey = { space: key.space, kind: key.kind, id: illFormedString };
          assert.throws(() => encodeVertexKey(testKey));
        } else {
          const bytes = hexToBytes(id.ill_formed.bytes_hex);
          assert.throws(() => new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        }
      });
    } else if (vec.reason === "non_finite_weight") {
      it(`rejects non-finite weight: ${vec.id}`, () => {
        const bitsHex = vec.weight.non_finite_bits_hex;
        const buf = new ArrayBuffer(8);
        const view = new DataView(buf);
        view.setBigUint64(0, BigInt("0x" + bitsHex), false);
        const weight = view.getFloat64(0, false);
        assert.throws(() => encodeWeight(weight));
      });
    }
  }
});

describe("ordering-v1 weight encode vectors", () => {
  for (const vec of orderingVectors.normative.weight_encode) {
    it(`weight encode: ${vec.id}`, () => {
      const result = encodeWeight(vec.weight);
      assert.equal(bytesToHex(result), vec.bytes_hex);
    });
  }
});

describe("ordering-v1 order vectors", () => {
  const encodeById = new Map();
  for (const vec of orderingVectors.normative.encode) {
    const key = vec.key;
    let bytes;
    if (key.space === "v") {
      bytes = encodeVertexKey(key);
    } else {
      bytes = encodeEdgeKey(key);
    }
    encodeById.set(vec.id, bytes);
  }

  for (const vec of orderingVectors.normative.order) {
    it(`order: ${vec.id}`, () => {
      const ids = vec.ascending;
      for (let i = 0; i < ids.length - 1; i++) {
        const a = encodeById.get(ids[i]);
        const b = encodeById.get(ids[i + 1]);
        assert.ok(a !== undefined, `missing vector ${ids[i]}`);
        assert.ok(b !== undefined, `missing vector ${ids[i + 1]}`);
        assert.ok(compareBytes(a, b) < 0, `${ids[i]} should sort before ${ids[i + 1]}`);
        assert.ok(compareBytes(b, a) > 0, `${ids[i + 1]} should sort after ${ids[i]}`);
      }
    });
  }
});

describe("compareBytes", () => {
  it("returns 0 for equal arrays", () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([1, 2, 3]);
    assert.equal(compareBytes(a, b), 0);
  });

  it("returns -1 for prefix", () => {
    const a = new Uint8Array([1, 2]);
    const b = new Uint8Array([1, 2, 3]);
    assert.equal(compareBytes(a, b), -1);
  });

  it("returns 1 for longer prefix", () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([1, 2]);
    assert.equal(compareBytes(a, b), 1);
  });

  it("uses unsigned comparison", () => {
    const a = new Uint8Array([0x00]);
    const b = new Uint8Array([0xff]);
    assert.equal(compareBytes(a, b), -1);
    assert.equal(compareBytes(b, a), 1);
  });

  it("returns 0 for empty arrays", () => {
    assert.equal(compareBytes(new Uint8Array(0), new Uint8Array(0)), 0);
  });
});

describe("encodeQueueKey", () => {
  it("concatenates weight bytes and vertex bytes", () => {
    const vertexBytes = encodeVertexKey({ space: "v", kind: "stop", id: "s1" });
    const weightBytes = encodeWeight(1.0);
    const queueKey = encodeQueueKey(1.0, vertexBytes);
    assert.equal(queueKey.length, 8 + vertexBytes.length);
    assert.deepEqual(queueKey.slice(0, 8), weightBytes);
    assert.deepEqual(queueKey.slice(8), vertexBytes);
  });

  it("rejects NaN weight", () => {
    const vertexBytes = encodeVertexKey({ space: "v", kind: "stop", id: "s1" });
    assert.throws(() => encodeQueueKey(NaN, vertexBytes));
  });

  it("rejects Infinity weight", () => {
    const vertexBytes = encodeVertexKey({ space: "v", kind: "stop", id: "s1" });
    assert.throws(() => encodeQueueKey(Infinity, vertexBytes));
    assert.throws(() => encodeQueueKey(-Infinity, vertexBytes));
  });
});

describe("encodeVertexKey rejects malformed input", () => {
  it("rejects missing space", () => {
    assert.throws(() => encodeVertexKey({ kind: "stop", id: "s1" }));
  });

  it("rejects wrong space", () => {
    assert.throws(() => encodeVertexKey({ space: "e", kind: "stop", id: "s1" }));
  });

  it("rejects unknown kind", () => {
    assert.throws(() => encodeVertexKey({ space: "v", kind: "unknown", id: "s1" }));
  });

  it("rejects missing id for simple vertex", () => {
    assert.throws(() => encodeVertexKey({ space: "v", kind: "stop" }));
  });

  it("rejects non-string id", () => {
    assert.throws(() => encodeVertexKey({ space: "v", kind: "stop", id: 123 }));
  });

  it("rejects elevator_hop without element", () => {
    assert.throws(() => encodeVertexKey({ space: "v", kind: "elevator_hop", pathway_id: "p" }));
  });

  it("rejects elevator_hop without pathway_id", () => {
    assert.throws(() => encodeVertexKey({ space: "v", kind: "elevator_hop", element: { kind: "stop", id: "A" } }));
  });
});

describe("encodeEdgeKey rejects malformed input", () => {
  it("rejects missing space", () => {
    assert.throws(() => encodeEdgeKey({ kind: "pathway", from: { kind: "stop", id: "a" }, to: { kind: "stop", id: "b" }, pathway_id: "p" }));
  });

  it("rejects wrong space", () => {
    assert.throws(() => encodeEdgeKey({ space: "v", kind: "pathway", from: { kind: "stop", id: "a" }, to: { kind: "stop", id: "b" }, pathway_id: "p" }));
  });

  it("rejects pathway without pathway_id", () => {
    assert.throws(() => encodeEdgeKey({ space: "e", kind: "pathway", from: { kind: "stop", id: "a" }, to: { kind: "stop", id: "b" } }));
  });

  it("rejects missing from", () => {
    assert.throws(() => encodeEdgeKey({ space: "e", kind: "elevator_board", to: { kind: "stop", id: "b" } }));
  });

  it("rejects missing to", () => {
    assert.throws(() => encodeEdgeKey({ space: "e", kind: "elevator_board", from: { kind: "stop", id: "a" } }));
  });

  it("rejects unknown edge kind", () => {
    assert.throws(() => encodeEdgeKey({ space: "e", kind: "unknown", from: { kind: "stop", id: "a" }, to: { kind: "stop", id: "b" } }));
  });
});
