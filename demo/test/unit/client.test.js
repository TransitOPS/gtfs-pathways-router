import { test } from "node:test";
import assert from "node:assert/strict";
import { createPipelineClient } from "../../web/src/client.js";

class FakeWorker {
  constructor() {
    this.posted = [];
    this.onmessage = null;
    this.onerror = null;
    this.terminated = false;
  }
  postMessage(msg) {
    this.posted.push(msg);
  }
  terminate() {
    this.terminated = true;
  }
  respond(msg) {
    this.onmessage({ data: msg });
  }
  fireError() {
    this.onerror(new Error("worker crashed"));
  }
}

class ThrowingWorker {
  constructor() {
    throw new Error("no workers here");
  }
}

test("two concurrent requests resolve to their own responses by id", async () => {
  const worker = new FakeWorker();
  const client = createPipelineClient("unused.js", () => worker);

  const p1 = client.load(new Blob(["a"]));
  const p2 = client.load(new Blob(["b"]));

  assert.equal(worker.posted.length, 2);
  const id1 = worker.posted[0].id;
  const id2 = worker.posted[1].id;
  assert.notEqual(id1, id2);

  worker.respond({ id: id2, ok: true, result: { sessionId: "s2" } });
  worker.respond({ id: id1, ok: true, result: { sessionId: "s1" } });

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.sessionId, "s1");
  assert.equal(r2.sessionId, "s2");
});

test("progress message reaches only the callback of its own request", async () => {
  const worker = new FakeWorker();
  const client = createPipelineClient("unused.js", () => worker);

  const progress1 = [];
  const progress2 = [];
  const p1 = client.load(new Blob(["a"]), (stage, done, total) => {
    progress1.push({ stage, done, total });
  });
  const p2 = client.load(new Blob(["b"]), (stage, done, total) => {
    progress2.push({ stage, done, total });
  });

  const id1 = worker.posted[0].id;
  const id2 = worker.posted[1].id;

  worker.respond({
    id: id1,
    event: "progress",
    stage: "parsing",
    done: 1,
    total: 6,
  });
  worker.respond({
    id: id2,
    event: "progress",
    stage: "building",
    done: 3,
    total: 6,
  });
  worker.respond({
    id: id1,
    event: "progress",
    stage: "loading",
    done: 2,
    total: 6,
  });

  worker.respond({ id: id1, ok: true, result: { sessionId: "s1" } });
  worker.respond({ id: id2, ok: true, result: { sessionId: "s2" } });

  await Promise.all([p1, p2]);

  assert.equal(progress1.length, 2);
  assert.equal(progress1[0].stage, "parsing");
  assert.equal(progress1[1].stage, "loading");
  assert.equal(progress2.length, 1);
  assert.equal(progress2[0].stage, "building");
});

test("worker error event rejects all pending requests with worker_terminated", async () => {
  const worker = new FakeWorker();
  const client = createPipelineClient("unused.js", () => worker);

  const p1 = client.load(new Blob(["a"]));
  const p2 = client.capabilities();

  worker.fireError();

  await assert.rejects(p1, (err) => {
    assert.equal(err.code, "worker_terminated");
    return true;
  });
  await assert.rejects(p2, (err) => {
    assert.equal(err.code, "worker_terminated");
    return true;
  });
});

test("terminate() rejects pending requests and further calls reject", async () => {
  const worker = new FakeWorker();
  const client = createPipelineClient("unused.js", () => worker);

  const p1 = client.load(new Blob(["a"]));
  client.terminate();

  assert.equal(worker.terminated, true);

  await assert.rejects(p1, (err) => {
    assert.equal(err.code, "worker_terminated");
    return true;
  });

  await assert.rejects(client.load(new Blob(["b"])), (err) => {
    assert.equal(err.code, "worker_terminated");
    return true;
  });
  await assert.rejects(client.cancel("s1"), (err) => {
    assert.equal(err.code, "worker_terminated");
    return true;
  });
  await assert.rejects(client.release("s1"), (err) => {
    assert.equal(err.code, "worker_terminated");
    return true;
  });
  await assert.rejects(client.capabilities(), (err) => {
    assert.equal(err.code, "worker_terminated");
    return true;
  });
});

test("Worker constructor that throws surfaces as worker_unavailable", async () => {
  const client = createPipelineClient("unused.js", () => new ThrowingWorker());

  await assert.rejects(client.load(new Blob(["a"])), (err) => {
    assert.equal(err.code, "worker_unavailable");
    return true;
  });
});

test("error response rejects with reconstructed PipelineError", async () => {
  const worker = new FakeWorker();
  const client = createPipelineClient("unused.js", () => worker);

  const p = client.load(new Blob(["a"]));
  const id = worker.posted[0].id;

  worker.respond({
    id,
    ok: false,
    error: { code: "zip_bad_eocd", message: "Bad EOCD", detail: { offset: 0 } },
  });

  await assert.rejects(p, (err) => {
    assert.equal(err.code, "zip_bad_eocd");
    assert.equal(err.message, "Bad EOCD");
    assert.deepEqual(err.detail, { offset: 0 });
    return true;
  });
});

test("cancel and release post correct message shapes", async () => {
  const worker = new FakeWorker();
  const client = createPipelineClient("unused.js", () => worker);

  const pCancel = client.cancel("sess-1");
  const cancelId = worker.posted[0].id;
  assert.deepEqual(worker.posted[0], {
    id: cancelId,
    type: "cancel",
    sessionId: "sess-1",
  });
  worker.respond({ id: cancelId, ok: true, result: null });
  await pCancel;

  const pRelease = client.release("sess-2");
  const releaseId = worker.posted[1].id;
  assert.deepEqual(worker.posted[1], {
    id: releaseId,
    type: "release",
    sessionId: "sess-2",
  });
  worker.respond({ id: releaseId, ok: true, result: null });
  await pRelease;
});

test("capabilities resolves with result object", async () => {
  const worker = new FakeWorker();
  const client = createPipelineClient("unused.js", () => worker);

  const p = client.capabilities();
  const id = worker.posted[0].id;
  assert.equal(worker.posted[0].type, "capabilities");
  worker.respond({ id, ok: true, result: { deflateRaw: true } });

  const result = await p;
  assert.deepEqual(result, { deflateRaw: true });
});
