import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { route } from "../../src/api.js";
import { createPreferences, DEFAULT_PREFERENCES } from "../../src/preferences.js";
import { stopRow, pathwayRow } from "../helpers/feed-builder.js";

/** @param {import("../../src/preferences.js").Preferences} prefs */
function routeWithPrefs(prefs) {
  return route({
    stops: [
      stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
      stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
    ],
    pathways: [
      pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1", traversal_time: "60" }),
    ],
    levels: [],
    from: "A",
    to: "B",
    preferences: prefs,
  });
}

describe("preferences integration", () => {
  it("default preferences produce a valid itinerary", () => {
    const result = routeWithPrefs(DEFAULT_PREFERENCES);
    assert.ok(result.itinerary.durationSeconds > 0);
    assert.ok(result.itinerary.generalizedCost > 0);
  });

  it("higher walk reluctance increases generalized cost", () => {
    const low = routeWithPrefs(createPreferences({ walk: { reluctance: 2.0 } }));
    const high = routeWithPrefs(createPreferences({ walk: { reluctance: 10.0 } }));
    assert.ok(high.itinerary.generalizedCost > low.itinerary.generalizedCost);
  });

  it("custom preferences are accepted", () => {
    const prefs = createPreferences({ walk: { speed: 2.0 } });
    const result = routeWithPrefs(prefs);
    assert.ok(result.itinerary.durationSeconds > 0);
  });

  it("wheelchair flag is passed through", () => {
    const result = route({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1", traversal_time: "60" }),
      ],
      levels: [],
      from: "A",
      to: "B",
      wheelchair: true,
    });
    assert.ok(result.itinerary.durationSeconds > 0);
  });
});
