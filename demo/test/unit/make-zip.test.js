import { test } from "node:test";
import assert from "node:assert";

import { makeZip, makeGtfsZip } from "../helpers/make-zip.js";

async function blobToUint8(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

async function inflate(raw) {
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  writer.write(raw);
  writer.close();
  const reader = ds.readable.getReader();
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

test("stored member round-trips byte-identically", async () => {
  const payload = new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f]);
  const blob = await makeZip([{ name: "hello.txt", data: payload, method: 0 }]);
  const bytes = await blobToUint8(blob);

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.strictEqual(view.getUint32(0, true), 0x04034b50);

  const nameLen = view.getUint16(26, true);
  const extraLen = view.getUint16(28, true);
  const dataStart = 30 + nameLen + extraLen;
  const compressedSize = view.getUint32(18, true);

  const stored = bytes.slice(dataStart, dataStart + compressedSize);
  assert.deepStrictEqual(stored, payload);
});

test("deflated member inflates back to its input", async () => {
  const input = new TextEncoder().encode(
    "The quick brown fox jumps over the lazy dog. ".repeat(20),
  );
  const blob = await makeZip([{ name: "fox.txt", data: input, method: 8 }]);
  const bytes = await blobToUint8(blob);

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nameLen = view.getUint16(26, true);
  const extraLen = view.getUint16(28, true);
  const dataStart = 30 + nameLen + extraLen;
  const compressedSize = view.getUint32(18, true);

  const compressed = bytes.slice(dataStart, dataStart + compressedSize);
  const inflated = await inflate(compressed);
  assert.deepStrictEqual(inflated, input);
});

test("comment of length 65535 appears at archive end and total size matches", async () => {
  const comment = new Uint8Array(65535).fill(0x41);
  const payload = new Uint8Array([1, 2, 3]);
  const blob = await makeZip([{ name: "a.bin", data: payload, method: 0 }], {
    comment,
  });
  const bytes = await blobToUint8(blob);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const eocdOffset = bytes.length - 22 - 65535;
  assert.strictEqual(view.getUint32(eocdOffset, true), 0x06054b50);

  const commentLen = view.getUint16(eocdOffset + 20, true);
  assert.strictEqual(commentLen, 65535);

  const archiveComment = bytes.slice(eocdOffset + 22, eocdOffset + 22 + 65535);
  assert.deepStrictEqual(archiveComment, comment);

  const nameLen = view.getUint16(26, true);
  const extraLen = view.getUint16(28, true);
  const localHeaderSize = 30 + nameLen + extraLen;
  const centralEntrySize = 46 + nameLen;
  const expectedTotal =
    localHeaderSize + payload.length + centralEntrySize + 22 + 65535;
  assert.strictEqual(bytes.length, expectedTotal);
});

test("localExtra and centralExtra of different lengths produce different header values", async () => {
  const localExtra = new Uint8Array(16).fill(0xaa);
  const centralExtra = new Uint8Array(8).fill(0xbb);
  const payload = new Uint8Array([42]);
  const blob = await makeZip([
    { name: "x.bin", data: payload, method: 0, localExtra, centralExtra },
  ]);
  const bytes = await blobToUint8(blob);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const localExtraLen = view.getUint16(28, true);
  assert.strictEqual(localExtraLen, 16);

  const nameLen = view.getUint16(26, true);
  const centralOffset = 30 + nameLen + localExtraLen + payload.length;
  assert.strictEqual(view.getUint32(centralOffset, true), 0x02014b50);
  const centralExtraLen = view.getUint16(centralOffset + 30, true);
  assert.strictEqual(centralExtraLen, 8);

  const localExtraBytes = bytes.slice(30 + nameLen, 30 + nameLen + 16);
  assert.deepStrictEqual(localExtraBytes, localExtra);

  const centralNameLen = view.getUint16(centralOffset + 28, true);
  const centralExtraStart = centralOffset + 46 + centralNameLen;
  const centralExtraBytes = bytes.slice(
    centralExtraStart,
    centralExtraStart + 8,
  );
  assert.deepStrictEqual(centralExtraBytes, centralExtra);
});

test("entryCountOverride writes the override, not the actual count", async () => {
  const blob = await makeZip(
    [
      { name: "one.txt", data: new Uint8Array([1]), method: 0 },
      { name: "two.txt", data: new Uint8Array([2]), method: 0 },
    ],
    { entryCountOverride: 999 },
  );
  const bytes = await blobToUint8(blob);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const eocdOffset = bytes.length - 22;
  assert.strictEqual(view.getUint32(eocdOffset, true), 0x06054b50);

  const entriesThisDisk = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  assert.strictEqual(entriesThisDisk, 999);
  assert.strictEqual(totalEntries, 999);
});

test("makeGtfsZip produces a valid archive from corpus case", async () => {
  const blob = await makeGtfsZip("bidirectional");
  const bytes = await blobToUint8(blob);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  assert.strictEqual(view.getUint32(0, true), 0x04034b50);

  const eocdOffset = bytes.length - 22;
  assert.strictEqual(view.getUint32(eocdOffset, true), 0x06054b50);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  assert.strictEqual(totalEntries, 3);
});
