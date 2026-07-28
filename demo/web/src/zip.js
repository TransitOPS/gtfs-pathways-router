import { PipelineError } from "./contracts.js";
import { LIMITS } from "./limits.js";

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
 * @param {Blob} blob
 * @param {number} start
 * @param {number} end
 * @param {{ chargeSlice(bytes: number): void }} budget
 * @returns {Promise<Uint8Array>}
 */
export async function readRange(blob, start, end, budget) {
  if (start < 0 || end > blob.size || start >= end) {
    throw new PipelineError("zip_range_invalid", "Read range is out of bounds", {
      start,
      end,
      size: blob.size,
    });
  }
  budget.chargeSlice(end - start);
  return new Uint8Array(await blob.slice(start, end).bytes());
}

/**
 * @param {Blob} blob
 * @param {{ chargeSlice(bytes: number): void, readonly sliced: number }} budget
 * @returns {Promise<Map<string, Entry>>}
 */
export async function readDirectory(blob, budget) {
  if (blob.size > LIMITS.MAX_ARCHIVE_BYTES) {
    throw new PipelineError("budget_archive", "Archive exceeds maximum size", {
      size: blob.size,
      limit: LIMITS.MAX_ARCHIVE_BYTES,
    });
  }

  const tailLen = Math.min(blob.size, LIMITS.EOCD_SEARCH_BYTES);
  const tail = await readRange(blob, blob.size - tailLen, blob.size, budget);
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

  let eocd = null;

  for (let i = tailLen - 22; i >= 0; i--) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;

    const commentLen = view.getUint16(i + 20, true);
    if (i + 22 + commentLen !== tailLen) continue;

    const diskNumber = view.getUint16(i + 4, true);
    const cdStartDisk = view.getUint16(i + 6, true);
    if (diskNumber !== 0 || cdStartDisk !== 0) {
      throw new PipelineError("zip_multi_disk", "Multi-disk archives are not supported", {
        diskNumber,
        cdStartDisk,
      });
    }

    const entryCount = view.getUint16(i + 10, true);
    const cdSize = view.getUint32(i + 12, true);
    const cdOffset = view.getUint32(i + 16, true);

    if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      throw new PipelineError("zip_zip64_unsupported", "Zip64 archives are not supported", {
        entryCount,
        cdSize,
        cdOffset,
      });
    }

    if (cdOffset + cdSize > blob.size) {
      throw new PipelineError("zip_directory_out_of_bounds", "Central directory extends past archive end", {
        cdOffset,
        cdSize,
        archiveSize: blob.size,
      });
    }

    eocd = { entryCount, cdSize, cdOffset };
    break;
  }

  if (eocd === null) {
    throw new PipelineError("zip_bad_eocd", "No valid end-of-central-directory record found");
  }

  if (eocd.entryCount > LIMITS.MAX_ENTRIES) {
    throw new PipelineError("budget_entries", "Entry count exceeds limit", {
      count: eocd.entryCount,
      limit: LIMITS.MAX_ENTRIES,
    });
  }

  if (eocd.cdSize > LIMITS.MAX_DIRECTORY_BYTES) {
    throw new PipelineError("budget_directory", "Central directory size exceeds limit", {
      size: eocd.cdSize,
      limit: LIMITS.MAX_DIRECTORY_BYTES,
    });
  }

  const dirBytes = await readRange(blob, eocd.cdOffset, eocd.cdOffset + eocd.cdSize, budget);
  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);

  const entries = new Map();
  let pos = 0;
  let count = 0;

  while (pos < dirBytes.length) {
    if (pos + 46 > dirBytes.length) {
      throw new PipelineError("zip_directory_inconsistent", "Central directory entry truncated");
    }
    if (dirView.getUint32(pos, true) !== 0x02014b50) {
      throw new PipelineError("zip_directory_inconsistent", "Invalid central directory entry signature");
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
      throw new PipelineError("zip_encrypted", "Encrypted entries are not supported");
    }

    const entryEnd = pos + 46 + nameLen + extraLen + entryCommentLen;
    if (entryEnd > dirBytes.length) {
      throw new PipelineError("zip_directory_inconsistent", "Central directory entry extends past span");
    }

    const nameBytes = dirBytes.slice(pos + 46, pos + 46 + nameLen);
    const name = new TextDecoder().decode(nameBytes);

    entries.set(name, Object.freeze({
      name,
      nameBytes,
      method,
      flag,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      localOffset,
    }));

    pos = entryEnd;
    count++;
  }

  if (count !== eocd.entryCount) {
    throw new PipelineError("zip_directory_inconsistent", "Parsed entry count differs from declared count", {
      parsed: count,
      declared: eocd.entryCount,
    });
  }

  return entries;
}
