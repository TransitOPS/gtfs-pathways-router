import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** @typedef {string | Uint8Array} ZipData */
/** @typedef {{ name: string, data: ZipData, method?: number, localNameOverride?: ZipData, localExtra?: Uint8Array, centralExtra?: Uint8Array, localMethodOverride?: number, methodOverride?: number, flagOverride?: number, crcOverride?: number, uncompressedSizeOverride?: number }} ZipMember */
/** @typedef {{ comment?: Uint8Array, entryCountOverride?: number, diskNumber?: number, zip64Sentinels?: boolean, overlapOffsets?: boolean }} ZipOptions */
/** @typedef {{ centralName: Uint8Array, centralExtra: Uint8Array, centralMethod: number, flags: number, crc: number, compressedSize: number, uncompressedSize: number, localOffset: number, localPieces: Uint8Array[], localSize: number }} ZipEntry */

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c;
}

/** @param {Uint8Array} data */
function crc32(data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** @param {Uint8Array} data */
async function deflateRaw(data) {
  const cs = new CompressionStream("deflate-raw");
  const writer = cs.writable.getWriter();
  writer.write(data);
  writer.close();
  const reader = cs.readable.getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/** @param {ZipData} data */
function toUint8(data) {
  if (typeof data === "string") return new TextEncoder().encode(data);
  return data;
}

/** @param {ZipMember[]} members @param {ZipOptions} [options] */
export async function makeZip(members, options = {}) {
  const {
    comment,
    entryCountOverride,
    diskNumber = 0,
    zip64Sentinels = false,
    overlapOffsets = false,
  } = options;

  /** @type {ZipEntry[]} */
  const entries = [];
  let offset = 0;

  for (const spec of members) {
    const raw = toUint8(spec.data);
    const method = spec.method ?? 8;
    const crc = crc32(raw);
    const compressed = method === 0 ? raw : await deflateRaw(raw);

    const localName =
      spec.localNameOverride != null
        ? toUint8(spec.localNameOverride)
        : toUint8(spec.name);
    const centralName = toUint8(spec.name);
    const localExtra = spec.localExtra ?? new Uint8Array(0);
    const centralExtra = spec.centralExtra ?? new Uint8Array(0);
    const localMethod = spec.localMethodOverride ?? method;
    const centralMethod = spec.methodOverride ?? method;
    const flags = spec.flagOverride ?? 0;

    const effectiveCrc = spec.crcOverride ?? crc;
    const effectiveUncompressed = spec.uncompressedSizeOverride ?? raw.length;

    const localHeader = new DataView(new ArrayBuffer(30));
    localHeader.setUint32(0, 0x04034b50, true);
    localHeader.setUint16(4, 20, true);
    localHeader.setUint16(6, flags, true);
    localHeader.setUint16(8, localMethod, true);
    localHeader.setUint16(10, 0, true);
    localHeader.setUint16(12, 0x21, true);
    localHeader.setUint32(14, effectiveCrc, true);
    localHeader.setUint32(
      18,
      zip64Sentinels ? 0xffffffff : compressed.length,
      true,
    );
    localHeader.setUint32(
      22,
      zip64Sentinels ? 0xffffffff : effectiveUncompressed,
      true,
    );
    localHeader.setUint16(26, localName.length, true);
    localHeader.setUint16(28, localExtra.length, true);

    const localPieces = [
      new Uint8Array(localHeader.buffer),
      localName,
      localExtra,
      compressed,
    ];
    const localSize =
      30 + localName.length + localExtra.length + compressed.length;

    entries.push({
      centralName,
      centralExtra,
      centralMethod,
      flags,
      crc: effectiveCrc,
      compressedSize: zip64Sentinels ? 0xffffffff : compressed.length,
      uncompressedSize: zip64Sentinels ? 0xffffffff : effectiveUncompressed,
      localOffset: overlapOffsets ? 0 : offset,
      localPieces,
      localSize,
    });

    offset += localSize;
  }

  /** @type {Uint8Array[]} */
  const centralPieces = [];
  let centralSize = 0;

  for (const entry of entries) {
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, entry.flags, true);
    central.setUint16(10, entry.centralMethod, true);
    central.setUint16(12, 0, true);
    central.setUint16(14, 0x21, true);
    central.setUint32(16, entry.crc, true);
    central.setUint32(20, entry.compressedSize, true);
    central.setUint32(24, entry.uncompressedSize, true);
    central.setUint16(28, entry.centralName.length, true);
    central.setUint16(30, entry.centralExtra.length, true);
    central.setUint16(32, 0, true);
    central.setUint16(34, diskNumber, true);
    central.setUint16(36, 0, true);
    central.setUint32(38, 0, true);
    central.setUint32(
      42,
      zip64Sentinels ? 0xffffffff : entry.localOffset,
      true,
    );

    centralPieces.push(
      new Uint8Array(central.buffer),
      entry.centralName,
      entry.centralExtra,
    );
    centralSize += 46 + entry.centralName.length + entry.centralExtra.length;
  }

  const entryCount = entryCountOverride ?? entries.length;
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(4, diskNumber, true);
  eocd.setUint16(6, diskNumber, true);
  eocd.setUint16(8, entryCount, true);
  eocd.setUint16(10, entryCount, true);
  eocd.setUint32(12, zip64Sentinels ? 0xffffffff : centralSize, true);
  eocd.setUint32(16, zip64Sentinels ? 0xffffffff : offset, true);
  eocd.setUint16(20, comment ? comment.length : 0, true);

  /** @type {Uint8Array[]} */
  const allPieces = [];
  for (const entry of entries) {
    allPieces.push(...entry.localPieces);
  }
  allPieces.push(...centralPieces);
  allPieces.push(new Uint8Array(eocd.buffer));
  if (comment) allPieces.push(comment);

  return new Blob(allPieces);
}

/** @param {string} caseName @param {ZipOptions} [options] */
export async function makeGtfsZip(caseName, options) {
  const feedDir = join(
    import.meta.dirname,
    "..",
    "..",
    "..",
    "corpus",
    "cases",
    "synthetic",
    caseName,
    "feed",
  );

  const files = readdirSync(feedDir)
    .filter((f) => f.endsWith(".txt"))
    .sort();
  const members = files.map((f) => ({
    name: f,
    data: new Uint8Array(readFileSync(join(feedDir, f))),
    method: 8,
  }));

  return makeZip(members, options);
}
