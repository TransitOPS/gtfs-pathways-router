import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..", "..");

/** @param {string} tarballPath */
function listTarballMembers(tarballPath) {
  const out = execFileSync("tar", ["-tzf", tarballPath], {
    encoding: "utf8",
    stdio: "pipe",
  });
  return out
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => l.replace(/^package\//, ""))
    .filter((l) => !l.endsWith("/"));
}

describe("tarball contents", () => {
  /** @type {string | null} */
  let packDir;
  /** @type {string} */
  let tarballPath;
  /** @type {string[]} */
  let members;
  /** @type {any} */
  let pkg;

  before(() => {
    const suppliedTarball = process.env.PATHWAYS_ROUTER_RELEASE_TARBALL;
    if (suppliedTarball) {
      packDir = null;
      tarballPath = suppliedTarball;
    } else {
      packDir = mkdtempSync(join(tmpdir(), "gtfs-contents-"));
      execFileSync("npm", ["pack", "--pack-destination", packDir], {
        cwd: root,
        stdio: "pipe",
      });
      const tarballs = readdirSync(packDir).filter((f) => f.endsWith(".tgz"));
      assert.equal(tarballs.length, 1);
      tarballPath = join(packDir, tarballs[0]);
    }
    members = listTarballMembers(tarballPath);
    pkg = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    );
  });

  after(() => {
    if (packDir !== null) rmSync(packDir, { recursive: true, force: true });
  });

  it("contains only allowed members", () => {
    /** @param {string} m */
    const allowed = (m) =>
      m === "package.json" ||
      m === "README.md" ||
      m === "LICENSE" ||
      (m.startsWith("src/") && m.endsWith(".js")) ||
      (m.startsWith("types/") && m.endsWith(".d.ts"));

    const disallowed = members.filter((m) => !allowed(m));
    assert.deepEqual(disallowed, [], `unexpected members: ${disallowed.join(", ")}`);
  });

  it("contains no test files", () => {
    const testFiles = members.filter(
      (m) => m.includes("test/") || m.includes(".test.") || m.includes(".spec."),
    );
    assert.deepEqual(testFiles, []);
  });

  it("contains no dev/, scripts/, .specs/, corpus/, elixir/ directories", () => {
    const forbidden = members.filter(
      (m) =>
        m.startsWith("dev/") ||
        m.startsWith("scripts/") ||
        m.startsWith(".specs/") ||
        m.startsWith("corpus/") ||
        m.startsWith("elixir/"),
    );
    assert.deepEqual(forbidden, []);
  });

  it("contains no node_modules", () => {
    const nm = members.filter((m) => m.includes("node_modules"));
    assert.deepEqual(nm, []);
  });

  it("contains no machine-specific paths", () => {
    const machine = members.filter(
      (m) => m.includes("/Users/") || m.includes("/home/") || m.includes("\\Users\\"),
    );
    assert.deepEqual(machine, []);
  });

  it("includes all src/*.js files", () => {
    const srcFiles = members.filter((m) => m.startsWith("src/") && m.endsWith(".js"));
    assert.ok(srcFiles.length >= 16, `expected >=16 src files, got ${srcFiles.length}`);
    assert.ok(srcFiles.includes("src/index.js"));
    assert.ok(srcFiles.includes("src/node.js"));
  });

  it("includes all types/*.d.ts files", () => {
    const typeFiles = members.filter((m) => m.startsWith("types/") && m.endsWith(".d.ts"));
    assert.ok(typeFiles.length >= 16, `expected >=16 type files, got ${typeFiles.length}`);
    assert.ok(typeFiles.includes("types/index.d.ts"));
    assert.ok(typeFiles.includes("types/node.d.ts"));
  });

  it("exports only . and ./node", () => {
    const keys = Object.keys(pkg.exports);
    assert.deepEqual(keys.sort(), [".", "./node"]);
  });

  it("root export has only types and import conditions", () => {
    const conditions = Object.keys(pkg.exports["."]);
    assert.deepEqual(conditions.sort(), ["import", "types"]);
  });

  it("./node export has only types and node.import conditions", () => {
    const node = pkg.exports["./node"];
    const topKeys = Object.keys(node).sort();
    assert.deepEqual(topKeys, ["node", "types"]);
    const nodeKeys = Object.keys(node.node);
    assert.deepEqual(nodeKeys, ["import"]);
  });

  it("has no require, default, or module-sync conditions", () => {
    const json = JSON.stringify(pkg.exports);
    assert.ok(!json.includes('"require"'));
    assert.ok(!json.includes('"default"'));
    assert.ok(!json.includes('"module-sync"'));
  });

  it("dependencies are exactly decimal.js and csv-parse", () => {
    const deps = Object.keys(pkg.dependencies).sort();
    assert.deepEqual(deps, ["csv-parse", "decimal.js"]);
  });

  it("has no optionalDependencies or peerDependencies", () => {
    assert.equal(pkg.optionalDependencies, undefined);
    assert.equal(pkg.peerDependencies, undefined);
  });
});
