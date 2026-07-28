import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  PathwaysRouterError,
  RoutingError,
  NoPathError,
  SameOriginAndDestinationError,
  UnknownElementError,
  DuplicateEntityError,
  InvalidHandleError,
  UnsafeIntegerError,
  NumericOverflowError,
  RowShapeError,
} from "../../src/errors.js";

import { FeedFileError } from "../../src/errors.js";

describe("PathwaysRouterError", () => {
  it("is the base of all library errors", () => {
    const err = new PathwaysRouterError("base", "base");
    assert.ok(err instanceof Error);
    assert.ok(err instanceof PathwaysRouterError);
    assert.equal(err.name, "PathwaysRouterError");
    assert.equal(err.message, "base");
  });
});

describe("RoutingError", () => {
  it("extends PathwaysRouterError", () => {
    const err = new RoutingError("routing", "routing");
    assert.ok(err instanceof PathwaysRouterError);
    assert.ok(err instanceof RoutingError);
    assert.equal(err.name, "RoutingError");
  });
});

describe("NoPathError", () => {
  it("has exact code, message, and attributes", () => {
    const err = new NoPathError("A", "B");
    assert.ok(err instanceof RoutingError);
    assert.ok(err instanceof PathwaysRouterError);
    assert.ok(err instanceof Error);
    assert.equal(err.name, "NoPathError");
    assert.equal(err.code, "no_path");
    assert.equal(err.message, "no path from 'A' to 'B'");
    assert.equal(err.from, "A");
    assert.equal(err.to, "B");
    assert.deepEqual(err.diagnostics, []);
    assert.ok(Object.isFrozen(err.diagnostics));
  });

  it("accepts diagnostics", () => {
    const diags = [{ code: "missing_endpoint" }];
    const err = new NoPathError("X", "Y", { diagnostics: diags });
    assert.equal(err.diagnostics.length, 1);
    assert.ok(Object.isFrozen(err.diagnostics));
    diags.push({ code: "other" });
    assert.equal(err.diagnostics.length, 1);
  });
});

describe("SameOriginAndDestinationError", () => {
  it("has exact code, message, and attributes", () => {
    const err = new SameOriginAndDestinationError("S1");
    assert.ok(err instanceof RoutingError);
    assert.equal(err.name, "SameOriginAndDestinationError");
    assert.equal(err.code, "same_origin_and_destination");
    assert.equal(err.message, "origin and destination are both 'S1'");
    assert.equal(err.elementId, "S1");
    assert.deepEqual(err.diagnostics, []);
    assert.ok(Object.isFrozen(err.diagnostics));
  });
});

describe("UnknownElementError", () => {
  it("has exact code, message, and attributes", () => {
    const err = new UnknownElementError("S1", "origin");
    assert.ok(err instanceof RoutingError);
    assert.equal(err.name, "UnknownElementError");
    assert.equal(err.code, "unknown_element");
    assert.equal(err.message, "unknown origin element 'S1'");
    assert.equal(err.elementId, "S1");
    assert.equal(err.role, "origin");
    assert.deepEqual(err.diagnostics, []);
    assert.ok(Object.isFrozen(err.diagnostics));
  });
});

describe("DuplicateEntityError", () => {
  it("has exact code, message, and attributes", () => {
    const err = new DuplicateEntityError("stops", "S1");
    assert.ok(err instanceof PathwaysRouterError);
    assert.equal(err.name, "DuplicateEntityError");
    assert.equal(err.code, "conflicting_duplicate");
    assert.equal(err.message, "conflicting stops rows for 'S1'");
    assert.equal(err.entityType, "stops");
    assert.equal(err.entityId, "S1");
  });
});

describe("InvalidHandleError", () => {
  it("has exact code and message for Feed", () => {
    const err = new InvalidHandleError("Feed");
    assert.ok(err instanceof PathwaysRouterError);
    assert.equal(err.name, "InvalidHandleError");
    assert.equal(err.code, "invalid_handle");
    assert.equal(err.message, "expected a Feed handle returned by the library");
    assert.equal(err.expected, "Feed");
  });

  it("has exact code and message for Graph", () => {
    const err = new InvalidHandleError("Graph");
    assert.equal(err.message, "expected a Graph handle returned by the library");
    assert.equal(err.expected, "Graph");
  });
});

describe("UnsafeIntegerError", () => {
  it("has exact code, message, and attributes", () => {
    const err = new UnsafeIntegerError("distance", "9007199254740993");
    assert.ok(err instanceof PathwaysRouterError);
    assert.equal(err.name, "UnsafeIntegerError");
    assert.equal(err.code, "unsafe_integer_output");
    assert.equal(
      err.message,
      "distance is outside JavaScript's safe-integer range: 9007199254740993",
    );
    assert.equal(err.field, "distance");
    assert.equal(err.value, "9007199254740993");
  });
});

describe("NumericOverflowError", () => {
  it("has exact code, message, and attributes", () => {
    const err = new NumericOverflowError("elapsedTime");
    assert.ok(err instanceof PathwaysRouterError);
    assert.equal(err.name, "NumericOverflowError");
    assert.equal(err.code, "signed_64_overflow");
    assert.equal(err.message, "elapsedTime exceeds signed 64-bit range");
    assert.equal(err.field, "elapsedTime");
  });
});

describe("RowShapeError", () => {
  it("has exact code, message, and attributes", () => {
    const err = new RowShapeError("stops", 3, "stop_lat", "not a number");
    assert.ok(err instanceof PathwaysRouterError);
    assert.equal(err.name, "RowShapeError");
    assert.equal(err.code, "invalid_row");
    assert.equal(err.message, "invalid stops row 3: not a number at 'stop_lat'");
    assert.equal(err.entityType, "stops");
    assert.equal(err.rowIndex, 3);
    assert.equal(err.field, "stop_lat");
    assert.equal(err.reason, "not a number");
  });
});

describe("FeedFileError", () => {
  it("has exact code, message, and attributes", () => {
    const err = new FeedFileError("/data/gtfs/stops.txt", {
      stage: "read",
      reason: "read_failed",
      cause: new Error("EACCES"),
    });
    assert.ok(err instanceof PathwaysRouterError);
    assert.equal(err.name, "FeedFileError");
    assert.equal(err.code, "feed_file_read_failed");
    assert.equal(
      err.message,
      "failed to read GTFS file 'stops.txt': read_failed",
    );
    assert.equal(err.path, "/data/gtfs/stops.txt");
    assert.equal(err.filename, "stops.txt");
    assert.equal(err.stage, "read");
    assert.equal(err.reason, "read_failed");
    assert.ok(err.cause instanceof Error);
  });

  it("normalizes path and extracts filename", () => {
    const err = new FeedFileError("/a/b/pathways.txt", {
      stage: "csv",
      reason: "malformed_csv",
    });
    assert.equal(err.path, "/a/b/pathways.txt");
    assert.equal(err.filename, "pathways.txt");
    assert.equal(err.code, "feed_file_malformed_csv");
    assert.equal(
      err.message,
      "failed to csv GTFS file 'pathways.txt': malformed_csv",
    );
    assert.equal(err.cause, undefined);
  });

  it("supports all valid stages", () => {
    const stages = ["resolve", "read", "decode", "csv", "header", "record"];
    for (const stage of stages) {
      const err = new FeedFileError("/x/f.txt", {
        stage,
        reason: "read_failed",
      });
      assert.equal(err.stage, stage);
    }
  });

  it("supports all valid reasons", () => {
    const reasons = [
      "invalid_url",
      "missing_required_file",
      "read_failed",
      "invalid_utf8",
      "malformed_csv",
      "duplicate_header",
      "missing_header",
      "empty_header",
      "record_width",
    ];
    for (const reason of reasons) {
      const err = new FeedFileError("/x/f.txt", {
        stage: "resolve",
        reason,
      });
      assert.equal(err.reason, reason);
      assert.equal(err.code, `feed_file_${reason}`);
    }
  });

  it("rejects invalid stages and reasons", () => {
    assert.throws(
      () => new FeedFileError("/x/f.txt", { stage: "download", reason: "read_failed" }),
      TypeError,
    );
    assert.throws(
      () => new FeedFileError("/x/f.txt", { stage: "read", reason: "permission_denied" }),
      TypeError,
    );
  });
});

describe("error immutability", () => {
  it("freezes every concrete library error", () => {
    const errors = [
      new PathwaysRouterError("base", "base"),
      new RoutingError("routing", "routing"),
      new NoPathError("A", "B"),
      new SameOriginAndDestinationError("A"),
      new UnknownElementError("A", "origin"),
      new DuplicateEntityError("stops", "A"),
      new InvalidHandleError("Feed"),
      new UnsafeIntegerError("field", "1"),
      new NumericOverflowError("field"),
      new RowShapeError("stops", 0, "stop_id", "bad"),
      new FeedFileError("/x/f.txt"),
    ];
    for (const err of errors) {
      assert.equal(Object.isFrozen(err), true, err.name);
      assert.throws(() => {
        err.code = "changed";
      }, TypeError);
    }
  });
});
