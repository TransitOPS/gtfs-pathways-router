import { test } from "node:test";
import assert from "node:assert/strict";
import { createCrc32 } from "../../web/src/crc32.js";

test("CRC-32 of empty input is 0", () => {
  const crc = createCrc32();
  assert.equal(crc.digest(), 0);
});

test("CRC-32 of '123456789' is 0xCBF43926", () => {
  const crc = createCrc32();
  crc.update(new TextEncoder().encode("123456789"));
  assert.equal(crc.digest(), 0xcbf43926);
});

test("chunked updates produce the same digest as one call", () => {
  const data = new TextEncoder().encode(
    "The quick brown fox jumps over the lazy dog",
  );

  const single = createCrc32();
  single.update(data);

  const chunked = createCrc32();
  chunked.update(data.slice(0, 10));
  chunked.update(data.slice(10, 25));
  chunked.update(data.slice(25));

  assert.equal(chunked.digest(), single.digest());
});
