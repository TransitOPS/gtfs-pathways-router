import { test } from "node:test";
import assert from "node:assert/strict";
import {
  STAGES,
  classifyOutcome,
  renderBytes,
  renderDiagnosticOverview,
  renderDiagnostics,
  renderCancelled,
  renderProblem,
  renderStationDetail,
  renderStationProblem,
  renderStepper,
  renderStations,
  renderSummaryPanel,
  renderUnsupported,
  UNSUPPORTED_REASON_ID,
} from "../../web/src/main.js";

function makeDoc() {
  return {
    createElement(/** @type {string} */ tagName) {
      /** @type {any} */
      const node = {
        tagName: tagName.toUpperCase(),
        className: "",
        attributes: {},
        children: [],
        _text: "",
        appendChild(/** @type {any} */ child) {
          this.children.push(child);
          return child;
        },
        setAttribute(/** @type {string} */ name, /** @type {string} */ value) {
          this.attributes[name] = String(value);
        },
        get textContent() {
          return (
            this._text +
            this.children.map((/** @type {any} */ c) => c.textContent).join("")
          );
        },
        set textContent(value) {
          this._text = String(value);
          this.children.length = 0;
        },
      };
      return node;
    },
  };
}

/**
 * @param {any} root
 * @returns {Generator<any, void, unknown>}
 */
function* walk(root) {
  for (const child of root.children) {
    yield child;
    yield* walk(child);
  }
}

/**
 * @param {any} root
 * @param {string} tag
 */
function findAll(root, tag) {
  return [...walk(root)].filter((n) => n.tagName === tag);
}

/**
 * @param {any} root
 * @param {(node: any) => boolean} predicate
 */
function findFirst(root, predicate) {
  for (const node of walk(root)) {
    if (predicate(node)) return node;
  }
  return null;
}

/**
 * @param {any} node
 * @param {string} name
 */
function hasClass(node, name) {
  return String(node.className).split(/\s+/).includes(name);
}

/** @param {Partial<import("../../web/src/contracts.js").Diagnostic>} [overrides] */
function diagnostic(overrides = {}) {
  /** @type {import("../../web/src/contracts.js").Diagnostic} */
  const base = {
    severity: "error",
    code: "diag_code",
    entityType: "stops",
    entityId: "A",
    message: "Something is wrong",
    detail: null,
  };
  return { ...base, ...overrides };
}

/** @param {Partial<import("../../web/src/contracts.js").PipelineSummary>} [overrides] */
function summary(overrides = {}) {
  /** @type {import("../../web/src/contracts.js").PipelineSummary} */
  const base = {
    sessionId: "s1",
    archiveBytes: 2048,
    members: [
      {
        name: "stops.txt",
        role: "stops",
        compressedBytes: 512,
        uncompressedBytes: 1536,
        method: 8,
        depth: 0,
      },
      {
        name: "pathways.txt",
        role: "pathways",
        compressedBytes: 256,
        uncompressedBytes: 768,
        method: 8,
        depth: 0,
      },
      {
        name: "levels.txt",
        role: "levels",
        compressedBytes: 128,
        uncompressedBytes: 256,
        method: 8,
        depth: 0,
      },
    ],
    rowCounts: { stops: 2, pathways: 1, levels: 0 },
    stations: [{ id: "A", name: "Entrance A", pathwayCount: 1 }],
    diagnosticSummary: {
      stationCount: 1,
      cleanStationCount: 1,
      warningStationCount: 0,
      errorStationCount: 0,
      unassignedErrorCount: 0,
      unassignedWarningCount: 0,
      stations: [
        {
          id: "A",
          name: "Entrance A",
          pathwayCount: 1,
          errorCount: 0,
          warningCount: 0,
          diagnostics: [],
        },
      ],
      unassignedDiagnostics: [],
    },
    diagnostics: [],
    timings: {
      "reading-directory": 1.2,
      validating: 2.3,
      decompressing: 3.4,
      parsing: 4.5,
      loading: 5.6,
      building: 6.7,
      total: 23.7,
    },
    bytes: { sliced: 896, decompressed: 2560, nestedInflated: 0 },
  };
  return { ...base, ...overrides };
}

/** An unreachable-by-default single-entrance report. */
function stationReport() {
  return {
    station: { id: "STATION", name: "Union" },
    entranceCount: 1,
    platformCount: 1,
    routeCount: 1,
    reachableRouteCount: 0,
    stepFreeRouteCount: 0,
    entrances: [
      {
        id: "ENTRANCE",
        name: "North Entrance",
        platformRoutes: [
          {
            platform: { id: "PLATFORM", name: "Platform A" },
            status: "reachable",
            itinerary: {
              arrivalStopId: "BOARDING",
              durationSeconds: 75,
              distanceMeters: 123.4,
              generalizedCost: 98,
              steps: [],
            },
            stepFreeItinerary: null,
          },
        ],
      },
    ],
  };
}

test("zero diagnostics renders the empty-diagnostics message, not an empty table", () => {
  const el = renderDiagnostics(makeDoc(), []);
  assert.equal(findAll(el, "TABLE").length, 0);
  assert.match(el.textContent, /no diagnostics/i);
});

test("diagnostics overview shows station status first, then station groups", () => {
  const el = renderDiagnosticOverview(makeDoc(), {
    stationCount: 2,
    cleanStationCount: 1,
    warningStationCount: 0,
    errorStationCount: 1,
    unassignedErrorCount: 0,
    unassignedWarningCount: 1,
    stations: [
      {
        id: "A",
        name: "Affected <station>",
        pathwayCount: 1,
        errorCount: 1,
        warningCount: 1,
        diagnostics: [diagnostic(), diagnostic({ severity: "warning" })],
      },
      {
        id: "B",
        name: "Clean station",
        pathwayCount: 1,
        errorCount: 0,
        warningCount: 0,
        diagnostics: [],
      },
    ],
    unassignedDiagnostics: [diagnostic({ entityType: "feed", entityId: null })],
  });

  assert.equal(findAll(el, "SCRIPT").length, 0);
  assert.match(el.textContent, /1 clean/);
  assert.match(el.textContent, /1 with errors/);
  assert.match(el.textContent, /Affected <station>/);
  assert.match(el.textContent, /Diagnostics by station/);
  assert.match(el.textContent, /Feed-level diagnostics/);
  assert.equal(findAll(el, "TABLE").length, 3);
});

test("a diagnostic message containing <script> stays literal text and creates no element", () => {
  const payload = "<script>alert(1)</script>";
  const el = renderDiagnostics(makeDoc(), [diagnostic({ message: payload })]);

  assert.equal(findAll(el, "SCRIPT").length, 0);
  const cell = findFirst(
    el,
    (n) => n.tagName === "TD" && n.textContent.includes(payload),
  );
  assert.ok(cell, "a cell carries the literal markup as text");
  assert.equal(cell.textContent, payload);
});

test("severity is rendered as text as well as a class", () => {
  const el = renderDiagnostics(makeDoc(), [
    diagnostic({ severity: "error" }),
    diagnostic({ severity: "warning" }),
  ]);

  const rows = findAll(el, "TR").filter((r) => findAll(r, "TD").length > 0);
  assert.equal(rows.length, 2);

  const errorCell = findFirst(rows[0], (n) => hasClass(n, "sev-error"));
  assert.ok(errorCell, "error row carries the severity class");
  assert.equal(errorCell.textContent, "Error");

  const warningCell = findFirst(rows[1], (n) => hasClass(n, "sev-warning"));
  assert.ok(warningCell, "warning row carries the severity class");
  assert.equal(warningCell.textContent, "Warning");
});

test("feed_no_pathways maps to the partial state, not the error state", () => {
  const err = {
    code: "feed_no_pathways",
    message: "No pathways member",
    detail: null,
  };
  assert.equal(classifyOutcome(err), "partial");

  const el = renderProblem(makeDoc(), err);
  assert.ok(hasClass(el, "state-partial"));
  assert.equal(hasClass(el, "state-error"), false);
  assert.match(el.textContent, /no pathways/i);

  const failed = renderProblem(makeDoc(), {
    code: "zip_truncated",
    message: "Bad",
    detail: null,
  });
  assert.ok(hasClass(failed, "state-error"));
  assert.equal(
    classifyOutcome({ code: "zip_truncated", message: "Bad", detail: null }),
    "error",
  );
});

test("byte counts render with tabular formatting and the unit label", () => {
  const el = renderBytes(makeDoc(), 1234567);
  assert.match(el.textContent, /1,234,567/);
  assert.match(el.textContent, /bytes/);
  const num = findFirst(el, (n) => hasClass(n, "num"));
  assert.ok(num, "the number carries the tabular-nums class");
  assert.equal(num.textContent, "1,234,567");
});

test("problem messages with markup stay literal text", () => {
  const el = renderProblem(makeDoc(), {
    code: "csv_error",
    message: 'bad <img src=x onerror="alert(1)"> row',
    detail: null,
  });
  assert.equal(findAll(el, "IMG").length, 0);
  assert.ok(
    findFirst(el, (n) =>
      n.textContent.includes('<img src=x onerror="alert(1)">'),
    ),
  );
});

test("the stepper marks prior stages done, the current stage active, in order", () => {
  const el = renderStepper(makeDoc(), "parsing", 3, 10);
  const items = findAll(el, "LI");
  assert.equal(items.length, STAGES.length);

  const parsingIndex = STAGES.indexOf("parsing");
  items.forEach((item, i) => {
    if (i < parsingIndex)
      assert.ok(hasClass(item, "is-done"), `stage ${i} done`);
    else if (i === parsingIndex)
      assert.ok(hasClass(item, "is-active"), "current active");
    else {
      assert.equal(hasClass(item, "is-done"), false);
      assert.equal(hasClass(item, "is-active"), false);
    }
  });

  assert.equal(items[parsingIndex].attributes["aria-current"], "step");
  assert.match(items[parsingIndex].textContent, /3 of 10/);
});

test("the summary panel has Stations, Diagnostics, and Stats tabs in order", () => {
  const s = summary({
    members: [
      {
        name: "<b>stops.txt</b>",
        role: "stops",
        compressedBytes: 512,
        uncompressedBytes: 1536,
        method: 8,
        depth: 0,
      },
    ],
    diagnostics: [diagnostic()],
  });
  const el = renderSummaryPanel(makeDoc(), s);

  assert.equal(findAll(el, "SCRIPT").length, 0);
  assert.equal(findAll(el, "B").length, 0);
  assert.ok(
    findFirst(el, (n) => n.textContent === "<b>stops.txt</b>"),
    "member name stays literal",
  );

  assert.match(el.textContent, /2,048/);
  assert.match(el.textContent, /896/);
  assert.match(el.textContent, /2,560/);
  // The contract is that the panel names each entity type, not how it cases
  // them: the row-count labels read as labels alongside Bytes and Timings.
  assert.match(el.textContent, /stops/i);
  assert.match(el.textContent, /pathways/i);
  assert.match(el.textContent, /levels/i);
  assert.match(el.textContent, /Stations with pathways/);
  assert.match(el.textContent, /Entrance A/);
  assert.match(el.textContent, /Total/);
  assert.equal(findAll(el, "TABLE").length >= 5, true);

  const tabs = findAll(el, "BUTTON").filter((node) => hasClass(node, "tab"));
  assert.deepEqual(
    tabs.map((tab) => tab.textContent),
    ["Stations", "Diagnostics", "Stats"],
  );
  assert.equal(tabs[0].attributes["aria-selected"], "true");
  assert.equal(tabs[1].attributes["aria-selected"], "false");
  assert.equal(tabs[2].attributes["aria-selected"], "false");

  const panels = findAll(el, "SECTION").filter((node) =>
    hasClass(node, "tab-panel"),
  );
  assert.equal(panels.length, 3);
  assert.equal(panels[0].attributes.hidden, undefined);
  assert.equal(panels[1].attributes.hidden, "");
  assert.equal(panels[2].attributes.hidden, "");
});

test("station names and identifiers render as literal text", () => {
  const payload = "<script>station</script>";
  const el = renderStations(makeDoc(), [
    { id: "<id>", name: payload, pathwayCount: 3 },
  ]);

  assert.equal(findAll(el, "SCRIPT").length, 0);
  assert.ok(findFirst(el, (n) => n.textContent === payload));
  assert.ok(findFirst(el, (n) => n.textContent === "<id>"));
  assert.match(el.textContent, /3/);
});

test("station list links to an individual station view", () => {
  const el = renderStations(makeDoc(), [
    { id: "S 1", name: "<station>", pathwayCount: 3 },
  ]);
  const link = findFirst(el, (node) => node.tagName === "A");
  assert.ok(link);
  assert.equal(link.textContent, "<station>");
  assert.equal(link.attributes.href, "#station=S%201");
});

test("station detail groups routes by entrance and renders route evidence", () => {
  const el = renderStationDetail(makeDoc(), {
    station: { id: "STATION", name: "Test Station" },
    entranceCount: 1,
    platformCount: 1,
    routeCount: 1,
    reachableRouteCount: 1,
    stepFreeRouteCount: 1,
    entrances: [
      {
        id: "ENTRANCE",
        name: "North Entrance",
        platformRoutes: [
          {
            platform: { id: "PLATFORM", name: "Platform A" },
            status: "reachable",
            itinerary: {
              arrivalStopId: "BOARDING",
              durationSeconds: 75,
              distanceMeters: 123.4,
              generalizedCost: 98,
              steps: [
                {
                  relativeDirection: "follow_signs",
                  streetName: "<script>Platform A</script>",
                  distanceMeters: 123.4,
                  nameDerived: false,
                },
              ],
            },
            stepFreeItinerary: {
              arrivalStopId: "BOARDING",
              durationSeconds: 80,
              distanceMeters: 130,
              generalizedCost: 102,
              steps: [],
            },
          },
        ],
      },
    ],
  });

  assert.equal(findAll(el, "SCRIPT").length, 0);
  assert.match(el.textContent, /All stations/);
  assert.match(el.textContent, /North Entrance/);
  assert.match(el.textContent, /Platform A/);
  assert.match(el.textContent, /Reachable/);
  assert.match(el.textContent, /1m 15s/);
  assert.match(el.textContent, /123\.4 m/);
  assert.match(el.textContent, /Available/);
  assert.match(el.textContent, /follow signs/);
  assert.ok(findFirst(el, (node) => node.tagName === "DETAILS"));
});

test("an empty station list explains why no table is shown", () => {
  const el = renderStations(makeDoc(), []);
  assert.equal(findAll(el, "TABLE").length, 0);
  assert.match(el.textContent, /no top-level stations/i);
});

test("the unsupported state names minimum browser versions", () => {
  const el = renderUnsupported(makeDoc(), "deflate");
  assert.match(el.textContent, /Chromium 80/);
  assert.match(el.textContent, /Firefox 113/);
  assert.match(el.textContent, /Safari 16\.4/);
});

test("cancelling names the file that was abandoned and offers the next step", () => {
  const el = renderCancelled(makeDoc(), "big.zip");

  assert.ok(hasClass(el, "state-cancelled"));
  assert.match(el.textContent, /Load cancelled/);
  assert.match(el.textContent, /big\.zip was not loaded/);
  assert.match(el.textContent, /Choose a feed/);
});

test("the cancelled heading is focusable so focus survives the cancel button leaving", () => {
  const el = renderCancelled(makeDoc(), "big.zip");

  const title = findFirst(el, (n) => hasClass(n, "problem-title"));
  assert.ok(title, "a problem title is rendered");
  assert.equal(title.attributes["tabindex"], "-1");
});

test("severity is stated in words, not only in the rule color", () => {
  const failed = renderProblem(makeDoc(), {
    code: "zip_truncated",
    message: "Bad",
    detail: null,
  });
  const partial = renderProblem(makeDoc(), {
    code: "feed_no_pathways",
    message: "None",
    detail: null,
  });

  assert.equal(
    findFirst(failed, (n) => hasClass(n, "problem-kicker")).textContent,
    "Error",
  );
  assert.equal(
    findFirst(partial, (n) => hasClass(n, "problem-kicker")).textContent,
    "Warning",
  );
});

test("the unsupported reason carries the id the picker describes itself with", () => {
  const el = renderUnsupported(makeDoc(), "worker");

  const message = findFirst(el, (n) => hasClass(n, "problem-message"));
  assert.ok(message, "a message is rendered");
  assert.equal(message.attributes["id"], UNSUPPORTED_REASON_ID);
});

test("stage progress names its unit rather than reading as a row count", () => {
  const el = renderStepper(makeDoc(), "parsing", 4, 6);

  assert.match(el.textContent, /Step 4 of 6/);
});

test("member rows carry the labels the stacked layout needs below 40em", () => {
  const el = renderSummaryPanel(makeDoc(), summary());

  const table = findFirst(el, (n) => hasClass(n, "members"));
  assert.ok(hasClass(table, "stack-table"), "members opts into stack mode");

  const bodyRow = findAll(table, "TR").find((r) => findAll(r, "TD").length > 0);
  const labels = findAll(bodyRow, "TD").map((c) => c.attributes["data-label"]);
  assert.deepEqual(labels, ["File", "Role", "Compressed", "Uncompressed"]);
});

test("a failed station report replaces the loading copy instead of appending to it", () => {
  const el = renderStationProblem(makeDoc(), "Union", "worker died");

  assert.match(el.textContent, /Could not build routes: worker died/);
  assert.equal(
    /Building entrance-to-platform routes/.test(el.textContent),
    false,
    "the loading sentence must not survive alongside the error",
  );
});

test("an unreachable platform leaves the step-free cell unstyled, not marked failed", () => {
  const report = stationReport();
  report.entrances[0].platformRoutes[0].status = "unreachable";
  report.entrances[0].platformRoutes[0].itinerary = null;
  report.entrances[0].platformRoutes[0].stepFreeItinerary = null;

  const el = renderStationDetail(makeDoc(), report);

  const stepFree = findFirst(
    el,
    (n) => n.attributes["data-label"] === "Step-free",
  );
  assert.ok(stepFree, "a step-free cell is rendered");
  assert.equal(stepFree.textContent, "—");
  assert.equal(
    hasClass(stepFree, "status-fail"),
    false,
    "an absent answer is not a failed one",
  );
});
