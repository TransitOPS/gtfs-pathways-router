import { test } from "node:test";
import assert from "node:assert/strict";
import { readDirectory, readMember } from "../../web/src/zip.js";
import { createBudget, LIMITS } from "../../web/src/limits.js";
import { makeZip } from "../helpers/make-zip.js";

function makeContext(
  claimedSpans = [],
  directorySpan = [0, 0],
  eocdSpan = [0, 0],
  signal,
) {
  return { claimedSpans, directorySpan, eocdSpan, signal };
}

test("stored member extracts byte-identically", async () => {
  const data = new TextEncoder().encode("hello stored world");
  const blob = await makeZip([{ name: "a.txt", data, method: 0 }]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("a.txt");
  const ctx = makeContext();
  const out = await readMember(blob, entry, budget, ctx);
  assert.deepEqual(out, data);
});

test("deflated member inflates correctly", async () => {
  const data = new TextEncoder().encode("hello deflate world ".repeat(50));
  const blob = await makeZip([{ name: "b.txt", data, method: 8 }]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("b.txt");
  const ctx = makeContext();
  const out = await readMember(blob, entry, budget, ctx);
  assert.deepEqual(out, data);
});

test("aborted deflated member throws pipeline_cancelled", async () => {
  const blob = await makeZip([
    { name: "cancel.txt", data: "cancel me", method: 8 },
  ]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("cancel.txt");
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    () =>
      readMember(
        blob,
        entry,
        budget,
        makeContext([], [0, 0], [0, 0], controller.signal),
      ),
    (err) => err.code === "pipeline_cancelled",
  );
});

test("member with differing local and central extra length extracts correctly", async () => {
  const data = new TextEncoder().encode("extra field test");
  const localExtra = new Uint8Array(12);
  const centralExtra = new Uint8Array(4);
  const blob = await makeZip([
    {
      name: "c.txt",
      data,
      method: 0,
      localExtra,
      centralExtra,
    },
  ]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("c.txt");
  const ctx = makeContext();
  const out = await readMember(blob, entry, budget, ctx);
  assert.deepEqual(out, data);
});

test("local filename mismatch throws zip_local_central_mismatch", async () => {
  const data = new TextEncoder().encode("mismatch");
  const blob = await makeZip([
    {
      name: "real.txt",
      data,
      method: 0,
      localNameOverride: "fake.txt",
    },
  ]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("real.txt");
  const ctx = makeContext();
  await assert.rejects(
    () => readMember(blob, entry, budget, ctx),
    (err) => err.code === "zip_local_central_mismatch",
  );
});

test("local method mismatch throws zip_local_central_mismatch", async () => {
  const data = new TextEncoder().encode("method mismatch");
  const blob = await makeZip([
    {
      name: "d.txt",
      data,
      method: 0,
      localMethodOverride: 8,
    },
  ]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("d.txt");
  const ctx = makeContext();
  await assert.rejects(
    () => readMember(blob, entry, budget, ctx),
    (err) => err.code === "zip_local_central_mismatch",
  );
});

test("payload overlapping another claimed span throws zip_overlapping_spans", async () => {
  const data = new TextEncoder().encode("overlap test data");
  const blob = await makeZip([{ name: "e.txt", data, method: 0 }]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("e.txt");
  const ctx = makeContext([[0, blob.size]]);
  await assert.rejects(
    () => readMember(blob, entry, budget, ctx),
    (err) => err.code === "zip_overlapping_spans",
  );
});

test("payload overlapping directory span throws zip_overlapping_spans", async () => {
  const data = new TextEncoder().encode("dir overlap");
  const blob = await makeZip([{ name: "f.txt", data, method: 0 }]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("f.txt");
  const ctx = makeContext([], [0, blob.size], [0, 0]);
  await assert.rejects(
    () => readMember(blob, entry, budget, ctx),
    (err) => err.code === "zip_overlapping_spans",
  );
});

test("payload overlapping EOCD span throws zip_overlapping_spans", async () => {
  const data = new TextEncoder().encode("eocd overlap");
  const blob = await makeZip([{ name: "g.txt", data, method: 0 }]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("g.txt");
  const ctx = makeContext([], [0, 0], [0, blob.size]);
  await assert.rejects(
    () => readMember(blob, entry, budget, ctx),
    (err) => err.code === "zip_overlapping_spans",
  );
});

test("method 9 throws zip_unsupported_method with detail.method === 9", async () => {
  const data = new TextEncoder().encode("unsupported");
  const blob = await makeZip([
    {
      name: "h.txt",
      data,
      method: 0,
      localMethodOverride: 9,
      methodOverride: 9,
    },
  ]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("h.txt");
  const ctx = makeContext();
  await assert.rejects(
    () => readMember(blob, entry, budget, ctx),
    (err) => err.code === "zip_unsupported_method" && err.detail.method === 9,
  );
});

test("corrupted CRC throws zip_crc_mismatch", async () => {
  const data = new TextEncoder().encode("crc test data");
  const blob = await makeZip([
    {
      name: "i.txt",
      data,
      method: 0,
      crcOverride: 0xdeadbeef,
    },
  ]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("i.txt");
  const ctx = makeContext();
  await assert.rejects(
    () => readMember(blob, entry, budget, ctx),
    (err) => err.code === "zip_crc_mismatch",
  );
});

test("uncompressed size mismatch throws zip_length_mismatch", async () => {
  const data = new TextEncoder().encode("length test data");
  const blob = await makeZip([
    {
      name: "j.txt",
      data,
      method: 0,
      uncompressedSizeOverride: data.length + 100,
    },
  ]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("j.txt");
  const ctx = makeContext();
  await assert.rejects(
    () => readMember(blob, entry, budget, ctx),
    (err) => err.code === "zip_length_mismatch",
  );
});

test("member exceeding MAX_MEMBER_OUTPUT_BYTES throws budget_member_output", async () => {
  const bigSize = LIMITS.MAX_MEMBER_OUTPUT_BYTES + 1024;
  const data = new Uint8Array(bigSize);
  let seed = 42;
  for (let i = 0; i < bigSize; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = (seed >>> 16) & 0xff;
  }
  const blob = await makeZip([
    {
      name: "big.txt",
      data,
      method: 8,
      uncompressedSizeOverride: 1024,
    },
  ]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("big.txt");
  const ctx = makeContext();
  let thrown = null;
  try {
    await readMember(blob, entry, budget, ctx);
  } catch (err) {
    thrown = err;
  }
  assert.ok(thrown, "expected an error to be thrown");
  assert.equal(thrown.code, "budget_member_output");
  assert.ok(
    budget.decompressed <= LIMITS.MAX_MEMBER_OUTPUT_BYTES + 65536,
    `emitted ${budget.decompressed} bytes before throw, expected within one chunk of limit`,
  );
});

test("highly compressible member crossing MAX_COMPRESSION_RATIO throws budget_compression_ratio", async () => {
  const compressedTarget = 256;
  const ratio = LIMITS.MAX_COMPRESSION_RATIO + 10;
  const bigSize = compressedTarget * ratio;
  const data = new Uint8Array(bigSize);
  const blob = await makeZip([{ name: "ratio.txt", data, method: 8 }]);
  const budget = createBudget();
  const entries = await readDirectory(blob, budget);
  const entry = entries.get("ratio.txt");
  const ctx = makeContext();
  await assert.rejects(
    () => readMember(blob, entry, budget, ctx),
    (err) => err.code === "budget_compression_ratio",
  );
});
