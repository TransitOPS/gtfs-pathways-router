// @ts-check

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import { parse } from "csv-parse/sync";
import { FeedFileError } from "./errors.js";
import { loadFeed } from "./feed.js";

/**
 * @typedef {Readonly<{
 *   severity: "error" | "warning";
 *   code: string;
 *   entityType: string;
 *   entityId: string | null;
 *   message: string;
 *   detail: Readonly<Record<string, unknown>> | null;
 * }>} PublicDiagnostic
 */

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
 * @param {unknown} directory
 * @returns {string}
 */
function resolveDirectory(directory) {
  if (typeof directory === "string") {
    return resolve(process.cwd(), directory);
  }
  if (directory instanceof URL) {
    if (directory.protocol !== "file:") {
      throw new FeedFileError(String(directory), {
        stage: "resolve",
        reason: "invalid_url",
      });
    }
    return fileURLToPath(directory);
  }
  throw new FeedFileError(String(directory), {
    stage: "resolve",
    reason: "invalid_url",
  });
}

/**
 * @param {string} dirPath
 * @param {string} filename
 * @param {boolean} required
 * @returns {Promise<Buffer | null>}
 */
async function readFileBytes(dirPath, filename, required) {
  const filePath = join(dirPath, filename);
  try {
    return await readFile(filePath);
  } catch (err) {
    const e = /** @type {NodeJS.ErrnoException} */ (err);
    if (e.code === "ENOENT") {
      if (required) {
        throw new FeedFileError(filePath, {
          stage: "read",
          reason: "missing_required_file",
          cause: e,
        });
      }
      return null;
    }
    throw new FeedFileError(filePath, {
      stage: "read",
      reason: "read_failed",
      cause: e,
    });
  }
}

/**
 * @param {Buffer} bytes
 * @param {string} filePath
 * @param {string} filename
 * @returns {Array<Record<string, string>>}
 */
function decodeAndParse(bytes, filePath, filename) {
  /** @type {string} */
  let text;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    text = decoder.decode(bytes);
  } catch (err) {
    throw new FeedFileError(filePath, {
      stage: "decode",
      reason: "invalid_utf8",
      cause: /** @type {Error} */ (err),
    });
  }

  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  if (text.endsWith("\r\n")) {
    text = text.slice(0, -2);
  } else if (text.endsWith("\n")) {
    text = text.slice(0, -1);
  }

  /** @type {string[][]} */
  let records;
  try {
    records = parse(text, {
      columns: false,
      relax_column_count: false,
      skip_empty_lines: false,
      trim: false,
    });
  } catch (err) {
    const e = /** @type {Error & {code?: string}} */ (err);
    if (e.code === "CSV_RECORD_INCONSISTENT_FIELDS_LENGTH") {
      throw new FeedFileError(filePath, {
        stage: "record",
        reason: "record_width",
        cause: e,
      });
    }
    throw new FeedFileError(filePath, {
      stage: "csv",
      reason: "malformed_csv",
      cause: e,
    });
  }

  if (records.length === 0) {
    throw new FeedFileError(filePath, {
      stage: "header",
      reason: "missing_header",
    });
  }

  const header = records[0];
  validateHeader(header, filename, filePath);

  /** @type {Array<Record<string, string>>} */
  const rows = [];
  for (let i = 1; i < records.length; i++) {
    const record = records[i];
    const row = /** @type {Record<string, string>} */ (Object.create(null));
    for (let j = 0; j < header.length; j++) {
      row[header[j]] = record[j];
    }
    rows.push(row);
  }

  return rows;
}

/**
 * @param {string[]} header
 * @param {string} filename
 * @param {string} filePath
 */
function validateHeader(header, filename, filePath) {
  for (const cell of header) {
    if (cell === "") {
      throw new FeedFileError(filePath, {
        stage: "header",
        reason: "empty_header",
      });
    }
  }

  const seen = new Set();
  for (const cell of header) {
    if (seen.has(cell)) {
      throw new FeedFileError(filePath, {
        stage: "header",
        reason: "duplicate_header",
      });
    }
    seen.add(cell);
  }

  const required =
    REQUIRED_HEADERS[/** @type {keyof typeof REQUIRED_HEADERS} */ (filename)];
  if (required) {
    for (const field of required) {
      if (!seen.has(field)) {
        throw new FeedFileError(filePath, {
          stage: "header",
          reason: "missing_header",
        });
      }
    }
  }
}

/**
 * @param {string | URL} directory
 * @returns {Promise<{feed: import("./feed.js").Feed, diagnostics: readonly PublicDiagnostic[]}>}
 */
export async function loadFiles(directory) {
  const dirPath = resolveDirectory(directory);

  const stopsBytes = await readFileBytes(dirPath, "stops.txt", true);
  const pathwaysBytes = await readFileBytes(dirPath, "pathways.txt", true);
  const levelsBytes = await readFileBytes(dirPath, "levels.txt", false);

  const stops = decodeAndParse(
    /** @type {Buffer} */ (stopsBytes),
    join(dirPath, "stops.txt"),
    "stops.txt",
  );
  const pathways = decodeAndParse(
    /** @type {Buffer} */ (pathwaysBytes),
    join(dirPath, "pathways.txt"),
    "pathways.txt",
  );
  const levels =
    levelsBytes === null
      ? []
      : decodeAndParse(levelsBytes, join(dirPath, "levels.txt"), "levels.txt");

  return loadFeed({ stops, pathways, levels });
}
