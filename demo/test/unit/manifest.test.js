import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const demoRoot = join(__dirname, "..", "..");
const jsRoot = join(demoRoot, "..", "javascript");

const manifest = JSON.parse(
  readFileSync(join(demoRoot, "package.json"), "utf8"),
);
const jsManifest = JSON.parse(
  readFileSync(join(jsRoot, "package.json"), "utf8"),
);

describe("package.json manifest", () => {
  it("files equals the required allowlist", () => {
    assert.deepEqual(manifest.files, ["src/", "dist/", "README.md", "LICENSE"]);
  });

  it("dependencies has exactly one key: gtfs-pathways-router", () => {
    const keys = Object.keys(manifest.dependencies);
    assert.deepEqual(keys, ["gtfs-pathways-router"]);
  });

  it("engines.node equals javascript/package.json engines.node", () => {
    assert.equal(manifest.engines.node, jsManifest.engines.node);
  });

  it("bin names src/cli.js", () => {
    assert.equal(manifest.bin["gtfs-pathways-demo"], "src/cli.js");
  });
});
