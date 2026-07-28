import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, chmod } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

import { loadFiles } from "../../src/node-csv.js";
import { FeedFileError } from "../../src/errors.js";

const STOPS_CSV =
  "stop_id,stop_name,stop_lat,stop_lon\nS1,Stop One,40.0,-75.0\nS2,Stop Two,40.1,-75.1\n";
const PATHWAYS_CSV =
  "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\nP1,S1,S2,1,0\n";
const LEVELS_CSV = "level_id,level_index\nL1,0.0\n";

/** @type {string} */
let dir;
/** @type {string} */
let savedCwd;

beforeEach(async () => {
  savedCwd = process.cwd();
  dir = await mkdtemp(join(tmpdir(), "gtfs-nodecsv-"));
});

afterEach(async () => {
  process.chdir(savedCwd);
  await rm(dir, { recursive: true, force: true });
});

async function writeValid() {
  await writeFile(join(dir, "stops.txt"), STOPS_CSV);
  await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
}

/**
 * @param {unknown} err
 * @param {{filename: string, stage: string, reason: string, hasCause: boolean}} expected
 */
function assertFeedFileError(err, { filename, stage, reason, hasCause }) {
  assert.ok(err instanceof FeedFileError, `expected FeedFileError, got ${err}`);
  assert.equal(err.filename, filename);
  assert.equal(err.stage, stage);
  assert.equal(err.reason, reason);
  assert.equal(err.code, `feed_file_${reason}`);
  assert.equal(err.message, `failed to ${stage} GTFS file '${filename}': ${reason}`);
  if (hasCause) {
    assert.ok(err.cause instanceof Error, "expected cause to be an Error");
  } else {
    assert.equal(err.cause, undefined);
  }
}

describe("resolve stage", () => {
  it("accepts a primitive string path", async () => {
    await writeValid();
    const result = await loadFiles(dir);
    assert.ok(result.feed !== null && typeof result.feed === "object");
  });

  it("resolves relative strings against call-time cwd", async () => {
    await writeValid();
    const parent = join(dir, "..");
    const base = dir.split("/").pop();
    assert.ok(base);
    process.chdir(parent);
    const result = await loadFiles(base);
    assert.ok(result.feed !== null && typeof result.feed === "object");
  });

  it("accepts a file: URL", async () => {
    await writeValid();
    const url = pathToFileURL(dir + "/");
    const result = await loadFiles(url);
    assert.ok(result.feed !== null && typeof result.feed === "object");
  });

  it("rejects a non-file: URL at resolve", async () => {
    await assert.rejects(
      () => loadFiles(new URL("https://example.com/gtfs")),
      (err) => {
        assertFeedFileError(err, {
          filename: "gtfs",
          stage: "resolve",
          reason: "invalid_url",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("rejects a number at resolve", async () => {
    await assert.rejects(
      // @ts-expect-error Runtime validation must reject non-path values.
      () => loadFiles(42),
      (err) => {
        assertFeedFileError(err, {
          filename: "42",
          stage: "resolve",
          reason: "invalid_url",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("rejects null at resolve", async () => {
    await assert.rejects(
      // @ts-expect-error Runtime validation must reject non-path values.
      () => loadFiles(null),
      (err) => {
        assertFeedFileError(err, {
          filename: "null",
          stage: "resolve",
          reason: "invalid_url",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("rejects undefined at resolve", async () => {
    await assert.rejects(
      // @ts-expect-error Runtime validation must reject non-path values.
      () => loadFiles(undefined),
      (err) => {
        assertFeedFileError(err, {
          filename: "undefined",
          stage: "resolve",
          reason: "invalid_url",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("rejects a plain object at resolve", async () => {
    await assert.rejects(
      // @ts-expect-error Runtime validation must reject non-path values.
      () => loadFiles({ path: dir }),
      (err) => {
        assertFeedFileError(err, {
          filename: "[object Object]",
          stage: "resolve",
          reason: "invalid_url",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("rejects a String object at resolve", async () => {
    await assert.rejects(
      // @ts-expect-error Runtime validation must reject boxed strings.
      () => loadFiles(new String(dir)),
      (err) => {
        assert.ok(err instanceof FeedFileError);
        assert.equal(err.stage, "resolve");
        assert.equal(err.reason, "invalid_url");
        assert.equal(err.code, "feed_file_invalid_url");
        assert.equal(err.cause, undefined);
        return true;
      },
    );
  });
});

describe("read stage", () => {
  it("rejects missing stops.txt with missing_required_file", async () => {
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "stops.txt",
          stage: "read",
          reason: "missing_required_file",
          hasCause: true,
        });
        return true;
      },
    );
  });

  it("rejects missing pathways.txt with missing_required_file", async () => {
    await writeFile(join(dir, "stops.txt"), STOPS_CSV);
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "pathways.txt",
          stage: "read",
          reason: "missing_required_file",
          hasCause: true,
        });
        return true;
      },
    );
  });

  it("treats missing levels.txt as empty levels", async () => {
    await writeValid();
    const result = await loadFiles(dir);
    assert.ok(result.feed !== null);
    assert.ok(Array.isArray(result.diagnostics));
  });

  it("wraps non-ENOENT read failures for required files", async () => {
    await writeValid();
    await writeFile(join(dir, "levels.txt"), LEVELS_CSV);
    await chmod(join(dir, "stops.txt"), 0o000);
    try {
      await assert.rejects(
        () => loadFiles(dir),
        (err) => {
          assertFeedFileError(err, {
            filename: "stops.txt",
            stage: "read",
            reason: "read_failed",
            hasCause: true,
          });
          return true;
        },
      );
    } finally {
      await chmod(join(dir, "stops.txt"), 0o644);
    }
  });

  it("wraps non-ENOENT read failures for levels.txt", async () => {
    await writeValid();
    await writeFile(join(dir, "levels.txt"), LEVELS_CSV);
    await chmod(join(dir, "levels.txt"), 0o000);
    try {
      await assert.rejects(
        () => loadFiles(dir),
        (err) => {
          assertFeedFileError(err, {
            filename: "levels.txt",
            stage: "read",
            reason: "read_failed",
            hasCause: true,
          });
          return true;
        },
      );
    } finally {
      await chmod(join(dir, "levels.txt"), 0o644);
    }
  });
});

describe("decode stage", () => {
  it("rejects invalid UTF-8 with invalid_utf8", async () => {
    await writeFile(join(dir, "stops.txt"), Buffer.from([0xff, 0xfe, 0x00, 0x01]));
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "stops.txt",
          stage: "decode",
          reason: "invalid_utf8",
          hasCause: true,
        });
        return true;
      },
    );
  });

  it("strips a leading UTF-8 BOM", async () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const content = Buffer.from(STOPS_CSV);
    await writeFile(join(dir, "stops.txt"), Buffer.concat([bom, content]));
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    const result = await loadFiles(dir);
    assert.ok(result.feed !== null);
    assert.equal(result.diagnostics.length, 0);
  });
});

describe("csv stage", () => {
  it("rejects malformed quoting with malformed_csv", async () => {
    await writeFile(join(dir, "stops.txt"), 'stop_id,stop_name\n"unclosed,value\n');
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "stops.txt",
          stage: "csv",
          reason: "malformed_csv",
          hasCause: true,
        });
        return true;
      },
    );
  });
});

describe("header stage", () => {
  it("rejects an empty header cell", async () => {
    await writeFile(join(dir, "stops.txt"), "stop_id,,stop_lat\nS1,,40.0\n");
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "stops.txt",
          stage: "header",
          reason: "empty_header",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("rejects duplicate headers", async () => {
    await writeFile(join(dir, "stops.txt"), "stop_id,stop_id,stop_lat\nS1,S1,40.0\n");
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "stops.txt",
          stage: "header",
          reason: "duplicate_header",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("rejects stops.txt missing stop_id", async () => {
    await writeFile(join(dir, "stops.txt"), "stop_name,stop_lat\nFoo,40.0\n");
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "stops.txt",
          stage: "header",
          reason: "missing_header",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("rejects pathways.txt missing required headers", async () => {
    await writeFile(join(dir, "stops.txt"), STOPS_CSV);
    await writeFile(join(dir, "pathways.txt"), "pathway_id,from_stop_id\nP1,S1\n");
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "pathways.txt",
          stage: "header",
          reason: "missing_header",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("rejects levels.txt missing required headers", async () => {
    await writeValid();
    await writeFile(join(dir, "levels.txt"), "level_id\nL1\n");
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "levels.txt",
          stage: "header",
          reason: "missing_header",
          hasCause: false,
        });
        return true;
      },
    );
  });

  it("allows unknown headers", async () => {
    await writeFile(
      join(dir, "stops.txt"),
      "stop_id,stop_name,stop_lat,stop_lon,custom_field\nS1,A,40.0,-75.0,extra\nS2,B,40.1,-75.1,more\n",
    );
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    const result = await loadFiles(dir);
    assert.ok(result.feed !== null);
  });
});

describe("record stage", () => {
  it("rejects unequal record widths", async () => {
    await writeFile(join(dir, "stops.txt"), "stop_id,stop_name\nS1,A,extra\n");
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    await assert.rejects(
      () => loadFiles(dir),
      (err) => {
        assertFeedFileError(err, {
          filename: "stops.txt",
          stage: "record",
          reason: "record_width",
          hasCause: true,
        });
        return true;
      },
    );
  });
});

describe("successful parsing", () => {
  it("returns feed and diagnostics from valid files", async () => {
    await writeValid();
    await writeFile(join(dir, "levels.txt"), LEVELS_CSV);
    const result = await loadFiles(dir);
    assert.ok(result.feed !== null && typeof result.feed === "object");
    assert.ok(Object.isFrozen(result.diagnostics));
    assert.equal(result.diagnostics.length, 0);
  });

  it("permits a final empty physical line", async () => {
    await writeFile(join(dir, "stops.txt"), STOPS_CSV + "\n");
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV + "\n");
    const result = await loadFiles(dir);
    assert.ok(result.feed !== null);
  });

  it("handles quoted CSV fields", async () => {
    await writeFile(
      join(dir, "stops.txt"),
      'stop_id,stop_name,stop_lat,stop_lon\nS1,"Stop, One",40.0,-75.0\nS2,"Stop ""Two""",40.1,-75.1\n',
    );
    await writeFile(join(dir, "pathways.txt"), PATHWAYS_CSV);
    const result = await loadFiles(dir);
    assert.ok(result.feed !== null);
    assert.equal(result.diagnostics.length, 0);
  });

  it("passes diagnostics through from feed normalization", async () => {
    await writeFile(
      join(dir, "stops.txt"),
      "stop_id,stop_name,stop_lat,stop_lon\nS1,A,40.0,-75.0\nS2,B,40.1,-75.1\n",
    );
    await writeFile(
      join(dir, "pathways.txt"),
      "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional\nP1,S1,S9,1,0\n",
    );
    const result = await loadFiles(dir);
    assert.ok(result.diagnostics.length > 0);
  });
});
