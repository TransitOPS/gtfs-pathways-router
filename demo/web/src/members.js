import { PipelineError } from "./contracts.js";
import { LIMITS } from "./limits.js";
import { readDirectory, readMember } from "./zip.js";

/** @typedef {import("./zip.js").Entry} Entry */
/** @typedef {import("./zip.js").Directory} Directory */
/** @typedef {{ readonly sliced: number, chargeNested(bytes: number): void, chargeSlice(bytes: number): void, chargeOutput(bytes: number, memberTotal: number, compressedSize: number): void }} Budget */
/** @typedef {"stops" | "pathways" | "levels"} MemberRole */
/** @typedef {{ claimedSpans: Array<[number, number]>, directorySpan: [number, number], eocdSpan: [number, number], signal?: AbortSignal }} MemberContext */
/** @typedef {{ members: import("./contracts.js").MemberInfo[], bytes: Record<MemberRole, Uint8Array | null> }} MemberSelection */

/** @param {string} name */
function basename(name) {
  const idx = name.lastIndexOf("/");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

/** @param {string} lower @returns {MemberRole | null} */
function roleFor(lower) {
  if (lower === "stops.txt") return "stops";
  if (lower === "pathways.txt") return "pathways";
  if (lower === "levels.txt") return "levels";
  return null;
}

/** @param {Uint8Array} nameBytes @param {string} name */
function assertAscii(nameBytes, name) {
  for (let i = 0; i < nameBytes.length; i++) {
    if (nameBytes[i] < 0x20 || nameBytes[i] > 0x7e) {
      throw new PipelineError(
        "zip_nonascii_name",
        "Member name contains non-ASCII byte",
        {
          name,
          byte: nameBytes[i],
          position: i,
        },
      );
    }
  }
}

/** @param {Directory} directory */
function scanDirectory(directory) {
  const matches = new Map();
  const zipEntries = [];

  for (const [name, entry] of directory) {
    assertAscii(entry.nameBytes, name);

    const lower = basename(name).toLowerCase();
    const role = roleFor(lower);

    if (role !== null) {
      if (matches.has(role)) {
        throw new PipelineError(
          "zip_ambiguous_member",
          "Multiple members resolve to the same target",
          {
            role,
            first: matches.get(role).name,
            second: name,
          },
        );
      }
      matches.set(role, entry);
    }

    if (lower.endsWith(".zip")) {
      zipEntries.push(entry);
    }
  }

  return { matches, zipEntries };
}

/** @param {Blob} blob @param {Entry} entry @param {Budget} budget @param {MemberContext} context */
async function extractNestedBlob(blob, entry, budget, context) {
  if (entry.method === 0) {
    if (entry.uncompressedSize > LIMITS.MAX_NESTED_ARCHIVE_BYTES) {
      throw new PipelineError(
        "budget_nested_archive",
        "Nested archive bytes exceeded limit",
        {
          size: entry.uncompressedSize,
          limit: LIMITS.MAX_NESTED_ARCHIVE_BYTES,
        },
      );
    }
    const output = await readMember(blob, entry, budget, context);
    return new Blob([new Uint8Array(output)]);
  }

  const output = await readMember(blob, entry, budget, context);
  budget.chargeNested(output.length);
  return new Blob([new Uint8Array(output)]);
}

/** @param {Blob} blob @param {Directory} directory @param {Budget} budget @param {number} depth @param {AbortSignal} [signal] @returns {Promise<MemberSelection>} */
export async function selectMembers(blob, directory, budget, depth, signal) {
  if (depth > LIMITS.MAX_NESTING_DEPTH) {
    throw new PipelineError(
      "zip_nesting_too_deep",
      "Nesting depth exceeded limit",
      {
        depth,
        limit: LIMITS.MAX_NESTING_DEPTH,
      },
    );
  }

  const { matches, zipEntries } = scanDirectory(directory);

  if (!matches.has("stops")) {
    if (zipEntries.length > 0) {
      const context = {
        claimedSpans: [],
        directorySpan: directory.directorySpan,
        eocdSpan: directory.eocdSpan,
        signal,
      };
      const results = [];
      let sawNoPathways = false;

      for (const zipEntry of zipEntries) {
        const innerBlob = await extractNestedBlob(
          blob,
          zipEntry,
          budget,
          context,
        );
        const innerDir = await readDirectory(innerBlob, budget, signal);
        try {
          results.push(
            await selectMembers(innerBlob, innerDir, budget, depth + 1, signal),
          );
        } catch (err) {
          if (err instanceof PipelineError && err.code === "feed_missing_stops")
            continue;
          if (err instanceof PipelineError && err.code === "feed_no_pathways") {
            sawNoPathways = true;
            continue;
          }
          throw err;
        }
      }

      if (results.length > 1) {
        throw new PipelineError(
          "zip_ambiguous_nested_archive",
          "Multiple nested archives contain stops.txt",
          {
            count: results.length,
          },
        );
      }

      if (results.length === 1) {
        return results[0];
      }

      if (sawNoPathways) {
        throw new PipelineError(
          "feed_no_pathways",
          "Archive does not contain pathways.txt",
        );
      }
    }

    throw new PipelineError(
      "feed_missing_stops",
      "Archive does not contain stops.txt",
    );
  }

  if (!matches.has("pathways")) {
    throw new PipelineError(
      "feed_no_pathways",
      "Archive does not contain pathways.txt",
    );
  }

  const context = {
    claimedSpans: [],
    directorySpan: directory.directorySpan,
    eocdSpan: directory.eocdSpan,
    signal,
  };
  const members = [];
  /** @type {Record<MemberRole, Uint8Array | null>} */
  const bytes = { stops: null, pathways: null, levels: null };

  /** @type {MemberRole[]} */
  const roles = ["stops", "pathways", "levels"];
  for (const role of roles) {
    const entry = matches.get(role);
    if (!entry) {
      bytes[role] = null;
      continue;
    }

    const output = await readMember(blob, entry, budget, context);
    bytes[role] = output;
    members.push(
      Object.freeze({
        name: entry.name,
        role,
        compressedBytes: entry.compressedSize,
        uncompressedBytes: entry.uncompressedSize,
        method: entry.method,
        depth,
      }),
    );
  }

  return { members, bytes };
}
