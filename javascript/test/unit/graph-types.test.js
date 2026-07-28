import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { Graph, createGraph, unwrapGraph, createVertexRecord, createEdgeRecord, buildAdjacency } from "../../src/graph.js";
import { createFeed } from "../../src/feed.js";
import { InvalidHandleError } from "../../src/errors.js";
import { encodeVertexKey, encodeEdgeKey } from "../../src/ordering.js";

describe("Graph handle", () => {
  it("creates and unwraps a graph handle", () => {
    const record = Object.freeze({ vertices: new Map(), edges: new Map(), adjacency: new Map() });
    const handle = createGraph(record);
    assert.ok(handle !== null && typeof handle === "object");
    const unwrapped = unwrapGraph(handle);
    assert.equal(unwrapped, record);
  });

  it("rejects unwrapping a non-Graph value", () => {
    assert.throws(() => unwrapGraph({}), InvalidHandleError);
    assert.throws(() => unwrapGraph(null), InvalidHandleError);
    assert.throws(() => unwrapGraph(42), InvalidHandleError);
    assert.throws(() => unwrapGraph("graph"), InvalidHandleError);
  });

  it("rejects cross-forgery with Feed handle", () => {
    const feedRecord = Object.freeze({ stops: new Map(), pathways: new Map(), levels: new Map() });
    const feedHandle = createFeed(feedRecord);
    assert.throws(() => unwrapGraph(feedHandle), InvalidHandleError);
  });

  it("Graph handle is frozen", () => {
    const record = Object.freeze({ vertices: new Map(), edges: new Map(), adjacency: new Map() });
    const handle = createGraph(record);
    assert.ok(Object.isFrozen(handle));
  });

  it("Graph constructor rejects external instantiation", () => {
    assert.throws(() => new Graph(Symbol("fake")), InvalidHandleError);
  });
});

describe("vertex records", () => {
  it("creates a vertex record with cached sort bytes", () => {
    const key = { space: "v", kind: "stop", id: "s1" };
    const record = createVertexRecord(key);
    assert.ok(record.sortBytes instanceof Uint8Array);
    assert.equal(record.kind, "stop");
    assert.equal(record.id, "s1");
    const expected = encodeVertexKey(key);
    assert.deepEqual(record.sortBytes, expected);
  });

  it("creates an elevator_hop vertex record", () => {
    const key = { space: "v", kind: "elevator_hop", element: { kind: "stop", id: "A" }, pathway_id: "B:C" };
    const record = createVertexRecord(key);
    assert.equal(record.kind, "elevator_hop");
    assert.deepEqual(record.sortBytes, encodeVertexKey(key));
  });

  it("vertex record is frozen", () => {
    const record = createVertexRecord({ space: "v", kind: "stop", id: "s1" });
    assert.ok(Object.isFrozen(record));
  });
});

describe("edge records", () => {
  it("creates an edge record with cached sort bytes", () => {
    const key = { space: "e", kind: "pathway", from: { kind: "stop", id: "a" }, to: { kind: "stop", id: "b" }, pathway_id: "p1" };
    const record = createEdgeRecord(key);
    assert.ok(record.sortBytes instanceof Uint8Array);
    assert.equal(record.kind, "pathway");
    assert.deepEqual(record.sortBytes, encodeEdgeKey(key));
  });

  it("creates an elevator_board edge record", () => {
    const key = { space: "e", kind: "elevator_board", from: { kind: "stop", id: "a" }, to: { kind: "stop", id: "b" } };
    const record = createEdgeRecord(key);
    assert.equal(record.kind, "elevator_board");
    assert.deepEqual(record.sortBytes, encodeEdgeKey(key));
  });

  it("edge record is frozen", () => {
    const key = { space: "e", kind: "pathway", from: { kind: "stop", id: "a" }, to: { kind: "stop", id: "b" }, pathway_id: "p1" };
    const record = createEdgeRecord(key);
    assert.ok(Object.isFrozen(record));
  });
});

describe("immutable adjacency shells", () => {
  it("buildAdjacency returns frozen arrays of frozen edge records", () => {
    const edgeKey = { space: "e", kind: "pathway", from: { kind: "stop", id: "a" }, to: { kind: "stop", id: "b" }, pathway_id: "p1" };
    const edge = createEdgeRecord(edgeKey);
    const vertexKey = { space: "v", kind: "stop", id: "a" };
    const vertexBytes = encodeVertexKey(vertexKey);

    const adjacency = buildAdjacency(new Map([[bytesToKey(vertexBytes), [edge]]]));
    const list = adjacency.get(bytesToKey(vertexBytes));
    assert.ok(list);
    assert.ok(Object.isFrozen(list));
    assert.ok(Object.isFrozen(list[0]));
  });

  it("adjacency shell is not reachable from public Graph handle", () => {
    const record = Object.freeze({ vertices: new Map(), edges: new Map(), adjacency: new Map() });
    const handle = createGraph(record);
    const keys = Object.keys(handle);
    assert.equal(keys.length, 0);
    assert.equal(Object.getOwnPropertyNames(handle).length, 0);
  });
});

/** @param {Uint8Array} bytes */
function bytesToKey(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}
