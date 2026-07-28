import { PipelineError } from "./contracts.js";
import { LIMITS } from "./limits.js";
import { createCrc32 } from "./crc32.js";

/**
 * @typedef {Readonly<{
 *   name: string,
 *   nameBytes: Uint8Array,
 *   method: number,
 *   flag: number,
 *   crc32: number,
 *   compressedSize: number,
 *   uncompressedSize: number,
 *   localOffset: number,
 * }>} Entry
 */

/**
 * @typedef {Map<string, Entry> & Readonly<{
 *   directorySpan: [number, number],
 *   eocdSpan: [number, number],
 * }>} Directory
 */

/**
 * @param {Blob} blob
 * @param {number} start
 * @param {number} end
 * @param {{ chargeSlice(bytes: number): void }} budget
 * @returns {Promise<Uint8Array>}
 */
export async function readRange(blob, start, end, budget) {
  if (start < 0 || end > blob.size || start >= end) {
    throw new PipelineError(
      "zip_range_invalid",
      "Read range is out of bounds",
      {
        start,
        end,
        size: blob.size,
      },
    );
  }
  budget.chargeSlice(end - start);
  return new Uint8Array(await blob.slice(start, end).bytes());
}

/**
 * @param {Blob} blob
 * @param {{ chargeSlice(bytes: number): void, readonly sliced: number }} budget
 * @param {AbortSignal} [signal]
 * @returns {Promise<Directory>}
 */
export async function readDirectory(blob, budget, signal) {
  function checkAbort() {
    if (signal?.aborted) {
      throw new PipelineError("pipeline_cancelled", "Pipeline was cancelled");
    }
  }

  checkAbort();
  if (blob.size > LIMITS.MAX_ARCHIVE_BYTES) {
    throw new PipelineError("budget_archive", "Archive exceeds maximum size", {
      size: blob.size,
      limit: LIMITS.MAX_ARCHIVE_BYTES,
    });
  }

  const tailLen = Math.min(blob.size, LIMITS.EOCD_SEARCH_BYTES);
  const tail = await readRange(blob, blob.size - tailLen, blob.size, budget);
  checkAbort();
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

  let eocd = null;

  for (let i = tailLen - 22; i >= 0; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;

    const commentLen = view.getUint16(i + 20, true);
    if (i + 22 + commentLen !== tailLen) continue;

    const diskNumber = view.getUint16(i + 4, true);
    const cdStartDisk = view.getUint16(i + 6, true);
    if (diskNumber !== 0 || cdStartDisk !== 0) {
      throw new PipelineError(
        "zip_multi_disk",
        "Multi-disk archives are not supported",
        {
          diskNumber,
          cdStartDisk,
        },
      );
    }

    const entryCount = view.getUint16(i + 10, true);
    const cdSize = view.getUint32(i + 12, true);
    const cdOffset = view.getUint32(i + 16, true);
    const eocdOffset = blob.size - tailLen + i;

    if (
      entryCount === 0xffff ||
      cdSize === 0xffffffff ||
      cdOffset === 0xffffffff
    ) {
      throw new PipelineError(
        "zip_zip64_unsupported",
        "Zip64 archives are not supported",
        {
          entryCount,
          cdSize,
          cdOffset,
        },
      );
    }

    if (cdOffset + cdSize > eocdOffset) {
      throw new PipelineError(
        "zip_directory_out_of_bounds",
        "Central directory overlaps end-of-central-directory record",
        {
          cdOffset,
          cdSize,
          directoryEnd: cdOffset + cdSize,
          eocdOffset,
          archiveSize: blob.size,
        },
      );
    }

    eocd = { entryCount, cdSize, cdOffset, eocdOffset };
    break;
  }

  if (eocd === null) {
    throw new PipelineError(
      "zip_bad_eocd",
      "No valid end-of-central-directory record found",
    );
  }

  if (eocd.entryCount > LIMITS.MAX_ENTRIES) {
    throw new PipelineError("budget_entries", "Entry count exceeds limit", {
      count: eocd.entryCount,
      limit: LIMITS.MAX_ENTRIES,
    });
  }

  if (eocd.cdSize > LIMITS.MAX_DIRECTORY_BYTES) {
    throw new PipelineError(
      "budget_directory",
      "Central directory size exceeds limit",
      {
        size: eocd.cdSize,
        limit: LIMITS.MAX_DIRECTORY_BYTES,
      },
    );
  }

  checkAbort();
  const dirBytes = await readRange(
    blob,
    eocd.cdOffset,
    eocd.cdOffset + eocd.cdSize,
    budget,
  );
  checkAbort();
  const dirView = new DataView(
    dirBytes.buffer,
    dirBytes.byteOffset,
    dirBytes.byteLength,
  );

  const entries = new Map();
  let pos = 0;
  let count = 0;

  while (pos < dirBytes.length) {
    if (pos + 46 > dirBytes.length) {
      throw new PipelineError(
        "zip_directory_inconsistent",
        "Central directory entry truncated",
      );
    }
    if (dirView.getUint32(pos, true) !== 0x02014b50) {
      throw new PipelineError(
        "zip_directory_inconsistent",
        "Invalid central directory entry signature",
      );
    }

    const flag = dirView.getUint16(pos + 8, true);
    const method = dirView.getUint16(pos + 10, true);
    const crc = dirView.getUint32(pos + 16, true);
    const compressedSize = dirView.getUint32(pos + 20, true);
    const uncompressedSize = dirView.getUint32(pos + 24, true);
    const nameLen = dirView.getUint16(pos + 28, true);
    const extraLen = dirView.getUint16(pos + 30, true);
    const entryCommentLen = dirView.getUint16(pos + 32, true);
    const localOffset = dirView.getUint32(pos + 42, true);

    if (flag & 1) {
      throw new PipelineError(
        "zip_encrypted",
        "Encrypted entries are not supported",
      );
    }

    const entryEnd = pos + 46 + nameLen + extraLen + entryCommentLen;
    if (entryEnd > dirBytes.length) {
      throw new PipelineError(
        "zip_directory_inconsistent",
        "Central directory entry extends past span",
      );
    }

    const nameBytes = dirBytes.slice(pos + 46, pos + 46 + nameLen);
    const name = new TextDecoder().decode(nameBytes);

    entries.set(
      name,
      Object.freeze({
        name,
        nameBytes,
        method,
        flag,
        crc32: crc,
        compressedSize,
        uncompressedSize,
        localOffset,
      }),
    );

    pos = entryEnd;
    count++;
  }

  if (count !== eocd.entryCount) {
    throw new PipelineError(
      "zip_directory_inconsistent",
      "Parsed entry count differs from declared count",
      {
        parsed: count,
        declared: eocd.entryCount,
      },
    );
  }

  Object.defineProperties(entries, {
    directorySpan: {
      value: /** @type {[number, number]} */ ([
        eocd.cdOffset,
        eocd.cdOffset + eocd.cdSize,
      ]),
      enumerable: false,
    },
    eocdSpan: {
      value: /** @type {[number, number]} */ ([eocd.eocdOffset, blob.size]),
      enumerable: false,
    },
  });
  return /** @type {Directory} */ (entries);
}

/** @param {[number, number]} a @param {[number, number]} b */
function spansOverlap(a, b) {
  return a[0] < b[1] && b[0] < a[1];
}

/**
 * @param {Blob} blob
 * @param {Entry} entry
 * @param {{ chargeSlice(bytes: number): void, chargeOutput(bytes: number, memberTotal: number, compressedSize: number): void }} budget
 * @param {{ claimedSpans: Array<[number, number]>, directorySpan: [number, number], eocdSpan: [number, number], signal?: AbortSignal }} context
 * @returns {Promise<Uint8Array>}
 */
export async function readMember(blob, entry, budget, context) {
  const headerBytes = await readRange(
    blob,
    entry.localOffset,
    entry.localOffset + 30,
    budget,
  );
  const hv = new DataView(
    headerBytes.buffer,
    headerBytes.byteOffset,
    headerBytes.byteLength,
  );

  if (hv.getUint32(0, true) !== 0x04034b50) {
    throw new PipelineError(
      "zip_local_header_invalid",
      "Invalid local header signature",
      {
        offset: entry.localOffset,
      },
    );
  }

  const localMethod = hv.getUint16(8, true);
  const localNameLen = hv.getUint16(26, true);
  const localExtraLen = hv.getUint16(28, true);

  const localNameBytes = await readRange(
    blob,
    entry.localOffset + 30,
    entry.localOffset + 30 + localNameLen,
    budget,
  );

  if (
    localNameBytes.length !== entry.nameBytes.length ||
    !localNameBytes.every((b, i) => b === entry.nameBytes[i])
  ) {
    throw new PipelineError(
      "zip_local_central_mismatch",
      "Local filename differs from central directory",
      {
        name: entry.name,
      },
    );
  }

  if (localMethod !== entry.method) {
    throw new PipelineError(
      "zip_local_central_mismatch",
      "Local method differs from central directory",
      {
        name: entry.name,
        localMethod,
        centralMethod: entry.method,
      },
    );
  }

  const payloadStart = entry.localOffset + 30 + localNameLen + localExtraLen;
  const payloadEnd = payloadStart + entry.compressedSize;

  if (payloadEnd > blob.size) {
    throw new PipelineError(
      "zip_payload_out_of_bounds",
      "Payload extends past archive end",
      {
        payloadStart,
        payloadEnd,
        size: blob.size,
      },
    );
  }

  const payloadSpan = /** @type {[number, number]} */ ([
    payloadStart,
    payloadEnd,
  ]);

  for (const span of context.claimedSpans) {
    if (spansOverlap(payloadSpan, span)) {
      throw new PipelineError(
        "zip_overlapping_spans",
        "Payload overlaps a claimed span",
        {
          payload: payloadSpan,
          claimed: span,
        },
      );
    }
  }

  if (
    context.directorySpan[1] > context.directorySpan[0] &&
    spansOverlap(payloadSpan, context.directorySpan)
  ) {
    throw new PipelineError(
      "zip_overlapping_spans",
      "Payload overlaps the central directory",
      {
        payload: payloadSpan,
        directory: context.directorySpan,
      },
    );
  }

  if (
    context.eocdSpan[1] > context.eocdSpan[0] &&
    spansOverlap(payloadSpan, context.eocdSpan)
  ) {
    throw new PipelineError(
      "zip_overlapping_spans",
      "Payload overlaps the EOCD record",
      {
        payload: payloadSpan,
        eocd: context.eocdSpan,
      },
    );
  }

  let output;

  if (entry.method === 0) {
    output = await readRange(blob, payloadStart, payloadEnd, budget);
  } else if (entry.method === 8) {
    const ds = new DecompressionStream("deflate-raw");
    const source = blob.slice(payloadStart, payloadEnd).stream();
    const reader = source.pipeThrough(ds).getReader();
    const chunks = [];
    let runningTotal = 0;

    try {
      for (;;) {
        if (context.signal?.aborted) {
          await reader.cancel();
          throw new PipelineError(
            "pipeline_cancelled",
            "Pipeline was cancelled",
          );
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (context.signal?.aborted) {
          await reader.cancel();
          throw new PipelineError(
            "pipeline_cancelled",
            "Pipeline was cancelled",
          );
        }
        runningTotal += value.length;
        budget.chargeOutput(value.length, runningTotal, entry.compressedSize);
        chunks.push(value);
      }
    } catch (err) {
      await reader.cancel();
      throw err;
    }

    const total = chunks.reduce((n, c) => n + c.length, 0);
    output = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      output.set(c, off);
      off += c.length;
    }
  } else {
    throw new PipelineError(
      "zip_unsupported_method",
      "Unsupported compression method",
      {
        method: entry.method,
      },
    );
  }

  const crc = createCrc32();
  crc.update(output);
  if (crc.digest() !== entry.crc32) {
    throw new PipelineError("zip_crc_mismatch", "CRC-32 verification failed", {
      name: entry.name,
      expected: entry.crc32,
      actual: crc.digest(),
    });
  }

  if (output.length !== entry.uncompressedSize) {
    throw new PipelineError(
      "zip_length_mismatch",
      "Output length differs from declared size",
      {
        name: entry.name,
        expected: entry.uncompressedSize,
        actual: output.length,
      },
    );
  }

  context.claimedSpans.push(payloadSpan);
  return output;
}
