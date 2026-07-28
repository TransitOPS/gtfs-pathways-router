/** @type {Map<string, Set<string>>} */
const registry = new Map();

/**
 * @param {string[]} ids
 * @param {string} name
 */
export function contract(ids, name) {
  if (!Array.isArray(ids) || ids.length === 0) {
    throw new Error("contract() requires a non-empty array of IDs");
  }
  if (typeof name !== "string" || name.length === 0) {
    throw new Error("contract() requires a non-empty test name");
  }
  const existing = registry.get(name);
  if (existing) {
    for (const id of ids) existing.add(id);
  } else {
    registry.set(name, new Set(ids));
  }
  return name;
}

export function getRegistry() {
  return registry;
}

export function getRegisteredIds() {
  /** @type {Set<string>} */
  const all = new Set();
  for (const ids of registry.values()) {
    for (const id of ids) all.add(id);
  }
  return all;
}

export function clearRegistry() {
  registry.clear();
}
