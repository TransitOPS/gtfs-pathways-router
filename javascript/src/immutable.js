// @ts-check

/**
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function deepCopyAndFreeze(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    const copy = value.map((item) => deepCopyAndFreeze(item));
    return /** @type {T} */ (Object.freeze(copy));
  }
  /** @type {Record<string, unknown>} */
  const copy = {};
  for (const key of Object.keys(value)) {
    copy[key] = deepCopyAndFreeze(/** @type {Record<string, unknown>} */ (value)[key]);
  }
  return /** @type {T} */ (Object.freeze(copy));
}

export function createTokenStorage() {
  const map = new WeakMap();
  const token = Symbol("token");

  /**
   * @param {unknown} t
   * @param {object} key
   * @param {unknown} record
   */
  function store(t, key, record) {
    if (t !== token) {
      throw new TypeError("invalid token");
    }
    map.set(key, record);
  }

  /**
   * @param {unknown} t
   * @param {object} key
   * @returns {unknown}
   */
  function retrieve(t, key) {
    if (t !== token) {
      throw new TypeError("invalid token");
    }
    return map.get(key);
  }

  return { token, store, retrieve };
}
