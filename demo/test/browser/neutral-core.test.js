import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SRC_DIR = join(import.meta.dirname, "../../web/src");
const BROWSER_ONLY = new Set(["worker.js", "client.js", "main.js"]);
const FORBIDDEN = ["window", "document", "self", "node:", "arrayBuffer("];

describe("neutral core source guard", () => {
  const files = readdirSync(SRC_DIR).filter((f) => f.endsWith(".js"));

  for (const file of files) {
    if (BROWSER_ONLY.has(file)) continue;

    it(`${file} contains no browser-realm or Node-only references`, () => {
      const source = readFileSync(join(SRC_DIR, file), "utf8");
      for (const token of FORBIDDEN) {
        assert.ok(
          !source.includes(token),
          `${file} must not contain "${token}"`,
        );
      }
    });
  }
});
