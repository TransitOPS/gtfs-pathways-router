import { createPipelineClient } from "./client.js";

/** @typedef {import("./contracts.js").PipelineSummary} PipelineSummary */
/** @typedef {import("./contracts.js").Diagnostic} Diagnostic */
/** @typedef {import("./contracts.js").PipelineErrorPayload} PipelineErrorPayload */
/** @typedef {import("./contracts.js").PipelineStage} PipelineStage */
/** @typedef {import("./contracts.js").StationReport} StationReport */

/** @typedef {{ tagName: string, className: string, children: unknown[], appendChild(child: unknown): unknown, setAttribute(name: string, value: string): void, textContent: string }} NodeLike */
/** @typedef {{ createElement(tag: string): NodeLike }} DocLike */

export const STAGES = /** @type {ReadonlyArray<PipelineStage>} */ ([
  "reading-directory",
  "validating",
  "decompressing",
  "parsing",
  "loading",
  "building",
]);

export const STAGE_LABELS =
  /** @type {Readonly<Record<PipelineStage, string>>} */ ({
    "reading-directory": "Reading directory",
    validating: "Validating",
    decompressing: "Decompressing",
    parsing: "Parsing",
    loading: "Loading",
    building: "Building",
  });

const COUNT_FORMAT = new Intl.NumberFormat("en-US");
const MS_FORMAT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** @param {number} seconds */
function formatDuration(seconds) {
  const wholeSeconds = Math.round(seconds);
  const minutes = Math.floor(wholeSeconds / 60);
  const remainder = wholeSeconds % 60;
  return minutes > 0 ? `${minutes}m ${remainder}s` : `${remainder}s`;
}

/** @param {string} direction */
function formatDirection(direction) {
  return direction
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .toLowerCase();
}

/**
 * @param {DocLike} doc
 * @param {string} tag
 * @param {string | null} [className]
 * @param {string} [text]
 * @returns {NodeLike}
 */
function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** @param {DocLike} doc */
function renderResetButton(doc) {
  const button = el(doc, "button", "btn btn-secondary reset-feed", "Reset feed");
  button.setAttribute("id", "reset-feed");
  button.setAttribute("type", "button");
  return button;
}

/** @param {PipelineErrorPayload} error */
export function classifyOutcome(error) {
  return error.code === "feed_no_pathways" ? "partial" : "error";
}

/**
 * @param {DocLike} doc
 * @param {number} value
 * @returns {NodeLike}
 */
export function renderBytes(doc, value) {
  const wrap = el(doc, "span", "bytes");
  wrap.appendChild(el(doc, "span", "num", COUNT_FORMAT.format(value)));
  wrap.appendChild(el(doc, "span", "unit", "bytes"));
  return wrap;
}

/**
 * @param {DocLike} doc
 * @param {number} value
 * @param {string} unit
 * @returns {NodeLike}
 */
function renderMeasure(doc, value, unit) {
  const wrap = el(doc, "span", "bytes");
  wrap.appendChild(el(doc, "span", "num", MS_FORMAT.format(value)));
  wrap.appendChild(el(doc, "span", "unit", unit));
  return wrap;
}

/**
 * @param {DocLike} doc
 * @param {ReadonlyArray<Diagnostic>} diagnostics
 * @returns {NodeLike}
 */
export function renderDiagnostics(doc, diagnostics) {
  if (diagnostics.length === 0) {
    return el(
      doc,
      "p",
      "empty-note",
      "No diagnostics. The feed parsed cleanly.",
    );
  }

  const labels = ["Severity", "Code", "Entity", "Message"];
  const table = el(doc, "table", "table diagnostics");
  const headRow = el(doc, "tr");
  for (const label of labels) headRow.appendChild(el(doc, "th", null, label));
  const thead = el(doc, "thead");
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = el(doc, "tbody");
  for (const item of diagnostics) {
    const row = el(doc, "tr", `sev-${item.severity}`);
    const cells = [
      el(
        doc,
        "td",
        `sev sev-${item.severity}`,
        item.severity === "error" ? "Error" : "Warning",
      ),
      el(doc, "td", "cell-code", item.code),
      el(
        doc,
        "td",
        null,
        item.entityId == null
          ? item.entityType
          : `${item.entityType} ${item.entityId}`,
      ),
      el(doc, "td", null, item.message),
    ];
    cells.forEach((cell, i) => {
      cell.setAttribute("data-label", labels[i]);
      row.appendChild(cell);
    });
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  return table;
}

/**
 * @param {DocLike} doc
 * @param {import("./contracts.js").DiagnosticSummary} summary
 * @returns {NodeLike}
 */
export function renderDiagnosticOverview(doc, summary) {
  const root = el(doc, "div", "diagnostic-overview");
  const counts = el(doc, "p", "diagnostic-counts");
  counts.appendChild(
    el(
      doc,
      "span",
      "status-pass",
      `${COUNT_FORMAT.format(summary.cleanStationCount)} clean`,
    ),
  );
  counts.appendChild(el(doc, "span", "panel-meta-sep", "·"));
  counts.appendChild(
    el(
      doc,
      "span",
      "status-warning",
      `${COUNT_FORMAT.format(summary.warningStationCount)} warnings only`,
    ),
  );
  counts.appendChild(el(doc, "span", "panel-meta-sep", "·"));
  counts.appendChild(
    el(
      doc,
      "span",
      "status-fail",
      `${COUNT_FORMAT.format(summary.errorStationCount)} with errors`,
    ),
  );
  if (summary.unassignedDiagnostics.length > 0) {
    counts.appendChild(el(doc, "span", "panel-meta-sep", "·"));
    counts.appendChild(
      el(
        doc,
        "span",
        null,
        `${COUNT_FORMAT.format(summary.unassignedDiagnostics.length)} feed-level`,
      ),
    );
  }
  root.appendChild(counts);

  if (summary.stationCount === 0) {
    root.appendChild(
      el(doc, "p", "empty-note", "No pathway stations are available to summarize."),
    );
  } else {
    const labels = ["Station", "Errors", "Warnings", "Status"];
    const table = el(doc, "table", "table diagnostic-stations");
    const headRow = el(doc, "tr");
    for (const label of labels) {
      const header = el(
        doc,
        "th",
        ["Errors", "Warnings"].includes(label) ? "num" : null,
        label,
      );
      header.setAttribute("scope", "col");
      headRow.appendChild(header);
    }
    const thead = el(doc, "thead");
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = el(doc, "tbody");
    for (const station of summary.stations) {
      const row = el(doc, "tr");
      const link = el(doc, "a", "station-link", station.name);
      link.setAttribute("href", `#station=${encodeURIComponent(station.id)}`);
      const status =
        station.errorCount > 0
          ? { className: "status-fail", label: "Errors" }
          : station.warningCount > 0
            ? { className: "status-warning", label: "Warnings" }
            : { className: "status-pass", label: "Clean" };
      const stationCell = el(doc, "td", null);
      stationCell.appendChild(link);
      const cells = [
        stationCell,
        el(doc, "td", "num", COUNT_FORMAT.format(station.errorCount)),
        el(doc, "td", "num", COUNT_FORMAT.format(station.warningCount)),
        el(doc, "td", status.className, status.label),
      ];
      cells.forEach((cell, index) => {
        cell.setAttribute("data-label", labels[index]);
        row.appendChild(cell);
      });
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    const wrap = el(doc, "div", "table-wrap");
    wrap.appendChild(table);
    root.appendChild(wrap);
  }

  const affectedStations = summary.stations.filter(
    (station) => station.errorCount > 0 || station.warningCount > 0,
  );
  if (affectedStations.length === 0) {
    root.appendChild(
      el(doc, "p", "empty-note", "No station-level diagnostics."),
    );
  } else {
    const groups = el(doc, "div", "diagnostic-groups");
    groups.appendChild(
      el(doc, "h4", "panel-col-title", "Diagnostics by station"),
    );
    for (const station of affectedStations) {
      const group = el(doc, "section", "diagnostic-group");
      const title = el(doc, "h5", "diagnostic-group-title");
      const link = el(doc, "a", "station-link", station.name);
      link.setAttribute("href", `#station=${encodeURIComponent(station.id)}`);
      title.appendChild(link);
      group.appendChild(title);
      group.appendChild(
        el(
          doc,
          "p",
          "diagnostic-group-meta",
          `${COUNT_FORMAT.format(station.errorCount)} errors · ${COUNT_FORMAT.format(station.warningCount)} warnings`,
        ),
      );
      group.appendChild(renderDiagnostics(doc, station.diagnostics));
      groups.appendChild(group);
    }
    root.appendChild(groups);
  }

  if (summary.unassignedDiagnostics.length > 0) {
    const group = el(doc, "section", "diagnostic-group diagnostic-unassigned");
    group.appendChild(el(doc, "h4", "diagnostic-group-title", "Feed-level diagnostics"));
    group.appendChild(
      el(
        doc,
        "p",
        "diagnostic-group-meta",
        `${COUNT_FORMAT.format(summary.unassignedErrorCount)} errors · ${COUNT_FORMAT.format(summary.unassignedWarningCount)} warnings`,
      ),
    );
    group.appendChild(renderDiagnostics(doc, summary.unassignedDiagnostics));
    root.appendChild(group);
  }

  return root;
}

/**
 * @param {DocLike} doc
 * @param {PipelineErrorPayload} error
 * @returns {NodeLike}
 */
export function renderProblem(doc, error) {
  const outcome = classifyOutcome(error);
  const root = el(doc, "div", `problem state-${outcome}`);

  const title = el(
    doc,
    "h2",
    "problem-title",
    outcome === "partial" ? "No pathways in this feed" : "Load failed",
  );
  title.setAttribute("tabindex", "-1");
  root.appendChild(title);
  root.appendChild(el(doc, "p", "problem-message", error.message));
  root.appendChild(
    el(
      doc,
      "p",
      "problem-recovery",
      outcome === "partial"
        ? "This archive parsed, but it has no pathways.txt member, so there is nothing to route. Choose a feed that includes pathways."
        : "The feed could not be processed. Check the file and choose it again.",
    ),
  );
  root.appendChild(el(doc, "p", "problem-code", `Code: ${error.code}`));
  return root;
}

/**
 * @param {DocLike} doc
 * @param {"deflate" | "worker"} reason
 * @returns {NodeLike}
 */
export function renderUnsupported(doc, reason) {
  const root = el(doc, "div", "problem state-unsupported");
  const title = el(doc, "h2", "problem-title", "Browser not supported");
  title.setAttribute("tabindex", "-1");
  root.appendChild(title);
  root.appendChild(
    el(
      doc,
      "p",
      "problem-message",
      reason === "worker"
        ? "Web workers are unavailable in this browser, so the feed cannot be processed."
        : "This browser cannot decompress GTFS archives.",
    ),
  );
  root.appendChild(
    el(
      doc,
      "p",
      "problem-recovery",
      "Requires Chromium 80+, Firefox 113+, or Safari 16.4+ (DecompressionStream with deflate-raw).",
    ),
  );
  return root;
}

/**
 * @param {DocLike} doc
 * @param {PipelineStage | null} currentStage
 * @param {number | null} done
 * @param {number | null} total
 * @returns {NodeLike}
 */
export function renderStepper(doc, currentStage, done, total) {
  const list = el(doc, "ol", "stepper");
  const activeIndex =
    currentStage == null ? STAGES.length : STAGES.indexOf(currentStage);

  STAGES.forEach((stage, i) => {
    const item = el(doc, "li", "stepper-step");
    const marker = el(doc, "span", "stepper-marker");
    if (i < activeIndex) {
      item.className += " is-done";
      marker.textContent = "✓";
    } else if (i === activeIndex) {
      item.className += " is-active";
      item.setAttribute("aria-current", "step");
    }
    item.appendChild(marker);
    item.appendChild(el(doc, "span", "stepper-label", STAGE_LABELS[stage]));
    if (i === activeIndex && total != null) {
      item.appendChild(
        el(
          doc,
          "span",
          "stepper-count num",
          `${COUNT_FORMAT.format(done ?? 0)} of ${COUNT_FORMAT.format(total)}`,
        ),
      );
    }
    list.appendChild(item);
  });
  return list;
}

/**
 * @param {DocLike} doc
 * @param {string} label
 * @param {NodeLike} value
 * @returns {NodeLike}
 */
function measureRow(doc, label, value) {
  const row = el(doc, "tr");
  row.appendChild(el(doc, "td", null, label));
  const cell = el(doc, "td", "num");
  cell.appendChild(value);
  row.appendChild(cell);
  return row;
}

/**
 * @param {DocLike} doc
 * @param {ReadonlyArray<{ id: string, label: string, content: NodeLike }>} tabs
 * @returns {NodeLike}
 */
function renderTabset(doc, tabs) {
  const root = el(doc, "div", "tabset");
  const list = el(doc, "div", "tabs");
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-label", "Feed details");

  for (const [index, tab] of tabs.entries()) {
    const button = el(doc, "button", "tab", tab.label);
    button.setAttribute("type", "button");
    button.setAttribute("role", "tab");
    button.setAttribute("id", `${tab.id}-tab`);
    button.setAttribute("aria-controls", `${tab.id}-panel`);
    button.setAttribute("aria-selected", String(index === 0));
    button.setAttribute("tabindex", index === 0 ? "0" : "-1");
    list.appendChild(button);
  }
  root.appendChild(list);

  for (const [index, tab] of tabs.entries()) {
    const panel = el(doc, "section", "tab-panel");
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("id", `${tab.id}-panel`);
    panel.setAttribute("aria-labelledby", `${tab.id}-tab`);
    if (index !== 0) panel.setAttribute("hidden", "");
    panel.appendChild(tab.content);
    root.appendChild(panel);
  }

  return root;
}

/**
 * @param {DocLike} doc
 * @param {PipelineSummary["stations"]} stations
 * @returns {NodeLike}
 */
export function renderStations(doc, stations) {
  if (stations.length === 0) {
    return el(
      doc,
      "p",
      "empty-note",
      "No top-level stations have pathway endpoints.",
    );
  }

  const labels = ["Station", "ID", "Pathways"];
  const table = el(doc, "table", "table stations");
  const headRow = el(doc, "tr");
  for (const label of labels) {
    const header = el(doc, "th", label === "Pathways" ? "num" : null, label);
    header.setAttribute("scope", "col");
    headRow.appendChild(header);
  }
  const thead = el(doc, "thead");
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = el(doc, "tbody");
  for (const station of stations) {
    const row = el(doc, "tr");
    const name = el(doc, "a", "station-link", station.name);
    name.setAttribute("href", `#station=${encodeURIComponent(station.id)}`);
    const cells = [
      el(doc, "td", null),
      el(doc, "td", "cell-code", station.id),
      el(doc, "td", "num", COUNT_FORMAT.format(station.pathwayCount)),
    ];
    cells[0].appendChild(name);
    cells.forEach((cell, i) => {
      cell.setAttribute("data-label", labels[i]);
      row.appendChild(cell);
    });
    tbody.appendChild(row);
  }
  table.appendChild(tbody);
  return table;
}

/**
 * @param {DocLike} doc
 * @param {StationReport} report
 * @returns {NodeLike}
 */
export function renderStationDetail(doc, report) {
  const root = el(doc, "section", "panel station-detail");
  const back = el(doc, "a", "back-link", "All stations");
  back.setAttribute("href", "#stations");
  root.appendChild(back);
  root.appendChild(renderResetButton(doc));

  const head = el(doc, "div", "panel-head");
  const title = el(doc, "h2", "panel-title", report.station.name);
  title.setAttribute("tabindex", "-1");
  head.appendChild(title);
  head.appendChild(el(doc, "p", "panel-meta", report.station.id));
  root.appendChild(head);

  const summary = el(doc, "p", "station-route-summary");
  summary.appendChild(
    el(
      doc,
      "span",
      "num",
      `${COUNT_FORMAT.format(report.reachableRouteCount)} of ${COUNT_FORMAT.format(report.routeCount)}`,
    ),
  );
  summary.appendChild(el(doc, "span", null, " entrance-to-platform routes reachable"));
  summary.appendChild(el(doc, "span", "panel-meta-sep", "·"));
  summary.appendChild(
    el(
      doc,
      "span",
      "num",
      `${COUNT_FORMAT.format(report.stepFreeRouteCount)} step-free`,
    ),
  );
  root.appendChild(summary);

  if (report.entranceCount === 0) {
    root.appendChild(
      el(doc, "p", "empty-note", "This station has no entrance stops."),
    );
    return root;
  }
  if (report.platformCount === 0) {
    root.appendChild(
      el(doc, "p", "empty-note", "This station has no platform stops."),
    );
    return root;
  }

  for (const entrance of report.entrances) {
    const group = el(doc, "section", "station-route-group");
    const heading = el(doc, "h3", "station-route-title", entrance.name);
    group.appendChild(heading);
    group.appendChild(el(doc, "p", "station-route-id cell-code", entrance.id));

    const labels = [
      "Platform",
      "Status",
      "Time",
      "Distance",
      "Cost",
      "Step-free",
      "Instructions",
    ];
    const table = el(doc, "table", "table routes");
    const headRow = el(doc, "tr");
    for (const label of labels) {
      const header = el(
        doc,
        "th",
        ["Time", "Distance", "Cost"].includes(label) ? "num" : null,
        label,
      );
      header.setAttribute("scope", "col");
      headRow.appendChild(header);
    }
    const thead = el(doc, "thead");
    thead.appendChild(headRow);
    table.appendChild(thead);

    const body = el(doc, "tbody");
    for (const route of entrance.platformRoutes) {
      const row = el(doc, "tr", `route-${route.status}`);
      const reachable = route.status === "reachable" && route.itinerary;
      const cells = [
        el(doc, "td", null, route.platform.name),
        el(doc, "td", reachable ? "route-status status-pass" : "route-status status-fail", reachable ? "Reachable" : "No path"),
        el(doc, "td", "num", reachable ? formatDuration(route.itinerary.durationSeconds) : "—"),
        el(doc, "td", "num", reachable ? `${MS_FORMAT.format(route.itinerary.distanceMeters)} m` : "—"),
        el(doc, "td", "num", reachable ? MS_FORMAT.format(route.itinerary.generalizedCost) : "—"),
        el(doc, "td", route.stepFreeItinerary ? "status-pass" : "status-fail", reachable ? route.stepFreeItinerary ? "Available" : "Unavailable" : "—"),
        el(doc, "td", null),
      ];
      if (reachable) {
        const details = el(doc, "details", "route-details");
        details.appendChild(
          el(
            doc,
            "summary",
            null,
            `${COUNT_FORMAT.format(route.itinerary.steps.length)} instructions`,
          ),
        );
        const steps = el(doc, "ol", "route-steps");
        for (const step of route.itinerary.steps) {
          const item = el(doc, "li", null);
          item.appendChild(el(doc, "span", "route-direction", formatDirection(step.relativeDirection)));
          item.appendChild(el(doc, "span", null, step.streetName));
          item.appendChild(
            el(doc, "span", "num route-step-distance", `${MS_FORMAT.format(step.distanceMeters)} m`),
          );
          steps.appendChild(item);
        }
        details.appendChild(steps);
        cells[6].appendChild(details);
      } else {
        cells[6].appendChild(el(doc, "span", "empty-note", "—"));
      }
      cells.forEach((cell, index) => {
        cell.setAttribute("data-label", labels[index]);
        row.appendChild(cell);
      });
      body.appendChild(row);
    }
    table.appendChild(body);
    const tableWrap = el(doc, "div", "table-wrap");
    tableWrap.appendChild(table);
    group.appendChild(tableWrap);
    root.appendChild(group);
  }

  return root;
}

/** @param {DocLike} doc @param {string} stationName */
export function renderStationLoading(doc, stationName) {
  const root = el(doc, "section", "panel station-detail");
  const back = el(doc, "a", "back-link", "All stations");
  back.setAttribute("href", "#stations");
  root.appendChild(back);
  root.appendChild(renderResetButton(doc));
  root.appendChild(el(doc, "h2", "panel-title", stationName));
  root.appendChild(
    el(
      doc,
      "p",
      "empty-note",
      "Building entrance-to-platform routes…",
    ),
  );
  return root;
}

/** @param {HTMLElement} root */
function initTabs(root) {
  const tabs = Array.from(
    root.querySelectorAll(/** @type {"button"} */ (".tab[role=tab]")),
  );
  const panels = Array.from(
    root.querySelectorAll(/** @type {"section"} */ (".tab-panel[role=tabpanel]")),
  );

  /** @param {number} index @param {boolean} focus */
  function selectTab(index, focus) {
    tabs.forEach((tab, tabIndex) => {
      const selected = tabIndex === index;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (panels[tabIndex]) panels[tabIndex].hidden = !selected;
    });
    if (focus) tabs[index]?.focus();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(index, false));
    tab.addEventListener("keydown", (event) => {
      const nextIndex =
        event.key === "ArrowRight"
          ? (index + 1) % tabs.length
          : event.key === "ArrowLeft"
            ? (index + tabs.length - 1) % tabs.length
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? tabs.length - 1
                : null;
      if (nextIndex == null) return;
      event.preventDefault();
      selectTab(nextIndex, true);
    });
  });
}

/**
 * @param {DocLike} doc
 * @param {PipelineSummary} summaryData
 * @param {string} fileName
 * @returns {NodeLike}
 */
export function renderSummaryPanel(doc, summaryData, fileName) {
  const root = el(doc, "section", "panel");

  const head = el(doc, "div", "panel-head");
  const title = el(doc, "h2", "panel-title", "Feed loaded");
  title.setAttribute("tabindex", "-1");
  head.appendChild(title);
  const meta = el(doc, "p", "panel-meta");
  meta.appendChild(el(doc, "span", "panel-file", fileName));
  meta.appendChild(el(doc, "span", "panel-meta-sep", "·"));
  meta.appendChild(renderBytes(doc, summaryData.archiveBytes));
  head.appendChild(meta);
  head.appendChild(renderResetButton(doc));
  root.appendChild(head);

  const grid = el(doc, "div", "panel-grid");

  const membersCol = el(doc, "section", "panel-col");
  membersCol.appendChild(el(doc, "h3", "panel-col-title", "Members"));
  const membersTable = el(doc, "table", "table members");
  const membersHead = el(doc, "tr");
  membersHead.appendChild(el(doc, "th", null, "File"));
  membersHead.appendChild(el(doc, "th", null, "Role"));
  membersHead.appendChild(el(doc, "th", "num", "Compressed"));
  membersHead.appendChild(el(doc, "th", "num", "Uncompressed"));
  const membersHeadWrap = el(doc, "thead");
  membersHeadWrap.appendChild(membersHead);
  membersTable.appendChild(membersHeadWrap);
  const membersBody = el(doc, "tbody");
  for (const member of summaryData.members) {
    const row = el(doc, "tr");
    row.appendChild(el(doc, "td", "cell-file", member.name));
    row.appendChild(el(doc, "td", null, member.role));
    const compressed = el(doc, "td", "num");
    compressed.appendChild(renderBytes(doc, member.compressedBytes));
    row.appendChild(compressed);
    const uncompressed = el(doc, "td", "num");
    uncompressed.appendChild(renderBytes(doc, member.uncompressedBytes));
    row.appendChild(uncompressed);
    membersBody.appendChild(row);
  }
  membersTable.appendChild(membersBody);
  const membersWrap = el(doc, "div", "table-wrap");
  membersWrap.appendChild(membersTable);
  membersCol.appendChild(membersWrap);
  grid.appendChild(membersCol);

  const numbersCol = el(doc, "section", "panel-col");

  const rowsBlock = el(doc, "section", "panel-block");
  rowsBlock.appendChild(el(doc, "h3", "panel-col-title", "Rows"));
  const rowsTable = el(doc, "table", "table");
  const rowsBody = el(doc, "tbody");
  rowsBody.appendChild(
    measureRow(
      doc,
      "stops",
      el(doc, "span", "num", COUNT_FORMAT.format(summaryData.rowCounts.stops)),
    ),
  );
  rowsBody.appendChild(
    measureRow(
      doc,
      "pathways",
      el(
        doc,
        "span",
        "num",
        COUNT_FORMAT.format(summaryData.rowCounts.pathways),
      ),
    ),
  );
  rowsBody.appendChild(
    measureRow(
      doc,
      "levels",
      el(doc, "span", "num", COUNT_FORMAT.format(summaryData.rowCounts.levels)),
    ),
  );
  rowsTable.appendChild(rowsBody);
  rowsBlock.appendChild(rowsTable);
  numbersCol.appendChild(rowsBlock);

  const bytesBlock = el(doc, "section", "panel-block");
  bytesBlock.appendChild(el(doc, "h3", "panel-col-title", "Bytes"));
  const bytesTable = el(doc, "table", "table");
  const bytesBody = el(doc, "tbody");
  bytesBody.appendChild(
    measureRow(doc, "Archive", renderBytes(doc, summaryData.archiveBytes)),
  );
  bytesBody.appendChild(
    measureRow(doc, "Sliced", renderBytes(doc, summaryData.bytes.sliced)),
  );
  bytesBody.appendChild(
    measureRow(
      doc,
      "Decompressed",
      renderBytes(doc, summaryData.bytes.decompressed),
    ),
  );
  bytesBody.appendChild(
    measureRow(
      doc,
      "Nested inflated",
      renderBytes(doc, summaryData.bytes.nestedInflated),
    ),
  );
  bytesTable.appendChild(bytesBody);
  bytesBlock.appendChild(bytesTable);
  numbersCol.appendChild(bytesBlock);

  const timingsBlock = el(doc, "section", "panel-block");
  timingsBlock.appendChild(el(doc, "h3", "panel-col-title", "Timings"));
  const timingsTable = el(doc, "table", "table");
  const timingsBody = el(doc, "tbody");
  for (const stage of STAGES) {
    timingsBody.appendChild(
      measureRow(
        doc,
        STAGE_LABELS[stage],
        renderMeasure(doc, summaryData.timings[stage], "ms"),
      ),
    );
  }
  timingsBody.appendChild(
    measureRow(
      doc,
      "Total",
      renderMeasure(doc, summaryData.timings.total, "ms"),
    ),
  );
  timingsTable.appendChild(timingsBody);
  timingsBlock.appendChild(timingsTable);
  numbersCol.appendChild(timingsBlock);

  grid.appendChild(numbersCol);

  const stationsBlock = el(doc, "section", "panel-block");
  stationsBlock.appendChild(
    el(doc, "h3", "panel-col-title", "Stations with pathways"),
  );
  const stationsWrap = el(doc, "div", "table-wrap");
  stationsWrap.appendChild(renderStations(doc, summaryData.stations));
  stationsBlock.appendChild(stationsWrap);
  const diagBlock = el(doc, "section", "panel-block panel-diag");
  diagBlock.appendChild(el(doc, "h3", "panel-col-title", "Diagnostics"));
  diagBlock.appendChild(
    renderDiagnosticOverview(doc, summaryData.diagnosticSummary),
  );

  root.appendChild(
    renderTabset(doc, [
      { id: "stations", label: "Stations", content: stationsBlock },
      { id: "diagnostics", label: "Diagnostics", content: diagBlock },
      { id: "stats", label: "Stats", content: grid },
    ]),
  );

  return root;
}

/** @param {HTMLElement} container */
function reset(container) {
  while (container.firstChild) container.removeChild(container.firstChild);
}

/** @param {Document} doc */
function initPage(doc) {
  const client = createPipelineClient(
    new URL("./worker.js", import.meta.url).href,
  );

  const stateRegion = /** @type {HTMLElement} */ (doc.getElementById("state"));
  const statusRegion = /** @type {HTMLElement} */ (
    doc.getElementById("status")
  );
  const panelRegion = /** @type {HTMLElement} */ (doc.getElementById("panel"));
  const picker = /** @type {HTMLElement} */ (doc.getElementById("picker"));
  const dropTarget = /** @type {HTMLElement} */ (
    doc.getElementById("drop-target")
  );
  const fileInput = /** @type {HTMLInputElement} */ (
    doc.getElementById("feed-file")
  );
  const chooseButton = /** @type {HTMLButtonElement} */ (
    doc.getElementById("choose-feed")
  );

  let generation = 0;
  let sessionId = /** @type {string | null} */ (null);
  let blocked = false;
  /** @type {PipelineSummary | null} */
  let loadedSummary = null;
  let loadedFileName = "";
  /** @type {Map<string, StationReport>} */
  const stationReports = new Map();
  let reportGeneration = 0;

  /** @param {string} message */
  function announce(message) {
    statusRegion.textContent = "";
    statusRegion.textContent = message;
  }

  /** @param {Node} node */
  function setState(node) {
    reset(stateRegion);
    stateRegion.appendChild(node);
  }

  function clearState() {
    reset(stateRegion);
  }

  /** @param {boolean} visible */
  function setPickerVisible(visible) {
    picker.hidden = !visible;
  }

  /** @param {NodeLike} panel */
  function setPanel(panel) {
    reset(panelRegion);
    panelRegion.appendChild(/** @type {any} */ (panel));
  }

  function disablePicker() {
    blocked = true;
    chooseButton.disabled = true;
    dropTarget.classList.add("is-disabled");
    dropTarget.setAttribute("aria-disabled", "true");
  }

  function enablePicker() {
    blocked = false;
    chooseButton.disabled = false;
    dropTarget.classList.remove("is-disabled");
    dropTarget.setAttribute("aria-disabled", "false");
  }

  /** @param {any} root */
  function focusHeading(root) {
    const heading = /** @type {HTMLElement | null} */ (
      root.querySelector(".panel-title, .problem-title")
    );
    if (heading) heading.focus();
  }

  function resetFeed() {
    const previous = sessionId;
    sessionId = null;
    loadedSummary = null;
    loadedFileName = "";
    stationReports.clear();
    reportGeneration += 1;
    if (previous) client.release(previous).catch(() => {});
    reset(panelRegion);
    setPickerVisible(true);
    if (window.location.hash) window.location.hash = "";
    announce("Feed reset. Choose a GTFS .zip.");
    dropTarget.focus();
  }

  /** @param {NodeLike} panel */
  function initPanelActions(panel) {
    const root = /** @type {HTMLElement} */ (/** @type {unknown} */ (panel));
    const resetButton = /** @type {HTMLButtonElement | null} */ (
      root.querySelector("#reset-feed")
    );
    if (resetButton) resetButton.addEventListener("click", resetFeed);
  }

  function stationIdFromHash() {
    const hash = window.location.hash.slice(1);
    if (!hash.startsWith("station=")) return null;
    try {
      return decodeURIComponent(hash.slice("station=".length));
    } catch {
      return null;
    }
  }

  function renderSummary() {
    if (!loadedSummary) return;
    const panel = renderSummaryPanel(doc, loadedSummary, loadedFileName);
    setPanel(panel);
    initTabs(/** @type {HTMLElement} */ (/** @type {unknown} */ (panel)));
    initPanelActions(panel);
    focusHeading(panel);
  }

  /** @param {string} stationId */
  function renderStation(stationId) {
    if (!loadedSummary || !sessionId) return;
    const station = loadedSummary.stations.find((item) => item.id === stationId);
    if (!station) {
      renderSummary();
      return;
    }

    const cached = stationReports.get(stationId);
    if (cached) {
      const panel = renderStationDetail(doc, cached);
      setPanel(panel);
      initPanelActions(panel);
      focusHeading(panel);
      return;
    }

    const token = ++reportGeneration;
    const loading = renderStationLoading(doc, station.name);
    setPanel(loading);
    initPanelActions(loading);
    focusHeading(loading);
    announce(`Building routes for ${station.name}.`);
    client
      .stationReport(sessionId, stationId)
      .then((report) => {
        if (token !== reportGeneration || stationIdFromHash() !== stationId) return;
        stationReports.set(stationId, report);
        const panel = renderStationDetail(doc, report);
        setPanel(panel);
        initPanelActions(panel);
        announce(`Showing entrance-to-platform routes for ${station.name}.`);
        focusHeading(panel);
      })
      .catch((/** @type {unknown} */ err) => {
        if (token !== reportGeneration || stationIdFromHash() !== stationId) return;
        const message = err instanceof Error ? err.message : String(err);
        const panel = renderStationLoading(doc, station.name);
        panel.appendChild(
          el(doc, "p", "problem-message", `Could not build routes: ${message}`),
        );
        setPanel(panel);
        initPanelActions(panel);
        announce(`Could not build routes for ${station.name}.`);
        focusHeading(panel);
      });
  }

  function renderLocation() {
    const stationId = stationIdFromHash();
    if (stationId) renderStation(stationId);
    else renderSummary();
  }

  /** @param {File} file */
  function startLoad(file) {
    if (blocked) return;
    const gen = ++generation;
    disablePicker();

    const root = el(doc, "div", "loading");
    const title = el(doc, "h2", "loading-title", `Loading ${file.name}`);
    const stepperHost = /** @type {any} */ (el(doc, "div", "stepper-host"));
    stepperHost.appendChild(renderStepper(doc, STAGES[0], null, null));
    const cancelButton = /** @type {any} */ (
      el(doc, "button", "btn btn-secondary", "Cancel load")
    );
    cancelButton.setAttribute("type", "button");
    cancelButton.addEventListener("click", () => {
      announce("Cancelling load.");
      cancelButton.setAttribute("disabled", "");
      client.cancel(sessionId ?? "").catch(() => {});
    });
    root.appendChild(title);
    root.appendChild(stepperHost);
    root.appendChild(cancelButton);
    setState(/** @type {any} */ (root));
    announce(`Loading ${file.name}.`);

    client
      .load(file, (stage, done, total) => {
        if (gen !== generation) return;
        reset(stepperHost);
        stepperHost.appendChild(
          renderStepper(doc, /** @type {PipelineStage} */ (stage), done, total),
        );
      })
      .then((summaryData) => {
        if (gen !== generation) return;
        enablePicker();
        const previous = sessionId;
        sessionId = summaryData.sessionId;
        if (previous) client.release(previous).catch(() => {});
        loadedSummary = summaryData;
        loadedFileName = file.name;
        stationReports.clear();
        reportGeneration += 1;
        clearState();
        setPickerVisible(false);
        if (window.location.hash !== "#stations") window.location.hash = "stations";
        else renderSummary();
        announce(`Loaded ${file.name}. Confirmation below.`);
      })
      .catch((/** @type {unknown} */ err) => {
        if (gen !== generation) return;
        /** @type {PipelineErrorPayload} */
        const payload =
          err && typeof err === "object" && "code" in err
            ? /** @type {PipelineErrorPayload} */ (err)
            : { code: "internal_error", message: String(err), detail: null };
        if (payload.code === "pipeline_cancelled") {
          enablePicker();
          clearState();
          announce("Load cancelled.");
          return;
        }
        enablePicker();
        const node = renderProblem(doc, payload);
        setState(/** @type {any} */ (node));
        announce(
          classifyOutcome(payload) === "partial"
            ? `No pathways in ${file.name}.`
            : `Load failed: ${payload.message}`,
        );
        focusHeading(node);
      });
  }

  function pickFile() {
    if (!blocked) fileInput.click();
  }

  chooseButton.addEventListener("click", (event) => {
    event.stopPropagation();
    pickFile();
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = "";
    if (file) startLoad(file);
  });

  dropTarget.addEventListener("click", (event) => {
    const target = /** @type {Element | null} */ (event.target);
    if (target && target.closest("button")) return;
    pickFile();
  });

  dropTarget.addEventListener("keydown", (event) => {
    const key = /** @type {KeyboardEvent} */ (event).key;
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      pickFile();
    }
  });

  for (const type of ["dragenter", "dragover"]) {
    dropTarget.addEventListener(type, (event) => {
      event.preventDefault();
      if (!blocked) dropTarget.classList.add("is-dragover");
    });
  }
  for (const type of ["dragleave", "dragend"]) {
    dropTarget.addEventListener(type, () => {
      dropTarget.classList.remove("is-dragover");
    });
  }
  dropTarget.addEventListener("drop", (event) => {
    event.preventDefault();
    dropTarget.classList.remove("is-dragover");
    const dragEvent = /** @type {DragEvent} */ (event);
    const file =
      dragEvent.dataTransfer &&
      dragEvent.dataTransfer.files &&
      dragEvent.dataTransfer.files[0];
    if (file) startLoad(file);
  });

  window.addEventListener("hashchange", renderLocation);

  client
    .capabilities()
    .then((caps) => {
      if (!caps.deflateRaw) {
        const node = renderUnsupported(doc, "deflate");
        setState(/** @type {any} */ (node));
        disablePicker();
        announce("This browser is not supported.");
      }
    })
    .catch(() => {
      const node = renderUnsupported(doc, "worker");
      setState(/** @type {any} */ (node));
      disablePicker();
      announce("This browser is not supported.");
    });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => initPage(document));
  } else {
    initPage(document);
  }
}
