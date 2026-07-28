import { unwrapGraph } from "../../src/graph.js";

export function projectGraph(graphHandle) {
  return unwrapGraph(graphHandle);
}

export function projectVertices(graphHandle) {
  const record = unwrapGraph(graphHandle);
  return record.vertices;
}

export function projectAdjacency(graphHandle) {
  const record = unwrapGraph(graphHandle);
  return record.adjacency;
}

export function projectEdges(graphHandle) {
  const record = unwrapGraph(graphHandle);
  const edges = [];
  for (const list of record.adjacency.values()) {
    for (const edge of list) {
      edges.push(edge);
    }
  }
  return edges;
}

export function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}
