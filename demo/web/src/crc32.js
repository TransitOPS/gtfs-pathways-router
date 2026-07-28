const TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  TABLE[i] = c;
}

export function createCrc32() {
  let crc = 0xffffffff;

  return {
    /** @param {Uint8Array} chunk */
    update(chunk) {
      for (let i = 0; i < chunk.length; i++) {
        crc = TABLE[(crc ^ chunk[i]) & 0xff] ^ (crc >>> 8);
      }
    },
    digest() {
      return (crc ^ 0xffffffff) >>> 0;
    },
  };
}
