import { test } from "node:test";
import assert from "node:assert";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { parse } from "csv-parse/sync";

import { parseCsv } from "../../web/src/csv.js";

const CORPUS_ROOT = resolve(
  import.meta.dirname,
  "../../../corpus/cases/synthetic",
);

function collectFeedFiles() {
  const cases = readdirSync(CORPUS_ROOT).filter((name) => {
    const feedDir = join(CORPUS_ROOT, name, "feed");
    try {
      return statSync(feedDir).isDirectory();
    } catch {
      return false;
    }
  });
  const files = [];
  for (const caseName of cases) {
    const feedDir = join(CORPUS_ROOT, caseName, "feed");
    for (const file of readdirSync(feedDir)) {
      files.push({ caseName, filename: file, path: join(feedDir, file) });
    }
  }
  return files;
}

const REQUIRED_HEADERS = {
  "stops.txt": ["stop_id"],
  "pathways.txt": [
    "pathway_id",
    "from_stop_id",
    "to_stop_id",
    "pathway_mode",
    "is_bidirectional",
  ],
  "levels.txt": ["level_id", "level_index"],
};

/**
 * @param {string} text
 * @param {string} filename
 */
function oracleParse(text, filename) {
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  if (text.endsWith("\r\n")) {
    text = text.slice(0, -2);
  } else if (text.endsWith("\n")) {
    text = text.slice(0, -1);
  }

  const records = parse(text, {
    columns: false,
    relax_column_count: false,
    skip_empty_lines: false,
    trim: false,
  });

  if (records.length === 0) throw new Error("missing_header");

  const header = records[0];

  for (const cell of header) {
    if (cell === "") throw new Error("empty_header");
  }
  const seen = new Set();
  for (const cell of header) {
    if (seen.has(cell)) throw new Error("duplicate_header");
    seen.add(cell);
  }
  const required =
    REQUIRED_HEADERS[/** @type {keyof typeof REQUIRED_HEADERS} */ (filename)];
  if (required) {
    for (const field of required) {
      if (!seen.has(field)) throw new Error("missing_required_header");
    }
  }

  const rows = [];
  for (let i = 1; i < records.length; i++) {
    const row = Object.create(null);
    for (let j = 0; j < header.length; j++) {
      row[header[j]] = records[i][j];
    }
    rows.push(row);
  }
  return rows;
}

test("corpus feed files: parseCsv rows deep-equal csv-parse oracle rows", () => {
  const feedFiles = collectFeedFiles();
  assert.ok(
    feedFiles.length >= 9,
    `expected at least 9 feed files, got ${feedFiles.length}`,
  );

  for (const { caseName, filename, path } of feedFiles) {
    const bytes = readFileSync(path);
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);

    const expected = oracleParse(text, filename);
    const actual = parseCsv(text, filename);

    assert.deepStrictEqual(
      actual,
      expected,
      `mismatch in ${caseName}/${filename}`,
    );
  }
});

const ADVERSARIAL_INPUTS = [
  { name: "bare quote inside unquoted field", text: 'a,b\nva"l,2' },
  { name: "text after closing quote", text: 'a,b\n"val"extra,2' },
  { name: "unterminated quoted field", text: 'a,b\n"unterminated,2' },
  { name: "lone \\r", text: "a,b\r1,2" },
  { name: "empty final field", text: "a,b\n1," },
  { name: "empty record", text: "a,b\n" },
  { name: "field containing only escaped quote", text: 'a,b\n"",2' },
  { name: "trailing comma", text: "a,b,\n1,2," },
  { name: "CRLF inside quoted field", text: 'a,b\n"line1\r\nline2",2' },
  { name: "single-column file", text: "col\nval1\nval2" },
  { name: "header-only file", text: "a,b" },
  { name: "field containing 0x00", text: "a,b\nva\x00l,2" },
];

test("adversarial inputs: both produce deep-equal rows or both fail", () => {
  for (const { name, text } of ADVERSARIAL_INPUTS) {
    let oracleResult;
    let oracleError;
    try {
      oracleResult = oracleParse(text, "custom.txt");
    } catch (err) {
      oracleError = err;
    }

    let actualResult;
    let actualError;
    try {
      actualResult = parseCsv(text, "custom.txt");
    } catch (err) {
      actualError = err;
    }

    if (oracleError && actualError) {
      continue;
    }
    if (oracleError && !actualError) {
      assert.fail(`${name}: oracle threw but parseCsv returned rows`);
    }
    if (!oracleError && actualError) {
      assert.fail(
        `${name}: parseCsv threw but oracle returned rows: ${/** @type {Error} */ (actualError).message}`,
      );
    }
    assert.deepStrictEqual(actualResult, oracleResult, `${name}: rows differ`);
  }
});
