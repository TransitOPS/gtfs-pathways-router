import { PipelineError } from "./contracts.js";

export const LIMITS = Object.freeze({
  EOCD_SEARCH_BYTES: 65_557,
  MAX_ARCHIVE_BYTES: 512 * 1024 * 1024,
  MAX_ENTRIES: 10_000,
  MAX_DIRECTORY_BYTES: 16 * 1024 * 1024,
  MAX_MEMBER_COMPRESSED_BYTES: 64 * 1024 * 1024,
  MAX_MEMBER_OUTPUT_BYTES: 128 * 1024 * 1024,
  MAX_TOTAL_OUTPUT_BYTES: 256 * 1024 * 1024,
  MAX_COMPRESSION_RATIO: 200,
  MAX_NESTED_ARCHIVE_BYTES: 128 * 1024 * 1024,
  MAX_NESTING_DEPTH: 2,
});

/**
 * @returns {{
 *   readonly sliced: number,
 *   readonly decompressed: number,
 *   readonly nestedInflated: number,
 *   chargeSlice(bytes: number): void,
 *   chargeOutput(bytes: number, memberTotal: number, compressedSize: number): void,
 *   chargeNested(bytes: number): void,
 *   snapshot(): { sliced: number, decompressed: number, nestedInflated: number },
 * }}
 */
export function createBudget() {
  let sliced = 0;
  let decompressed = 0;
  let nestedInflated = 0;

  return {
    get sliced() {
      return sliced;
    },
    get decompressed() {
      return decompressed;
    },
    get nestedInflated() {
      return nestedInflated;
    },

    chargeSlice(bytes) {
      sliced += bytes;
    },

    chargeOutput(bytes, memberTotal, compressedSize) {
      if (
        compressedSize > 0 &&
        memberTotal / compressedSize > LIMITS.MAX_COMPRESSION_RATIO
      ) {
        throw new PipelineError(
          "budget_compression_ratio",
          "Compression ratio exceeded limit",
          {
            ratio: memberTotal / compressedSize,
            limit: LIMITS.MAX_COMPRESSION_RATIO,
          },
        );
      }
      if (memberTotal > LIMITS.MAX_MEMBER_OUTPUT_BYTES) {
        throw new PipelineError(
          "budget_member_output",
          "Member output exceeded limit",
          {
            memberTotal,
            limit: LIMITS.MAX_MEMBER_OUTPUT_BYTES,
          },
        );
      }
      if (decompressed + bytes > LIMITS.MAX_TOTAL_OUTPUT_BYTES) {
        throw new PipelineError(
          "budget_total_output",
          "Total output exceeded limit",
          {
            total: decompressed + bytes,
            limit: LIMITS.MAX_TOTAL_OUTPUT_BYTES,
          },
        );
      }
      decompressed += bytes;
    },

    chargeNested(bytes) {
      if (nestedInflated + bytes > LIMITS.MAX_NESTED_ARCHIVE_BYTES) {
        throw new PipelineError(
          "budget_nested_archive",
          "Nested archive bytes exceeded limit",
          {
            total: nestedInflated + bytes,
            limit: LIMITS.MAX_NESTED_ARCHIVE_BYTES,
          },
        );
      }
      nestedInflated += bytes;
    },

    snapshot() {
      return { sliced, decompressed, nestedInflated };
    },
  };
}
