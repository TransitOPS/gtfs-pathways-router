import { PipelineError } from "./contracts.js";
import { LIMITS } from "./limits.js";
import { readDirectory, readMember } from "./zip.js";

const TARGETS = ["stops.txt", "pathways.txt", "levels.txt"];

function basename(name) {
  const idx = name.lastIndexOf("/");
  return idx >= 0 ? name.slice(idx + 1) : name;
}

function roleFor(lower) {
  if (lower === "stops.txt") return "stops";
  if (lower === "pathways.txt") return "pathways";
  if (lower === "levels.txt") return "levels";
  return null;
}

function assertAscii(nameBytes, name) {
  for (let i = 0; i < nameBytes.length; i++) {
    if (nameBytes[i] < 0x20 || nameBytes[i] > 0x7e) {
      throw new PipelineError("zip_nonascii_name", "Member name contains non-ASCII byte", {
        name,
        byte: nameBytes[i],
        position: i,
      });
    }
  }
}

function scanDirectory(directory) {
  const matches = new Map();
  const zipEntries = [];

  for (const [name, entry] of directory) {
    assertAscii(entry.nameBytes, name);

    const lower = basename(name).toLowerCase();
    const role = roleFor(lower);

    if (role !== null) {
      if (matches.has(role)) {
        throw new PipelineError("zip_ambiguous_member", "Multiple members resolve to the same target", {
          role,
          first: matches.get(role).name,
          second: name,
        });
      }
      matches.set(role, entry);
    }

    if (lower.endsWith(".zip")) {
      zipEntries.push(entry);
    }
  }

  return { matches, zipEntries };
}

async function extractNestedBlob(blob, entry, budget, context) {
  if (entry.method === 0) {
    if (entry.uncompressedSize > LIMITS.MAX_NESTED_ARCHIVE_BYTES) {
      throw new PipelineError("budget_nested_archive", "Nested archive bytes exceeded limit", {
        size: entry.uncompressedSize,
        limit: LIMITS.MAX_NESTED_ARCHIVE_BYTES,
      });
    }
    const output = await readMember(blob, entry, budget, context);
    return new Blob([output]);
  }

  const output = await readMember(blob, entry, budget, context);
  budget.chargeNested(output.length);
  return new Blob([output]);
}

export async function selectMembers(blob, directory, budget, depth, signal) {
  if (depth > LIMITS.MAX_NESTING_DEPTH) {
    throw new PipelineError("zip_nesting_too_deep", "Nesting depth exceeded limit", {
      depth,
      limit: LIMITS.MAX_NESTING_DEPTH,
    });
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

      for (const zipEntry of zipEntries) {
        const innerBlob = await extractNestedBlob(blob, zipEntry, budget, context);
        const innerDir = await readDirectory(innerBlob, budget, signal);
        try {
          results.push(await selectMembers(innerBlob, innerDir, budget, depth + 1, signal));
        } catch (err) {
          if (err instanceof PipelineError && err.code === "feed_missing_stops") continue;
          throw err;
        }
      }

      if (results.length > 1) {
        throw new PipelineError("zip_ambiguous_nested_archive", "Multiple nested archives contain stops.txt", {
          count: results.length,
        });
      }

      if (results.length === 1) {
        return results[0];
      }
    }

    throw new PipelineError("feed_missing_stops", "Archive does not contain stops.txt");
  }

  if (!matches.has("pathways")) {
    throw new PipelineError("feed_no_pathways", "Archive does not contain pathways.txt");
  }

  const context = {
    claimedSpans: [],
    directorySpan: directory.directorySpan,
    eocdSpan: directory.eocdSpan,
    signal,
  };
  const members = [];
  const bytes = { stops: null, pathways: null, levels: null };

  for (const role of ["stops", "pathways", "levels"]) {
    const entry = matches.get(role);
    if (!entry) {
      bytes[role] = null;
      continue;
    }

    const output = await readMember(blob, entry, budget, context);
    bytes[role] = output;
    members.push(Object.freeze({
      name: entry.name,
      role,
      compressedBytes: entry.compressedSize,
      uncompressedBytes: entry.uncompressedSize,
      method: entry.method,
      depth,
    }));
  }

  return { members, bytes };
}
