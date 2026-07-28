// @ts-check

const encoder = new TextEncoder();

const VERTEX_KINDS = new Set(["stop", "entrance", "pathway_node", "boarding_area", "elevator_hop"]);
const EDGE_KINDS = new Set(["pathway", "elevator_board", "elevator_hop", "elevator_alight"]);
const ELEMENT_KINDS = new Set(["stop", "entrance", "pathway_node", "boarding_area"]);

export class OrderingError extends Error {
  /** @type {string} */
  code;

  /**
   * @param {string} message
   * @param {string} code
   */
  constructor(message, code) {
    super(message);
    this.name = "OrderingError";
    this.code = code;
  }
}

/**
 * @param {string} s
 * @returns {Uint8Array}
 */
function frameField(s) {
  if (typeof s !== "string") {
    throw new OrderingError("field must be a string", "invalid_field");
  }
  if (!s.isWellFormed()) {
    throw new OrderingError("field contains ill-formed Unicode", "ill_formed_unicode");
  }
  const utf8 = encoder.encode(s);
  let zeroCount = 0;
  for (let i = 0; i < utf8.length; i++) {
    if (utf8[i] === 0x00) zeroCount++;
  }
  const out = new Uint8Array(utf8.length + zeroCount + 1);
  let pos = 0;
  for (let i = 0; i < utf8.length; i++) {
    if (utf8[i] === 0x00) {
      out[pos++] = 0x00;
      out[pos++] = 0xff;
    } else {
      out[pos++] = utf8[i];
    }
  }
  out[pos] = 0x00;
  return out;
}

/**
 * @param {Uint8Array[]} parts
 * @returns {Uint8Array}
 */
function concat(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * @param {{ kind: string, id: string }} element
 * @returns {Uint8Array[]}
 */
function elementFields(element) {
  if (element === null || typeof element !== "object") {
    throw new OrderingError("element must be an object", "invalid_field");
  }
  if (!ELEMENT_KINDS.has(element.kind)) {
    throw new OrderingError(`unknown element kind: ${element.kind}`, "unknown_kind");
  }
  if (typeof element.id !== "string") {
    throw new OrderingError("element id must be a string", "invalid_field");
  }
  return [frameField(element.kind), frameField(element.id)];
}

/**
 * @param {{ kind: string, id: string }} vertex
 * @returns {Uint8Array[]}
 */
function vertexFieldsWithoutSpace(vertex) {
  if (vertex === null || typeof vertex !== "object") {
    throw new OrderingError("vertex must be an object", "invalid_field");
  }
  if (!ELEMENT_KINDS.has(vertex.kind)) {
    throw new OrderingError(`unknown vertex kind: ${vertex.kind}`, "unknown_kind");
  }
  if (typeof vertex.id !== "string") {
    throw new OrderingError("vertex id must be a string", "invalid_field");
  }
  return [frameField(vertex.kind), frameField(vertex.id)];
}

/**
 * @param {unknown} key
 * @returns {Uint8Array}
 */
export function encodeVertexKey(key) {
  if (key === null || typeof key !== "object") {
    throw new OrderingError("key must be an object", "invalid_field");
  }
  const value = /** @type {Record<string, any>} */ (key);
  if (value.space !== "v") {
    throw new OrderingError("vertex key space must be 'v'", "invalid_field");
  }
  if (!VERTEX_KINDS.has(value.kind)) {
    throw new OrderingError(`unknown vertex kind: ${value.kind}`, "unknown_kind");
  }

  if (value.kind === "elevator_hop") {
    if (value.element === null || value.element === undefined || typeof value.element !== "object") {
      throw new OrderingError("elevator_hop requires element", "invalid_field");
    }
    if (typeof value.pathway_id !== "string") {
      throw new OrderingError("elevator_hop requires pathway_id", "invalid_field");
    }
    return concat([
      frameField("v"),
      frameField("elevator_hop"),
      ...elementFields(value.element),
      frameField(value.pathway_id),
    ]);
  }

  if (typeof value.id !== "string") {
    throw new OrderingError("vertex id must be a string", "invalid_field");
  }
  return concat([frameField("v"), frameField(value.kind), frameField(value.id)]);
}

/**
 * @param {unknown} key
 * @returns {Uint8Array}
 */
export function encodeEdgeKey(key) {
  if (key === null || typeof key !== "object") {
    throw new OrderingError("key must be an object", "invalid_field");
  }
  const value = /** @type {Record<string, any>} */ (key);
  if (value.space !== "e") {
    throw new OrderingError("edge key space must be 'e'", "invalid_field");
  }
  if (!EDGE_KINDS.has(value.kind)) {
    throw new OrderingError(`unknown edge kind: ${value.kind}`, "unknown_kind");
  }
  if (value.from === null || value.from === undefined || typeof value.from !== "object") {
    throw new OrderingError("edge requires from", "invalid_field");
  }
  if (value.to === null || value.to === undefined || typeof value.to !== "object") {
    throw new OrderingError("edge requires to", "invalid_field");
  }

  const fromFields = vertexFieldsWithoutSpace(value.from);
  const toFields = vertexFieldsWithoutSpace(value.to);

  if (value.kind === "pathway") {
    if (typeof value.pathway_id !== "string") {
      throw new OrderingError("pathway edge requires pathway_id", "invalid_field");
    }
    return concat([
      frameField("e"),
      frameField("pathway"),
      ...fromFields,
      ...toFields,
      frameField(value.pathway_id),
    ]);
  }

  return concat([
    frameField("e"),
    frameField(value.kind),
    ...fromFields,
    ...toFields,
  ]);
}

/**
 * @param {number} weight
 * @returns {Uint8Array}
 */
export function encodeWeight(weight) {
  if (typeof weight !== "number" || !Number.isFinite(weight)) {
    throw new OrderingError("weight must be a finite number", "non_finite_weight");
  }
  const canonical = weight === 0 ? 0 : weight;
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setFloat64(0, canonical, false);
  let bits = view.getBigUint64(0, false);

  if ((bits & 0x8000000000000000n) !== 0n) {
    bits = bits ^ 0xffffffffffffffffn;
  } else {
    bits = bits ^ 0x8000000000000000n;
  }

  const out = new Uint8Array(8);
  const outView = new DataView(out.buffer);
  outView.setBigUint64(0, bits, false);
  return out;
}

/**
 * @param {number} weight
 * @param {Uint8Array} vertexBytes
 * @returns {Uint8Array}
 */
export function encodeQueueKey(weight, vertexBytes) {
  const weightBytes = encodeWeight(weight);
  const out = new Uint8Array(8 + vertexBytes.length);
  out.set(weightBytes, 0);
  out.set(vertexBytes, 8);
  return out;
}

/**
 * @param {Uint8Array} a
 * @param {Uint8Array} b
 * @returns {number}
 */
export function compareBytes(a, b) {
  const len = a.length < b.length ? a.length : b.length;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) {
      return a[i] < b[i] ? -1 : 1;
    }
  }
  if (a.length < b.length) return -1;
  if (a.length > b.length) return 1;
  return 0;
}
