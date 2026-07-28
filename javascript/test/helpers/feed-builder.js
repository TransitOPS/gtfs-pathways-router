/** @param {Record<string, any>} [overrides] */
export function stopRow(overrides = {}) {
  return {
    stop_id: "S1",
    stop_name: "Stop One",
    stop_lat: "40.0",
    stop_lon: "-75.0",
    ...overrides,
  };
}

/** @param {Record<string, any>} [overrides] */
export function pathwayRow(overrides = {}) {
  return {
    pathway_id: "P1",
    from_stop_id: "S1",
    to_stop_id: "S2",
    pathway_mode: "1",
    is_bidirectional: "1",
    ...overrides,
  };
}

/** @param {Record<string, any>} [overrides] */
export function levelRow(overrides = {}) {
  return {
    level_id: "L1",
    level_index: "0.0",
    ...overrides,
  };
}

export function minimalFeed() {
  return {
    stops: [
      stopRow({ stop_id: "S1" }),
      stopRow({ stop_id: "S2", stop_name: "Stop Two" }),
    ],
    pathways: [pathwayRow()],
    levels: [],
  };
}

/** @param {Record<string, any>} fields */
export function nullProtoRow(fields) {
  /** @type {Record<string, any>} */
  const row = Object.create(null);
  for (const [k, v] of Object.entries(fields)) {
    row[k] = v;
  }
  return row;
}
