import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { deepCopyAndFreeze, createTokenStorage } from "../../src/immutable.js";

describe("deepCopyAndFreeze", () => {
  it("freezes a flat object", () => {
    const result = deepCopyAndFreeze({ a: 1, b: "two" });
    assert.ok(Object.isFrozen(result));
    assert.equal(result.a, 1);
    assert.equal(result.b, "two");
  });

  it("recursively freezes nested objects", () => {
    const result = deepCopyAndFreeze({ nested: { deep: { value: 42 } } });
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.nested));
    assert.ok(Object.isFrozen(result.nested.deep));
    assert.equal(result.nested.deep.value, 42);
  });

  it("recursively freezes nested arrays", () => {
    const result = deepCopyAndFreeze({ items: [1, [2, 3]] });
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result.items));
    assert.ok(Object.isFrozen(result.items[1]));
    assert.deepEqual(result.items, [1, [2, 3]]);
  });

  it("isolates from the original input", () => {
    const input = { a: { b: 1 }, arr: [1, 2] };
    const result = deepCopyAndFreeze(input);
    input.a.b = 999;
    input.arr.push(3);
    assert.equal(result.a.b, 1);
    assert.deepEqual(result.arr, [1, 2]);
  });

  it("handles null and primitives", () => {
    assert.equal(deepCopyAndFreeze(null), null);
    assert.equal(deepCopyAndFreeze(42), 42);
    assert.equal(deepCopyAndFreeze("str"), "str");
    assert.equal(deepCopyAndFreeze(undefined), undefined);
    assert.equal(deepCopyAndFreeze(true), true);
  });

  it("freezes arrays of objects", () => {
    const result = deepCopyAndFreeze([{ x: 1 }, { y: 2 }]);
    assert.ok(Object.isFrozen(result));
    assert.ok(Object.isFrozen(result[0]));
    assert.ok(Object.isFrozen(result[1]));
  });

  it("preserves null detail values", () => {
    const result = deepCopyAndFreeze({ detail: null });
    assert.ok(Object.isFrozen(result));
    assert.equal(result.detail, null);
  });
});

describe("createTokenStorage", () => {
  it("creates a token-guarded storage pair", () => {
    const { token, store, retrieve } = createTokenStorage();
    const record = { internal: true };
    const key = {};
    store(token, key, record);
    assert.equal(retrieve(token, key), record);
  });

  it("rejects wrong tokens on store", () => {
    const { token, store } = createTokenStorage();
    const other = { fake: true };
    assert.throws(() => store(other, {}, {}), TypeError);
  });

  it("rejects wrong tokens on retrieve", () => {
    const { token, store, retrieve } = createTokenStorage();
    const key = {};
    store(token, key, { data: 1 });
    assert.throws(() => retrieve({ fake: true }, key), TypeError);
  });

  it("returns undefined for unknown keys", () => {
    const { token, retrieve } = createTokenStorage();
    assert.equal(retrieve(token, {}), undefined);
  });
});
