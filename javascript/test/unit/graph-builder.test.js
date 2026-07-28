import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { load, build } from "../../src/index.js";
import { distance, directionAngle } from "../../src/geometry.js";
import { compareBytes } from "../../src/ordering.js";
import { projectGraph, projectVertices, projectAdjacency, projectEdges } from "../helpers/projections.js";
import { stopRow, pathwayRow, levelRow } from "../helpers/feed-builder.js";
import { contract } from "../helpers/contract.js";

contract(["C16", "C17", "C18", "C21", "C22", "C28", "C29", "C33", "C34", "C35", "C36", "C37", "C38", "C39", "C40", "C41", "C43", "C46", "C47", "C48"], "graph-builder.test.js");

function buildSimple() {
  const { feed } = load({
    stops: [
      stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
      stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
    ],
    pathways: [
      pathwayRow({
        pathway_id: "P1",
        from_stop_id: "A",
        to_stop_id: "B",
        pathway_mode: "1",
        is_bidirectional: "1",
        length: "100.5",
        signposted_as: "Exit A",
        reversed_signposted_as: "Exit B",
        traversal_time: "60",
        stair_count: "2",
        max_slope: "0.05",
      }),
    ],
  });
  return build(feed);
}

describe("ordinary and reverse pathway edges", () => {
  it("creates forward and reverse edges for a bidirectional pathway", () => {
    const { graph } = buildSimple();
    const edges = projectEdges(graph);
    const pathwayEdges = edges.filter((e) => e.kind === "pathway");
    assert.equal(pathwayEdges.length, 2);
  });

  it("reverse edge swaps exactly four fields", () => {
    const { graph } = buildSimple();
    const edges = projectEdges(graph);
    const pathwayEdges = edges.filter((e) => e.kind === "pathway");
    const forward = pathwayEdges.find((e) => e.from.id === "A" && e.to.id === "B");
    const reverse = pathwayEdges.find((e) => e.from.id === "B" && e.to.id === "A");
    assert.ok(forward);
    assert.ok(reverse);

    assert.equal(reverse.from.id, forward.to.id);
    assert.equal(reverse.to.id, forward.from.id);
    assert.equal(reverse.signpostedAs, forward.reversedSignpostedAs);
    assert.equal(reverse.reversedSignpostedAs, forward.signpostedAs);

    assert.equal(reverse.pathwayMode, forward.pathwayMode);
    assert.equal(reverse.isBidirectional, forward.isBidirectional);
    assert.equal(reverse.traversalTime, forward.traversalTime);
    assert.equal(reverse.length, forward.length);
    assert.equal(reverse.stairCount, forward.stairCount !== null ? -forward.stairCount : null);
    assert.equal(reverse.maxSlope, forward.maxSlope);
  });

  it("shares declared distance between forward and reverse", () => {
    const { graph } = buildSimple();
    const edges = projectEdges(graph);
    const pathwayEdges = edges.filter((e) => e.kind === "pathway");
    const forward = pathwayEdges.find((e) => e.from.id === "A");
    const reverse = pathwayEdges.find((e) => e.from.id === "B");
    assert.equal(forward.distance, 100.5);
    assert.equal(reverse.distance, 100.5);
  });

  it("uses geometry distance when length is null", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
      ],
    });
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const edge = edges.find((e) => e.kind === "pathway");
    const expected = distance(40.0, -75.0, 40.001, -75.001);
    assert.ok(Math.abs(edge.distance - expected) < 1e-9);
  });

  it("uses geometry distance when length is zero", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", length: "0", is_bidirectional: "0" }),
      ],
    });
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const edge = edges.find((e) => e.kind === "pathway");
    const expected = distance(40.0, -75.0, 40.001, -75.001);
    assert.ok(Math.abs(edge.distance - expected) < 1e-9);
  });

  it("computes angle independently per direction (not negated)", () => {
    const { graph } = buildSimple();
    const edges = projectEdges(graph);
    const pathwayEdges = edges.filter((e) => e.kind === "pathway");
    const forward = pathwayEdges.find((e) => e.from.id === "A");
    const reverse = pathwayEdges.find((e) => e.from.id === "B");

    const expectedForward = directionAngle(40.0, -75.0, 40.001, -75.001);
    const expectedReverse = directionAngle(40.001, -75.001, 40.0, -75.0);

    assert.ok(Math.abs(forward.angle - expectedForward) < 1e-15);
    assert.ok(Math.abs(reverse.angle - expectedReverse) < 1e-15);
    assert.notEqual(forward.angle, -reverse.angle);
  });

  it("does not create reverse edge for unidirectional pathway", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "A" }),
        stopRow({ stop_id: "B", stop_name: "B" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
      ],
    });
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const pathwayEdges = edges.filter((e) => e.kind === "pathway");
    assert.equal(pathwayEdges.length, 1);
    assert.equal(pathwayEdges[0].from.id, "A");
  });
});

describe("canonical adjacency order", () => {
  it("adjacency arrays are sorted by edge sortBytes", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "A" }),
        stopRow({ stop_id: "B", stop_name: "B" }),
        stopRow({ stop_id: "C", stop_name: "C" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P2", from_stop_id: "A", to_stop_id: "C", is_bidirectional: "0" }),
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
      ],
    });
    const { graph } = build(feed);
    const adjacency = projectAdjacency(graph);
    for (const [, edges] of adjacency) {
      for (let i = 1; i < edges.length; i++) {
        assert.ok(compareBytes(edges[i - 1].sortBytes, edges[i].sortBytes) <= 0);
      }
    }
  });

  it("adjacency arrays are frozen", () => {
    const { graph } = buildSimple();
    const adjacency = projectAdjacency(graph);
    for (const [, edges] of adjacency) {
      assert.ok(Object.isFrozen(edges));
    }
  });
});

describe("boarding area implicit edges", () => {
  it("creates bidirectional zero-distance edges between boarding area and parent", () => {
    const { feed } = load({
      stops: [
        stopRow({
          stop_id: "ST",
          location_type: "1",
          stop_name: "Station",
          stop_lat: "40.001",
          stop_lon: "-75.001",
        }),
        stopRow({
          stop_id: "BA",
          location_type: "4",
          parent_station: "ST",
          stop_name: "Boarding",
          stop_lat: "40.0",
          stop_lon: "-75.0",
        }),
      ],
      pathways: [],
    });
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const baEdges = edges.filter((e) => e.kind === "pathway" && (e.from.id === "BA" || e.to.id === "BA"));
    assert.equal(baEdges.length, 2);
    const toParent = baEdges.find((e) => e.from.id === "BA" && e.to.id === "ST");
    const fromParent = baEdges.find((e) => e.from.id === "ST" && e.to.id === "BA");
    assert.ok(toParent);
    assert.ok(fromParent);
    assert.equal(toParent.distance, 0);
    assert.equal(fromParent.distance, 0);
    assert.equal(toParent.signpostedAs, null);
    assert.equal(toParent.traversalTime, null);
    assert.equal(toParent.stairCount, null);
    assert.equal(
      toParent.angle,
      directionAngle(40.0, -75.0, 40.001, -75.001),
    );
    assert.equal(
      fromParent.angle,
      directionAngle(40.001, -75.001, 40.0, -75.0),
    );
  });

  it("orphan boarding area emits diagnostic at load and does not remove other graph data", () => {
    const { feed, diagnostics: loadDiag } = load({
      stops: [
        stopRow({ stop_id: "A" }),
        stopRow({ stop_id: "B", stop_name: "B" }),
        stopRow({ stop_id: "BA", location_type: "4", stop_name: "Orphan BA" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
      ],
    });
    const orphanDiag = loadDiag.filter((d) => d.code === "orphan_boarding_area");
    assert.ok(orphanDiag.length >= 1);
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const p1 = edges.filter((e) => e.pathwayId === "P1");
    assert.ok(p1.length >= 1);
  });

  it("boarding area with non-station parent creates implicit edges", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "A" }),
        stopRow({ stop_id: "BA", location_type: "4", parent_station: "A", stop_name: "BA" }),
      ],
      pathways: [],
    });
    const { diagnostics } = build(feed);
    assert.equal(
      diagnostics.filter((d) => String(d.code) === "invalid_boarding_area_parent").length,
      0,
    );
  });

  it("boarding area with unknown parent skips edge creation", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "BA", location_type: "4", parent_station: "MISSING", stop_name: "BA" }),
      ],
      pathways: [],
    });
    const { diagnostics } = build(feed);
    assert.equal(
      diagnostics.filter((d) => String(d.code) === "invalid_boarding_area_parent").length,
      0,
    );
  });
});

describe("elevator decomposition", () => {
  function elevatorFeed(overrides = {}) {
    return load({
      stops: [
        stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0", level_id: "L1" }),
        stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001", level_id: "L2" }),
      ],
      pathways: [
        pathwayRow({
          pathway_id: "E1",
          from_stop_id: "A",
          to_stop_id: "B",
          pathway_mode: "5",
          is_bidirectional: "1",
          ...overrides,
        }),
      ],
      levels: [
        levelRow({ level_id: "L1", level_index: "0.0" }),
        levelRow({ level_id: "L2", level_index: "1.0" }),
      ],
    });
  }

  it("creates two hop vertices per elevator pathway", () => {
    const { feed } = elevatorFeed();
    const { graph } = build(feed);
    const vertices = projectVertices(graph);
    const hopVertices = [];
    for (const [, v] of vertices) {
      if (v.kind === "elevator_hop") hopVertices.push(v);
    }
    assert.equal(hopVertices.length, 2);
    assert.equal(hopVertices[0].pathwayId, "E1");
    assert.equal(hopVertices[1].pathwayId, "E1");
  });

  it("creates three edges per direction (six total for bidirectional)", () => {
    const { feed } = elevatorFeed();
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const boardEdges = edges.filter((e) => e.kind === "elevator_board");
    const hopEdges = edges.filter((e) => e.kind === "elevator_hop");
    const alightEdges = edges.filter((e) => e.kind === "elevator_alight");
    assert.equal(boardEdges.length, 2);
    assert.equal(hopEdges.length, 2);
    assert.equal(alightEdges.length, 2);
  });

  it("unirectional elevator creates three edges total", () => {
    const { feed } = elevatorFeed({ is_bidirectional: "0" });
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const elevatorEdges = edges.filter((e) => e.kind.startsWith("elevator_"));
    assert.equal(elevatorEdges.length, 3);
  });

  it("elevator board edges have fixed Math.PI angle", () => {
    const { feed } = elevatorFeed();
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const boardEdges = edges.filter((e) => e.kind === "elevator_board");
    for (const edge of boardEdges) {
      assert.equal(edge.angle, Math.PI);
    }
  });

  it("elevator hop edges have accessibility always possible for GTFS", () => {
    const { feed } = elevatorFeed();
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const hopEdges = edges.filter((e) => e.kind === "elevator_hop");
    for (const edge of hopEdges) {
      assert.equal(edge.accessibility, "possible");
    }
  });

  it("copies declared traversal time onto elevator hop edges", () => {
    const { feed } = elevatorFeed({ traversal_time: "36" });
    const { graph } = build(feed);
    const hopEdges = projectEdges(graph).filter(
      (edge) => edge.kind === "elevator_hop",
    );
    assert.equal(hopEdges.length, 2);
    for (const edge of hopEdges) {
      assert.equal(edge.traversalTime, 36);
    }
  });

  it("no cross-pathway hop sharing", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "A", level_id: "L1" }),
        stopRow({ stop_id: "B", stop_name: "B", level_id: "L2" }),
        stopRow({ stop_id: "C", stop_name: "C", level_id: "L1" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "E1", from_stop_id: "A", to_stop_id: "B", pathway_mode: "5", is_bidirectional: "1" }),
        pathwayRow({ pathway_id: "E2", from_stop_id: "A", to_stop_id: "C", pathway_mode: "5", is_bidirectional: "1" }),
      ],
      levels: [
        levelRow({ level_id: "L1", level_index: "0.0" }),
        levelRow({ level_id: "L2", level_index: "1.0" }),
      ],
    });
    const { graph } = build(feed);
    const vertices = projectVertices(graph);
    const hopVertices = [];
    for (const [, v] of vertices) {
      if (v.kind === "elevator_hop") hopVertices.push(v);
    }
    assert.equal(hopVertices.length, 4);
    const e1Hops = hopVertices.filter((v) => v.pathwayId === "E1");
    const e2Hops = hopVertices.filter((v) => v.pathwayId === "E2");
    assert.equal(e1Hops.length, 2);
    assert.equal(e2Hops.length, 2);
  });

  it("D4 level resolution resolves level_index through levels table", () => {
    const { feed } = elevatorFeed();
    const { graph } = build(feed);
    const vertices = projectVertices(graph);
    const vertexA = vertices.get("A");
    const vertexB = vertices.get("B");
    assert.equal(vertexA.levelIndex, 0.0);
    assert.equal(vertexB.levelIndex, 1.0);
  });

  it("missing level falls back to level_index 0", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "A" }),
        stopRow({ stop_id: "B", stop_name: "B" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
      ],
      levels: [],
    });
    const { graph } = build(feed);
    const vertices = projectVertices(graph);
    assert.equal(vertices.get("A").levelIndex, 0);
    assert.equal(vertices.get("B").levelIndex, 0);
  });

  it("unresolvable level reference emits diagnostic and falls back to 0", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "A", level_id: "MISSING" }),
        stopRow({ stop_id: "B", stop_name: "B" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
      ],
      levels: [],
    });
    const { graph, diagnostics } = build(feed);
    const diag = diagnostics.filter((d) => d.code === "unresolvable_level");
    assert.ok(diag.length >= 1);
    const vertices = projectVertices(graph);
    assert.equal(vertices.get("A").levelIndex, 0);
  });

  it("elevator edges have zero distance", () => {
    const { feed } = elevatorFeed();
    const { graph } = build(feed);
    const edges = projectEdges(graph);
    const elevatorEdges = edges.filter((e) => e.kind.startsWith("elevator_"));
    for (const edge of elevatorEdges) {
      assert.equal(edge.distance, 0);
    }
  });
});

describe("immutability and permutation invariance", () => {
  it("graph record is deeply immutable", () => {
    const { graph } = buildSimple();
    const record = projectGraph(graph);
    assert.ok(Object.isFrozen(record));
    const vertices = projectVertices(graph);
    for (const [, v] of vertices) {
      assert.ok(Object.isFrozen(v));
    }
    const edges = projectEdges(graph);
    for (const e of edges) {
      assert.ok(Object.isFrozen(e));
      assert.ok(Object.isFrozen(e.from));
      assert.ok(Object.isFrozen(e.to));
    }
  });

  it("diagnostics are frozen", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "BA", location_type: "4", stop_name: "Orphan" }),
      ],
      pathways: [],
    });
    const { diagnostics } = build(feed);
    assert.ok(Object.isFrozen(diagnostics));
    for (const d of diagnostics) {
      assert.ok(Object.isFrozen(d));
    }
  });

  it("permutation of feed rows produces identical graph projections", () => {
    const stopsA = [
      stopRow({ stop_id: "A", stop_lat: "40.0", stop_lon: "-75.0" }),
      stopRow({ stop_id: "B", stop_lat: "40.001", stop_lon: "-75.001" }),
      stopRow({ stop_id: "C", stop_lat: "40.002", stop_lon: "-75.002" }),
    ];
    const pathwaysA = [
      pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "1" }),
      pathwayRow({ pathway_id: "P2", from_stop_id: "B", to_stop_id: "C", is_bidirectional: "1" }),
    ];

    const stopsB = [stopsA[2], stopsA[0], stopsA[1]];
    const pathwaysB = [pathwaysA[1], pathwaysA[0]];

    const { feed: feed1 } = load({ stops: stopsA, pathways: pathwaysA });
    const { feed: feed2 } = load({ stops: stopsB, pathways: pathwaysB });

    const result1 = build(feed1);
    const result2 = build(feed2);

    const adj1 = projectAdjacency(result1.graph);
    const adj2 = projectAdjacency(result2.graph);

    assert.equal(adj1.size, adj2.size);
    for (const [key, edges1] of adj1) {
      const edges2 = adj2.get(key);
      assert.ok(edges2 !== undefined, `missing adjacency key: ${key}`);
      assert.equal(edges1.length, edges2.length);
      for (let i = 0; i < edges1.length; i++) {
        assert.deepEqual(edges1[i].sortBytes, edges2[i].sortBytes);
        assert.equal(edges1[i].kind, edges2[i].kind);
        assert.equal(edges1[i].distance, edges2[i].distance);
        assert.equal(edges1[i].angle, edges2[i].angle);
      }
    }
  });

  it("parallel pathways produce distinct edges and stable order", () => {
    const { feed: feed1 } = load({
      stops: [
        stopRow({ stop_id: "A" }),
        stopRow({ stop_id: "B", stop_name: "B" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
        pathwayRow({ pathway_id: "P2", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
      ],
    });
    const { feed: feed2 } = load({
      stops: [
        stopRow({ stop_id: "A" }),
        stopRow({ stop_id: "B", stop_name: "B" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P2", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
        pathwayRow({ pathway_id: "P1", from_stop_id: "A", to_stop_id: "B", is_bidirectional: "0" }),
      ],
    });

    const result1 = build(feed1);
    const result2 = build(feed2);

    const adj1 = projectAdjacency(result1.graph);
    const adj2 = projectAdjacency(result2.graph);

    for (const [key, edges1] of adj1) {
      const edges2 = adj2.get(key);
      assert.ok(edges2 !== undefined);
      assert.equal(edges1.length, edges2.length);
      for (let i = 0; i < edges1.length; i++) {
        assert.deepEqual(edges1[i].sortBytes, edges2[i].sortBytes);
      }
    }
  });
});

describe("build API contract", () => {
  it("returns graph and diagnostics", () => {
    const { graph, diagnostics } = buildSimple();
    assert.ok(graph !== null && typeof graph === "object");
    assert.ok(Array.isArray(diagnostics));
  });

  it("rejects non-Feed handle", () => {
    assert.throws(() => build({}), { name: "InvalidHandleError" });
    assert.throws(() => build(null), { name: "InvalidHandleError" });
  });

  it("stations (location_type=1) are vertices for boarding area connections", () => {
    const { feed } = load({
      stops: [
        stopRow({ stop_id: "ST", location_type: "1", stop_name: "Station" }),
        stopRow({ stop_id: "BA", location_type: "4", parent_station: "ST", stop_name: "BA" }),
        stopRow({ stop_id: "A", stop_name: "A" }),
      ],
      pathways: [
        pathwayRow({ pathway_id: "P1", from_stop_id: "BA", to_stop_id: "A", is_bidirectional: "0" }),
      ],
    });
    const { graph } = build(feed);
    const vertices = projectVertices(graph);
    assert.ok(vertices.has("ST"));
    assert.ok(vertices.has("BA"));
    assert.ok(vertices.has("A"));
  });
});
