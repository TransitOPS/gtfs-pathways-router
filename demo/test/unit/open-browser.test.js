import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { openBrowser } from "../../src/open-browser.js";

function fakeChild() {
  const child = new EventEmitter();
  child.unref = () => {};
  return child;
}

test("darwin spawns open with [url]", async () => {
  let captured;
  const spawnFn = (cmd, args, opts) => {
    captured = { cmd, args, opts };
    return fakeChild();
  };
  const result = await openBrowser("http://127.0.0.1:3000", "darwin", spawnFn);
  assert.equal(result, true);
  assert.equal(captured.cmd, "open");
  assert.deepEqual(captured.args, ["http://127.0.0.1:3000"]);
});

test("win32 spawns cmd with /c start", async () => {
  let captured;
  const spawnFn = (cmd, args, opts) => {
    captured = { cmd, args, opts };
    return fakeChild();
  };
  const result = await openBrowser("http://127.0.0.1:8080", "win32", spawnFn);
  assert.equal(result, true);
  assert.equal(captured.cmd, "cmd");
  assert.deepEqual(captured.args, ["/c", "start", "", "http://127.0.0.1:8080"]);
});

test("linux spawns xdg-open with [url]", async () => {
  let captured;
  const spawnFn = (cmd, args, opts) => {
    captured = { cmd, args, opts };
    return fakeChild();
  };
  const result = await openBrowser("http://127.0.0.1:4000", "linux", spawnFn);
  assert.equal(result, true);
  assert.equal(captured.cmd, "xdg-open");
  assert.deepEqual(captured.args, ["http://127.0.0.1:4000"]);
});

test("freebsd spawns xdg-open with [url]", async () => {
  let captured;
  const spawnFn = (cmd, args, opts) => {
    captured = { cmd, args, opts };
    return fakeChild();
  };
  const result = await openBrowser("http://127.0.0.1:5000", "freebsd", spawnFn);
  assert.equal(result, true);
  assert.equal(captured.cmd, "xdg-open");
  assert.deepEqual(captured.args, ["http://127.0.0.1:5000"]);
});

test("spawn options include detached and stdio ignore, unref is called", async () => {
  let captured;
  let unrefCalled = false;
  const spawnFn = (cmd, args, opts) => {
    captured = opts;
    const child = fakeChild();
    child.unref = () => {
      unrefCalled = true;
    };
    return child;
  };
  await openBrowser("http://127.0.0.1:9000", "linux", spawnFn);
  assert.equal(captured.detached, true);
  assert.equal(captured.stdio, "ignore");
  assert.equal(unrefCalled, true);
});

test("spawnFn that throws resolves false without rejecting", async () => {
  const spawnFn = () => {
    throw new Error("spawn ENOENT");
  };
  const result = await openBrowser("http://127.0.0.1:9000", "linux", spawnFn);
  assert.equal(result, false);
});

test("child emitting error event resolves false without rejecting", async () => {
  const spawnFn = () => {
    const child = fakeChild();
    process.nextTick(() => child.emit("error", new Error("spawn ENOENT")));
    return child;
  };
  const result = await openBrowser("http://127.0.0.1:9000", "linux", spawnFn);
  assert.equal(result, false);
});
