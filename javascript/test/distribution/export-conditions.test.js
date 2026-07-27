import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgPath = join(__dirname, "..", "..", "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

describe("package export conditions", () => {
  it("exposes only import condition for root", () => {
    const root = pkg.exports["."];
    assert.ok(root.import);
    assert.ok(!root.require);
    assert.ok(!root.default);
    assert.ok(!root["module-sync"]);
    assert.ok(!root.node);
  });

  it("exposes nested node.import for ./node", () => {
    const node = pkg.exports["./node"];
    assert.ok(node.node);
    assert.ok(node.node.import);
    assert.ok(!node.node.require);
    assert.ok(!node.import);
    assert.ok(!node.require);
    assert.ok(!node.default);
    assert.ok(!node["module-sync"]);
  });

  it("has types conditions", () => {
    assert.equal(pkg.exports["."].types, "./types/index.d.ts");
    assert.equal(pkg.exports["./node"].types, "./types/node.d.ts");
  });

  it("is ESM-only with type module", () => {
    assert.equal(pkg.type, "module");
  });

  it("has sideEffects false", () => {
    assert.equal(pkg.sideEffects, false);
  });

  it("has correct engines", () => {
    assert.equal(
      pkg.engines.node,
      ">=22.13.0 <23 || >=24.0.0 <25 || >=26.0.0 <27",
    );
  });

  it("has correct files allowlist", () => {
    assert.deepEqual(pkg.files, ["src/", "types/", "README.md", "LICENSE"]);
  });

  it("has no broad node condition at root", () => {
    const root = pkg.exports["."];
    assert.equal(root.node, undefined);
  });

  it("rejects module-sync at both targets", () => {
    assert.equal(pkg.exports["."]["module-sync"], undefined);
    assert.equal(pkg.exports["./node"]["module-sync"], undefined);
  });
});
