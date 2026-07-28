import { test } from "node:test";
import assert from "node:assert";

import { LIMITS, createBudget } from "../../web/src/limits.js";
import { PipelineError } from "../../web/src/contracts.js";

test("chargeSlice accumulates and snapshot().sliced reflects the total", () => {
  const budget = createBudget();
  budget.chargeSlice(100);
  budget.chargeSlice(200);
  budget.chargeSlice(50);
  assert.strictEqual(budget.snapshot().sliced, 350);
  assert.strictEqual(budget.sliced, 350);
});

test("crossing MAX_TOTAL_OUTPUT_BYTES throws PipelineError with code budget_total_output", () => {
  const budget = createBudget();
  const compressed = 512 * 1024;
  const chunk = 64 * 1024 * 1024;
  budget.chargeOutput(chunk, chunk, compressed);
  budget.chargeOutput(chunk, chunk, compressed);
  budget.chargeOutput(chunk, chunk, compressed);
  assert.throws(
    () => budget.chargeOutput(chunk + 1, chunk + 1, compressed),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "budget_total_output");
      return true;
    },
  );
});

test("crossing MAX_MEMBER_OUTPUT_BYTES throws with code budget_member_output", () => {
  const budget = createBudget();
  const compressed = 1024 * 1024;
  const half = 64 * 1024 * 1024;
  budget.chargeOutput(half, half, compressed);
  assert.throws(
    () =>
      budget.chargeOutput(1, LIMITS.MAX_MEMBER_OUTPUT_BYTES + 1, compressed),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "budget_member_output");
      return true;
    },
  );
});

test("output-to-compressed ratio above MAX_COMPRESSION_RATIO throws budget_compression_ratio", () => {
  const budget = createBudget();
  const compressed = 1024;
  const output = compressed * (LIMITS.MAX_COMPRESSION_RATIO + 1);
  assert.throws(
    () => budget.chargeOutput(output, output, compressed),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "budget_compression_ratio");
      return true;
    },
  );
});

test("chargeNested beyond MAX_NESTED_ARCHIVE_BYTES throws budget_nested_archive", () => {
  const budget = createBudget();
  assert.throws(
    () => budget.chargeNested(LIMITS.MAX_NESTED_ARCHIVE_BYTES + 1),
    (err) => {
      assert.ok(err instanceof PipelineError);
      assert.strictEqual(err.code, "budget_nested_archive");
      return true;
    },
  );
});

test("LIMITS is frozen", () => {
  assert.ok(Object.isFrozen(LIMITS));
});
