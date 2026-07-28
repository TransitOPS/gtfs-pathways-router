import { test } from "node:test";
import assert from "node:assert";

import { PipelineError } from "../../web/src/contracts.js";

test("toPayload() output has exactly the keys code, message, detail", () => {
  const err = new PipelineError("zip_bad_eocd", "Invalid EOCD record", {
    offset: 42,
  });
  const payload = err.toPayload();
  assert.deepStrictEqual(Object.keys(payload).sort(), [
    "code",
    "detail",
    "message",
  ]);
});

test("toPayload() output survives structuredClone deep-equal", () => {
  const err = new PipelineError(
    "budget_total_output",
    "Total output exceeded",
    {
      bytes: 300_000_000,
    },
  );
  const payload = err.toPayload();
  const cloned = structuredClone(payload);
  assert.deepStrictEqual(cloned, payload);
});

test("toPayload().message does not contain a stack trace", () => {
  const err = new PipelineError("csv_invalid_utf8", "Invalid UTF-8 sequence");
  const payload = err.toPayload();
  assert.ok(!payload.message.includes("    at "));
});
