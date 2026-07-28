import { PipelineError } from "./contracts.js";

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
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function decodeUtf8Strict(bytes) {
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    return decoder.decode(bytes);
  } catch (err) {
    throw new PipelineError("csv_invalid_utf8", "Invalid UTF-8 sequence", {
      cause: /** @type {Error} */ (err).message,
    });
  }
}

/**
 * @param {string} text
 * @param {string} filename
 * @returns {Array<Record<string, string>>}
 */
export function parseCsv(text, filename) {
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
    records = parseRecords(text);
  } catch (err) {
    if (err instanceof PipelineError) throw err;
    throw new PipelineError(
      "csv_malformed",
      /** @type {Error} */ (err).message,
    );
  }

  if (records.length === 0) {
    throw new PipelineError("csv_missing_header", "No records found");
  }

  const header = records[0];
  validateHeader(header, filename);

  const rows = [];
  for (let i = 1; i < records.length; i++) {
    const record = records[i];
    const row = Object.create(null);
    for (let j = 0; j < header.length; j++) {
      row[header[j]] = record[j];
    }
    rows.push(row);
  }

  return rows;
}

const FIELD_START = 0;
const IN_UNQUOTED = 1;
const IN_QUOTED = 2;
const AFTER_CLOSE_QUOTE = 3;

/**
 * @param {string} text
 * @returns {string[][]}
 */
function parseRecords(text) {
  /** @type {string[][]} */
  const records = [];
  let field = "";
  /** @type {string[]} */
  let record = [];
  let state = FIELD_START;
  let i = 0;
  const len = text.length;

  if (len === 0) return records;

  while (i < len) {
    const ch = text[i];

    switch (state) {
      case FIELD_START:
        if (ch === '"') {
          state = IN_QUOTED;
          i++;
        } else if (ch === ",") {
          record.push(field);
          field = "";
          i++;
        } else if (ch === "\r" && i + 1 < len && text[i + 1] === "\n") {
          record.push(field);
          field = "";
          records.push(record);
          record = [];
          i += 2;
        } else if (ch === "\n") {
          record.push(field);
          field = "";
          records.push(record);
          record = [];
          i++;
        } else if (ch === "\r") {
          record.push(field);
          field = "";
          records.push(record);
          record = [];
          i++;
        } else {
          field += ch;
          state = IN_UNQUOTED;
          i++;
        }
        break;

      case IN_UNQUOTED:
        if (ch === '"') {
          throw new Error("Invalid quote in unquoted field");
        } else if (ch === ",") {
          record.push(field);
          field = "";
          state = FIELD_START;
          i++;
        } else if (ch === "\r" && i + 1 < len && text[i + 1] === "\n") {
          record.push(field);
          field = "";
          records.push(record);
          record = [];
          state = FIELD_START;
          i += 2;
        } else if (ch === "\n") {
          record.push(field);
          field = "";
          records.push(record);
          record = [];
          state = FIELD_START;
          i++;
        } else if (ch === "\r") {
          record.push(field);
          field = "";
          records.push(record);
          record = [];
          state = FIELD_START;
          i++;
        } else {
          field += ch;
          i++;
        }
        break;

      case IN_QUOTED:
        if (ch === '"') {
          if (i + 1 < len && text[i + 1] === '"') {
            field += '"';
            i += 2;
          } else {
            state = AFTER_CLOSE_QUOTE;
            i++;
          }
        } else {
          field += ch;
          i++;
        }
        break;

      case AFTER_CLOSE_QUOTE:
        if (ch === ",") {
          record.push(field);
          field = "";
          state = FIELD_START;
          i++;
        } else if (ch === "\r" && i + 1 < len && text[i + 1] === "\n") {
          record.push(field);
          field = "";
          records.push(record);
          record = [];
          state = FIELD_START;
          i += 2;
        } else if (ch === "\n") {
          record.push(field);
          field = "";
          records.push(record);
          record = [];
          state = FIELD_START;
          i++;
        } else if (ch === "\r") {
          record.push(field);
          field = "";
          records.push(record);
          record = [];
          state = FIELD_START;
          i++;
        } else {
          throw new Error("Invalid character after closing quote");
        }
        break;
    }
  }

  if (state === IN_QUOTED) {
    throw new Error("Unterminated quoted field");
  }

  record.push(field);
  records.push(record);

  const width = records[0].length;
  for (let r = 1; r < records.length; r++) {
    if (records[r].length !== width) {
      throw new PipelineError(
        "csv_record_width",
        `Record ${r} has ${records[r].length} fields, expected ${width}`,
      );
    }
  }

  return records;
}

/**
 * @param {string[]} header
 * @param {string} filename
 */
function validateHeader(header, filename) {
  for (const cell of header) {
    if (cell === "") {
      throw new PipelineError("csv_empty_header", "Empty header cell");
    }
  }

  const seen = new Set();
  for (const cell of header) {
    if (seen.has(cell)) {
      throw new PipelineError(
        "csv_duplicate_header",
        `Duplicate header: ${cell}`,
      );
    }
    seen.add(cell);
  }

  const required =
    REQUIRED_HEADERS[/** @type {keyof typeof REQUIRED_HEADERS} */ (filename)];
  if (required) {
    for (const field of required) {
      if (!seen.has(field)) {
        throw new PipelineError(
          "csv_missing_required_header",
          `Missing required header: ${field}`,
        );
      }
    }
  }
}
