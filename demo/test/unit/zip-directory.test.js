import { test } from "node:test";
import assert from "node:assert";

import { readDirectory } from "../../web/src/zip.js";
import { LIMITS, createBudget } from "../../web/src/limits.js";
import { PipelineError } from "../../web/src/contracts.js";
import { makeZip } from "../helpers/make-zip.js";

test("archive with a 65,535-byte comment parses", async () => {
  const comment = new Uint8Array(65535).fill(0x41);
  const blob = await makeZip([{ name: "a.txt", data: "hello", method: 0 }], {
    comment,
  });
  const budget = createBudget();
  const dir = await readDirectory(blob, budget);
  assert.strictEqual(dir.size, 1);
  assert.ok(dir.has("a.txt"));
});

test("comment containing 0x06054b50 parses to the true EOCD", async () => {
  const comment = new Uint8Array(100);
  comment[50] = 0x50;
  comment[51] = 0x4b;
  comment[52] = 0x05;
  comment[53] = 0x06;
  const blob = await makeZip([{ name: "b.txt", data: "world", method: 0 }], {
    comment,
  });
  const budget = createBudget();
  const dir = await readDirectory(blob, budget);
  assert.strictEqual(dir.size, 1);
  assert.ok(dir.has("b.txt"));
});

test("EOCD whose comment length does not reach the archive end throws zip_bad_eocd", async () => {
  const blob = await makeZip([{ name: "c.txt", data: "x", method: 0 }]);
  const bytes = new Uint8Array(await blob.bytes());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint16(bytes.length - 2, 5, true);
  const patched = new Blob([bytes]);
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(patched, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "zip_bad_eocd");
      return true;
    },
  );
});

test("non-zero disk number throws zip_multi_disk", async () => {
  const blob = await makeZip([{ name: "d.txt", data: "x", method: 0 }], {
    diskNumber: 1,
  });
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(blob, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "zip_multi_disk");
      return true;
    },
  );
});

test("directory offset past the archive end throws zip_directory_out_of_bounds", async () => {
  const blob = await makeZip([{ name: "e.txt", data: "x", method: 0 }]);
  const bytes = new Uint8Array(await blob.bytes());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = bytes.length - 22;
  view.setUint32(eocdOffset + 16, blob.size + 100, true);
  const patched = new Blob([bytes]);
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(patched, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "zip_directory_out_of_bounds");
      return true;
    },
  );
});

test("directory extending into the EOCD throws zip_directory_out_of_bounds", async () => {
  const blob = await makeZip([
    { name: "eocd-overlap.txt", data: "x", method: 0 },
  ]);
  const bytes = new Uint8Array(await blob.bytes());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = bytes.length - 22;
  const directorySize = view.getUint32(eocdOffset + 12, true);
  view.setUint32(eocdOffset + 12, directorySize + 1, true);
  const patched = new Blob([bytes]);
  const budget = createBudget();

  await assert.rejects(
    () => readDirectory(patched, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "zip_directory_out_of_bounds");
      assert.strictEqual(err.detail.eocdOffset, eocdOffset);
      return true;
    },
  );
});

test("entryCountOverride disagreeing with records throws zip_directory_inconsistent", async () => {
  const blob = await makeZip([{ name: "f.txt", data: "x", method: 0 }], {
    entryCountOverride: 5,
  });
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(blob, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "zip_directory_inconsistent");
      return true;
    },
  );
});

test("Zip64 sentinel entry count throws zip_zip64_unsupported", async () => {
  const blob = await makeZip([{ name: "g.txt", data: "x", method: 0 }], {
    entryCountOverride: 0xffff,
  });
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(blob, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "zip_zip64_unsupported");
      return true;
    },
  );
});

test("Zip64 sentinel directory size throws zip_zip64_unsupported", async () => {
  const blob = await makeZip([{ name: "h.txt", data: "x", method: 0 }]);
  const bytes = new Uint8Array(await blob.bytes());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = bytes.length - 22;
  view.setUint32(eocdOffset + 12, 0xffffffff, true);
  const patched = new Blob([bytes]);
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(patched, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "zip_zip64_unsupported");
      return true;
    },
  );
});

test("Zip64 sentinel directory offset throws zip_zip64_unsupported", async () => {
  const blob = await makeZip([{ name: "i.txt", data: "x", method: 0 }]);
  const bytes = new Uint8Array(await blob.bytes());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = bytes.length - 22;
  view.setUint32(eocdOffset + 16, 0xffffffff, true);
  const patched = new Blob([bytes]);
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(patched, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "zip_zip64_unsupported");
      return true;
    },
  );
});

test("general purpose bit 0 set throws zip_encrypted", async () => {
  const blob = await makeZip([
    { name: "j.txt", data: "x", method: 0, flagOverride: 1 },
  ]);
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(blob, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "zip_encrypted");
      return true;
    },
  );
});

test("archive larger than MAX_ARCHIVE_BYTES throws budget_archive with budget.sliced === 0", async () => {
  const fakeBlob = /** @type {any} */ ({ size: LIMITS.MAX_ARCHIVE_BYTES + 1 });
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(fakeBlob, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "budget_archive");
      return true;
    },
  );
  assert.strictEqual(budget.sliced, 0);
});

test("declared entry count above MAX_ENTRIES throws budget_entries", async () => {
  const blob = await makeZip([{ name: "k.txt", data: "x", method: 0 }], {
    entryCountOverride: LIMITS.MAX_ENTRIES + 1,
  });
  const budget = createBudget();
  await assert.rejects(
    () => readDirectory(blob, budget),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "budget_entries");
      return true;
    },
  );
});

test("flat 3-member archive budget.sliced is below EOCD_SEARCH_BYTES + directory size + 64", async () => {
  const blob = await makeZip([
    { name: "stops.txt", data: "stop_id,stop_name\n1,A\n", method: 0 },
    {
      name: "pathways.txt",
      data: "pathway_id,from_stop_id,to_stop_id\n1,1,2\n",
      method: 0,
    },
    { name: "levels.txt", data: "level_id,level_index\n1,0\n", method: 0 },
  ]);
  const budget = createBudget();
  const dir = await readDirectory(blob, budget);
  assert.strictEqual(dir.size, 3);
  const directorySize = 46 + 9 + (46 + 12) + (46 + 10);
  assert.ok(budget.sliced < LIMITS.EOCD_SEARCH_BYTES + directorySize + 64);
});
