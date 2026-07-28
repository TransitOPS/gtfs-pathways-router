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

/** Id of the paragraph explaining why the picker is unavailable. */
export const UNSUPPORTED_REASON_ID = "unsupported-reason";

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
  const table = el(doc, "table", "table stack-table diagnostics");
  const headRow = el(doc, "tr");
  for (const label of labels) {
    const header = el(doc, "th", null, label);
    header.setAttribute("scope", "col");
    headRow.appendChild(header);
  }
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
      el(
        doc,
        "p",
        "empty-note",
        "No pathway stations are available to summarize.",
      ),
    );
  } else {
    const labels = ["Station", "Errors", "Warnings", "Status"];
    const table = el(doc, "table", "table stack-table diagnostic-stations");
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
    group.appendChild(
      el(doc, "h4", "diagnostic-group-title", "Feed-level diagnostics"),
    );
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

  // Severity is spelled out as well as encoded in the rule color, so the two
  // states do not differ by color alone.
  root.appendChild(
    el(doc, "p", "problem-kicker", outcome === "partial" ? "Warning" : "Error"),
  );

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
  root.appendChild(el(doc, "p", "problem-kicker", "Unavailable"));
  const title = el(doc, "h2", "problem-title", "Browser not supported");
  title.setAttribute("tabindex", "-1");
  root.appendChild(title);
  const message = el(
    doc,
    "p",
    "problem-message",
    reason === "worker"
      ? "Web workers are unavailable in this browser, so the feed cannot be processed."
      : "This browser cannot decompress GTFS archives.",
  );
  // The picker is permanently unavailable in this state. The choose button
  // points here through aria-describedby so the reason is announced rather
  // than leaving a control that does nothing and never says why.
  message.setAttribute("id", UNSUPPORTED_REASON_ID);
  root.appendChild(message);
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
 * Cancelling used to clear the screen and say nothing, leaving no trace that
 * the action took effect.
 *
 * @param {DocLike} doc
 * @param {string} fileName
 * @returns {NodeLike}
 */
export function renderCancelled(doc, fileName) {
  const root = el(doc, "div", "problem state-cancelled");
  root.appendChild(el(doc, "p", "problem-kicker", "Cancelled"));
  const title = el(doc, "h2", "problem-title", "Load cancelled");
  title.setAttribute("tabindex", "-1");
  root.appendChild(title);
  root.appendChild(
    el(doc, "p", "problem-message", `${fileName} was not loaded.`),
  );
  root.appendChild(
    el(doc, "p", "problem-recovery", "Choose a feed to start again."),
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
  list.setAttribute("aria-label", "Pipeline stages");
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
      // A bare "2 of 6" beside a stage name reads as a row count. The progress
      // is over pipeline stages, so the unit is named.
      item.appendChild(
        el(
          doc,
          "span",
          "stepper-count num",
          `Step ${COUNT_FORMAT.format(done ?? 0)} of ${COUNT_FORMAT.format(total)}`,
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
 * @param {string} [className] modifier for the row
 * @returns {NodeLike}
 */
function measureRow(doc, label, value, className) {
  const row = el(doc, "tr", className);
  const head = el(doc, "th", "measure-label", label);
  head.setAttribute("scope", "row");
  row.appendChild(head);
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
  const table = el(doc, "table", "table stack-table stations");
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
  summary.appendChild(
    el(doc, "span", null, " entrance-to-platform routes reachable"),
  );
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
    const table = el(doc, "table", "table stack-table routes");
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
        el(
          doc,
          "td",
          reachable ? "route-status status-pass" : "route-status status-fail",
          reachable ? "Reachable" : "No path",
        ),
        el(
          doc,
          "td",
          "num",
          reachable ? formatDuration(route.itinerary.durationSeconds) : "—",
        ),
        el(
          doc,
          "td",
          "num",
          reachable
            ? `${MS_FORMAT.format(route.itinerary.distanceMeters)} m`
            : "—",
        ),
        el(
          doc,
          "td",
          "num",
          reachable ? MS_FORMAT.format(route.itinerary.generalizedCost) : "—",
        ),
        // Unreachable platforms have no step-free answer to give, so the em
        // dash stays unstyled rather than being painted as a failure.
        el(
          doc,
          "td",
          reachable
            ? route.stepFreeItinerary
              ? "status-pass"
              : "status-fail"
            : null,
          reachable
            ? route.stepFreeItinerary
              ? "Available"
              : "Unavailable"
            : "—",
        ),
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
          item.appendChild(
            el(
              doc,
              "span",
              "route-direction",
              formatDirection(step.relativeDirection),
            ),
          );
          item.appendChild(el(doc, "span", null, step.streetName));
          item.appendChild(
            el(
              doc,
              "span",
              "num route-step-distance",
              `${MS_FORMAT.format(step.distanceMeters)} m`,
            ),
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

/**
 * Shell shared by the station loading, error, and detail states: back link,
 * reset control, and the focusable station heading.
 *
 * @param {DocLike} doc
 * @param {string} stationName
 * @returns {NodeLike}
 */
function stationShell(doc, stationName) {
  const root = el(doc, "section", "panel station-detail");
  const back = el(doc, "a", "back-link", "All stations");
  back.setAttribute("href", "#stations");
  root.appendChild(back);
  const title = el(doc, "h2", "panel-title", stationName);
  // focusHeading() targets .panel-title; without this the call silently does
  // nothing and focus falls to the body on every station navigation.
  title.setAttribute("tabindex", "-1");
  root.appendChild(title);
  return root;
}

/** @param {DocLike} doc @param {string} stationName */
export function renderStationLoading(doc, stationName) {
  const root = stationShell(doc, stationName);
  root.appendChild(
    el(doc, "p", "empty-note", "Building entrance-to-platform routes…"),
  );
  return root;
}

/**
 * The failed report used to re-render the loading shell and append the error
 * beneath it, leaving "Building…" and "Could not build" on screen together.
 *
 * @param {DocLike} doc
 * @param {string} stationName
 * @param {string} message
 * @returns {NodeLike}
 */
export function renderStationProblem(doc, stationName, message) {
  const root = stationShell(doc, stationName);
  const problem = el(doc, "div", "problem state-error");
  problem.appendChild(el(doc, "p", "problem-kicker", "Error"));
  problem.appendChild(
    el(doc, "p", "problem-message", `Could not build routes: ${message}`),
  );
  problem.appendChild(
    el(
      doc,
      "p",
      "problem-recovery",
      "Return to all stations, or reset the feed and load it again.",
    ),
  );
  root.appendChild(problem);
  return root;
}

/** @param {HTMLElement} root */
function initTabs(root) {
  const tabs = Array.from(
    root.querySelectorAll(/** @type {"button"} */ (".tab[role=tab]")),
  );
  const panels = Array.from(
    root.querySelectorAll(
      /** @type {"section"} */ (".tab-panel[role=tabpanel]"),
    ),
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
 * @returns {NodeLike}
 */
export function renderSummaryPanel(doc, summaryData) {
  const root = el(doc, "section", "panel");

  // No panel head: the feed's name, size, and reset control are in the
  // masthead, where they stay put when a station replaces this panel.

  // Members is a real table; Rows/Bytes/Timings are three lists of the same
  // shape. Splitting them 7fr/5fr gave the shortest block the widest column
  // and left a column of dead space beside a run of stacked measures. The
  // table gets its own row, and the three measure lists become small
  // multiples in one uniform grid.
  const grid = el(doc, "div", "stats");

  const membersCol = el(doc, "section", "panel-block stats-members");
  membersCol.appendChild(el(doc, "h3", "panel-col-title", "Members"));
  const memberLabels = ["File", "Role", "Compressed", "Uncompressed"];
  const membersTable = el(doc, "table", "table stack-table members");
  const membersHead = el(doc, "tr");
  memberLabels.forEach((label, index) => {
    const header = el(doc, "th", index >= 2 ? "num" : null, label);
    header.setAttribute("scope", "col");
    membersHead.appendChild(header);
  });
  const membersHeadWrap = el(doc, "thead");
  membersHeadWrap.appendChild(membersHead);
  membersTable.appendChild(membersHeadWrap);
  const membersBody = el(doc, "tbody");
  for (const member of summaryData.members) {
    const row = el(doc, "tr");
    const compressed = el(doc, "td", "num");
    compressed.appendChild(renderBytes(doc, member.compressedBytes));
    const uncompressed = el(doc, "td", "num");
    uncompressed.appendChild(renderBytes(doc, member.uncompressedBytes));
    const cells = [
      el(doc, "td", "cell-file", member.name),
      el(doc, "td", null, member.role),
      compressed,
      uncompressed,
    ];
    cells.forEach((cell, index) => {
      cell.setAttribute("data-label", memberLabels[index]);
      row.appendChild(cell);
    });
    membersBody.appendChild(row);
  }
  membersTable.appendChild(membersBody);
  const membersWrap = el(doc, "div", "table-wrap");
  membersWrap.appendChild(membersTable);
  membersCol.appendChild(membersWrap);
  grid.appendChild(membersCol);

  const numbersCol = el(doc, "div", "stats-measures");

  const rowsBlock = el(doc, "section", "panel-block");
  rowsBlock.appendChild(el(doc, "h3", "panel-col-title", "Rows"));
  const rowsTable = el(doc, "table", "table");
  const rowsBody = el(doc, "tbody");
  rowsBody.appendChild(
    measureRow(
      doc,
      "Stops",
      el(doc, "span", "num", COUNT_FORMAT.format(summaryData.rowCounts.stops)),
    ),
  );
  rowsBody.appendChild(
    measureRow(
      doc,
      "Pathways",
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
      "Levels",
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
    // The sum of the six stages above, not a seventh stage.
    measureRow(
      doc,
      "Total",
      renderMeasure(doc, summaryData.timings.total, "ms"),
      "is-total",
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
  const feedContext = /** @type {HTMLElement} */ (
    doc.getElementById("feed-context")
  );
  const feedContextName = /** @type {HTMLElement} */ (
    doc.getElementById("feed-context-name")
  );
  const feedContextSize = /** @type {HTMLElement} */ (
    doc.getElementById("feed-context-size")
  );
  const resetButton = /** @type {HTMLButtonElement} */ (
    doc.getElementById("reset-feed")
  );

  let generation = 0;
  let sessionId = /** @type {string | null} */ (null);
  let blocked = false;
  /** @type {PipelineSummary | null} */
  let loadedSummary = null;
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

  /**
   * @param {string} [reasonId] id of the element saying why the picker is
   *   unavailable. When given the button keeps its place in the tab order and
   *   carries aria-disabled, so the reason is announced instead of the control
   *   dropping out of the accessibility tree. A load in flight passes nothing
   *   and uses the real `disabled` property: that block is transient and the
   *   cancel control beside it explains itself.
   */
  function disablePicker(reasonId) {
    blocked = true;
    if (reasonId) {
      chooseButton.setAttribute("aria-disabled", "true");
      chooseButton.setAttribute("aria-describedby", `drop-spec ${reasonId}`);
    } else {
      chooseButton.disabled = true;
    }
    dropTarget.classList.add("is-disabled");
    dropTarget.setAttribute("aria-disabled", "true");
  }

  function enablePicker() {
    blocked = false;
    chooseButton.disabled = false;
    chooseButton.removeAttribute("aria-disabled");
    chooseButton.setAttribute("aria-describedby", "drop-spec");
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
    stationReports.clear();
    reportGeneration += 1;
    if (previous) client.release(previous).catch(() => {});
    reset(panelRegion);
    clearState();
    setFeedContext(null);
    setPickerVisible(true);
    if (window.location.hash) window.location.hash = "";
    announce("Feed reset. Choose a GTFS .zip.");
    // The drop zone is no longer a focusable widget — the choose button is the
    // picker's keyboard entry point.
    chooseButton.focus();
  }

  /**
   * @param {string | null} fileName
   * @param {number} [archiveBytes]
   */
  function setFeedContext(fileName, archiveBytes) {
    if (fileName == null) {
      feedContext.hidden = true;
      feedContextName.textContent = "";
      feedContextSize.textContent = "";
      return;
    }
    // textContent, never markup: the name comes from a user-chosen file.
    feedContextName.textContent = fileName;
    reset(feedContextSize);
    feedContextSize.appendChild(
      /** @type {any} */ (renderBytes(doc, archiveBytes ?? 0)),
    );
    feedContext.hidden = false;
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
    const panel = renderSummaryPanel(doc, loadedSummary);
    setPanel(panel);
    const root = /** @type {HTMLElement} */ (/** @type {unknown} */ (panel));
    initTabs(root);
    // The panel no longer opens with a heading, so focus lands on the selected
    // tab — the control for the content that just arrived. The feed's name is
    // carried by the live-region announcement and by the masthead.
    const selected = /** @type {HTMLElement | null} */ (
      root.querySelector('.tab[aria-selected="true"]')
    );
    if (selected) selected.focus();
  }

  /** @param {string} stationId */
  function renderStation(stationId) {
    if (!loadedSummary || !sessionId) return;
    const station = loadedSummary.stations.find(
      (item) => item.id === stationId,
    );
    if (!station) {
      renderSummary();
      return;
    }

    const cached = stationReports.get(stationId);
    if (cached) {
      const panel = renderStationDetail(doc, cached);
      setPanel(panel);
      focusHeading(panel);
      return;
    }

    const token = ++reportGeneration;
    const loading = renderStationLoading(doc, station.name);
    setPanel(loading);
    focusHeading(loading);
    announce(`Building routes for ${station.name}.`);
    client
      .stationReport(sessionId, stationId)
      .then((report) => {
        if (token !== reportGeneration || stationIdFromHash() !== stationId)
          return;
        stationReports.set(stationId, report);
        const panel = renderStationDetail(doc, report);
        setPanel(panel);
        announce(`Showing entrance-to-platform routes for ${station.name}.`);
        focusHeading(panel);
      })
      .catch((/** @type {unknown} */ err) => {
        if (token !== reportGeneration || stationIdFromHash() !== stationId)
          return;
        const message = err instanceof Error ? err.message : String(err);
        const panel = renderStationProblem(doc, station.name, message);
        setPanel(panel);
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
      // Acknowledge the click in the label, not only by going inert, so the
      // press does not read as having been ignored.
      cancelButton.textContent = "Cancelling…";
      cancelButton.setAttribute("disabled", "");
      client.cancel(sessionId ?? "").catch(() => {});
    });
    root.appendChild(title);
    root.appendChild(stepperHost);
    root.appendChild(cancelButton);
    setState(/** @type {any} */ (root));
    stateRegion.setAttribute("aria-busy", "true");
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
        stateRegion.setAttribute("aria-busy", "false");
        enablePicker();
        const previous = sessionId;
        sessionId = summaryData.sessionId;
        if (previous) client.release(previous).catch(() => {});
        loadedSummary = summaryData;
        setFeedContext(file.name, summaryData.archiveBytes);
        stationReports.clear();
        reportGeneration += 1;
        clearState();
        setPickerVisible(false);
        if (window.location.hash !== "#stations")
          window.location.hash = "stations";
        else renderSummary();
        announce(`Loaded ${file.name}. Confirmation below.`);
      })
      .catch((/** @type {unknown} */ err) => {
        if (gen !== generation) return;
        stateRegion.setAttribute("aria-busy", "false");
        /** @type {PipelineErrorPayload} */
        const payload =
          err && typeof err === "object" && "code" in err
            ? /** @type {PipelineErrorPayload} */ (err)
            : { code: "internal_error", message: String(err), detail: null };
        if (payload.code === "pipeline_cancelled") {
          enablePicker();
          // Cancelling used to blank the region and move focus nowhere, so the
          // only evidence the button worked was the stepper disappearing.
          const cancelled = renderCancelled(doc, file.name);
          setState(/** @type {any} */ (cancelled));
          announce("Load cancelled.");
          focusHeading(cancelled);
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

  // Click-anywhere is a pointer convenience only. The zone is no longer
  // role="button" with a tabindex: that nested a real <button> inside a
  // widget, which is invalid, produced two tab stops for one action, and made
  // the zone announce itself as "Drop a GTFS .zip here or". Keyboard users
  // reach the picker through #choose-feed.
  dropTarget.addEventListener("click", (event) => {
    const target = /** @type {Element | null} */ (event.target);
    if (target && target.closest("button")) return;
    pickFile();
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

  resetButton.addEventListener("click", resetFeed);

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
      disablePicker(UNSUPPORTED_REASON_ID);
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
