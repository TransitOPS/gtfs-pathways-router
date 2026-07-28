import { test } from "node:test";
import assert from "node:assert";

import { decodeUtf8Strict, parseCsv } from "../../web/src/csv.js";

test("leading BOM is stripped; second BOM-looking sequence mid-text is preserved", () => {
  const text = "\uFEFFa,b\n1,\uFEFF2";
  const rows = parseCsv(text, "custom.txt");
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(rows[0].a, "1");
  assert.strictEqual(rows[0].b, "\uFEFF2");
});

test("\\r\\n and \\n both delimit records", () => {
  const crlf = "a,b\r\n1,2\r\n3,4";
  const lf = "a,b\n1,2\n3,4";
  const rowsCrlf = parseCsv(crlf, "custom.txt");
  const rowsLf = parseCsv(lf, "custom.txt");
  assert.deepStrictEqual(rowsCrlf, rowsLf);
  assert.strictEqual(rowsCrlf.length, 2);
});

test("exactly one trailing newline is stripped; second trailing newline yields width error", () => {
  const oneTrailing = "a,b\n1,2\n";
  const rows = parseCsv(oneTrailing, "custom.txt");
  assert.strictEqual(rows.length, 1);

  const twoTrailing = "a,b\n1,2\n\n";
  assert.throws(
    () => parseCsv(twoTrailing, "custom.txt"),
    (err) => /** @type {any} */ (err).code === "csv_record_width",
  );
});

test("quoted field containing a comma parses correctly", () => {
  const rows = parseCsv('a,b\n"hello, world",2', "custom.txt");
  assert.strictEqual(rows[0].a, "hello, world");
  assert.strictEqual(rows[0].b, "2");
});

test("quoted field containing \\n parses correctly", () => {
  const rows = parseCsv('a,b\n"line1\nline2",2', "custom.txt");
  assert.strictEqual(rows[0].a, "line1\nline2");
  assert.strictEqual(rows[0].b, "2");
});

test('"" inside a quoted field parses to a literal quote', () => {
  const rows = parseCsv('a,b\n"say ""hi""",2', "custom.txt");
  assert.strictEqual(rows[0].a, 'say "hi"');
  assert.strictEqual(rows[0].b, "2");
});

test("invalid UTF-8 throws csv_invalid_utf8 and message contains no U+FFFD", () => {
  const bad = new Uint8Array([0xff, 0xfe, 0x41]);
  assert.throws(
    () => decodeUtf8Strict(bad),
    (err) => {
      const e = /** @type {any} */ (err);
      assert.strictEqual(e.code, "csv_invalid_utf8");
      assert.ok(!e.message.includes("\uFFFD"));
      return true;
    },
  );
});

test("record narrower than header throws csv_record_width", () => {
  assert.throws(
    () => parseCsv("a,b,c\n1,2", "custom.txt"),
    (err) => /** @type {any} */ (err).code === "csv_record_width",
  );
});

test("record wider than header throws csv_record_width", () => {
  assert.throws(
    () => parseCsv("a,b\n1,2,3", "custom.txt"),
    (err) => /** @type {any} */ (err).code === "csv_record_width",
  );
});

test("empty header cell throws csv_empty_header", () => {
  assert.throws(
    () => parseCsv("a,,c\n1,2,3", "custom.txt"),
    (err) => /** @type {any} */ (err).code === "csv_empty_header",
  );
});

test("repeated header cell throws csv_duplicate_header", () => {
  assert.throws(
    () => parseCsv("a,b,a\n1,2,3", "custom.txt"),
    (err) => /** @type {any} */ (err).code === "csv_duplicate_header",
  );
});

test("empty input throws csv_missing_header", () => {
  assert.throws(
    () => parseCsv("", "custom.txt"),
    (err) => /** @type {any} */ (err).code === "csv_missing_header",
  );
});

test("pathways.txt missing is_bidirectional throws csv_missing_required_header", () => {
  assert.throws(
    () =>
      parseCsv(
        "pathway_id,from_stop_id,to_stop_id,pathway_mode\nP,A,B,1",
        "pathways.txt",
      ),
    (err) => /** @type {any} */ (err).code === "csv_missing_required_header",
  );
});

test("returned rows have null prototype and string values including 0 and 40.0", () => {
  const rows = parseCsv(
    "stop_id,stop_lat,location_type\nS1,40.0,0",
    "stops.txt",
  );
  const row = rows[0];
  assert.strictEqual(Object.getPrototypeOf(row), null);
  assert.strictEqual(typeof row.stop_id, "string");
  assert.strictEqual(row.stop_lat, "40.0");
  assert.strictEqual(row.location_type, "0");
});
