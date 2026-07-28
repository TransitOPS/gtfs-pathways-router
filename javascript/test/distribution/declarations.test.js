import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync, mkdirSync, cpSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { packAndInstall } from "../helpers/packed-package.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..", "..");

/**
 * @param {string} source
 * @param {string} typesDirPath
 * @returns {string[]}
 */
function parseDeclarationExports(source, typesDirPath) {
  /** @type {Set<string>} */
  const names = new Set();
  const reExportNamed = /export\s*\{([^}]+)\}\s*from\s*"([^"]+)"/g;
  const reExportStar = /export\s*\*\s*from\s*"([^"]+)"/g;
  const reExportDecl = /export\s+declare\s+(?:function|class|const)\s+(\w+)/g;

  let m;
  while ((m = reExportNamed.exec(source)) !== null) {
    for (const name of m[1].split(",")) {
      const trimmed = name.trim();
      if (trimmed) names.add(trimmed);
    }
  }

  while ((m = reExportStar.exec(source)) !== null) {
    const ref = m[1].replace(/\.js$/, ".d.ts");
    const refPath = join(typesDirPath, ref);
    if (existsSync(refPath)) {
      const sub = parseDeclarationExports(readFileSync(refPath, "utf8"), typesDirPath);
      for (const n of sub) names.add(n);
    }
  }

  while ((m = reExportDecl.exec(source)) !== null) {
    names.add(m[1]);
  }

  return [...names];
}

describe("declaration contract", () => {
  /** @type {ReturnType<typeof packAndInstall>} */
  let packed;

  before(() => {
    execFileSync("node", ["scripts/build-types.mjs"], { cwd: root, stdio: "pipe" });
    packed = packAndInstall();
  });

  after(() => {
    if (packed) packed.cleanup();
  });

  it("build-types emits index.d.ts and node.d.ts from checked JavaScript", () => {
    assert.ok(existsSync(join(root, "types", "index.d.ts")));
    assert.ok(existsSync(join(root, "types", "node.d.ts")));
  });

  it("tarball has a stable sha256", () => {
    assert.match(packed.sha256, /^[0-9a-f]{64}$/);
  });

  it("installed package contains types and src", () => {
    assert.ok(existsSync(join(packed.packageDir, "types", "index.d.ts")));
    assert.ok(existsSync(join(packed.packageDir, "types", "node.d.ts")));
    assert.ok(existsSync(join(packed.packageDir, "src", "index.js")));
    assert.ok(existsSync(join(packed.packageDir, "src", "node.js")));
  });

  describe("NodeNext consumer", () => {
    it("positive fixture compiles", () => {
      const dir = join(packed.installDir, "nodenext-positive");
      mkdirSync(dir, { recursive: true });
      cpSync(join(root, "test", "types", "nodenext", "positive.ts"), join(dir, "positive.ts"));
      writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          skipLibCheck: true,
        },
        include: ["positive.ts"],
      }));
      execFileSync("npx", ["tsc", "-p", dir], { cwd: root, stdio: "pipe" });
    });

    it("negative fixture compiles (all @ts-expect-error are used)", () => {
      const dir = join(packed.installDir, "nodenext-negative");
      mkdirSync(dir, { recursive: true });
      cpSync(join(root, "test", "types", "nodenext", "negative.ts"), join(dir, "negative.ts"));
      writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          skipLibCheck: true,
        },
        include: ["negative.ts"],
      }));
      execFileSync("npx", ["tsc", "-p", dir], { cwd: root, stdio: "pipe" });
    });
  });

  describe("Bundler consumer", () => {
    it("positive fixture compiles", () => {
      const dir = join(packed.installDir, "bundler-positive");
      mkdirSync(dir, { recursive: true });
      cpSync(join(root, "test", "types", "bundler", "positive.ts"), join(dir, "positive.ts"));
      writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          skipLibCheck: true,
        },
        include: ["positive.ts"],
      }));
      execFileSync("npx", ["tsc", "-p", dir], { cwd: root, stdio: "pipe" });
    });

    it("negative fixture compiles (all @ts-expect-error are used)", () => {
      const dir = join(packed.installDir, "bundler-negative");
      mkdirSync(dir, { recursive: true });
      cpSync(join(root, "test", "types", "bundler", "negative.ts"), join(dir, "negative.ts"));
      writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          skipLibCheck: true,
        },
        include: ["negative.ts"],
      }));
      execFileSync("npx", ["tsc", "-p", dir], { cwd: root, stdio: "pipe" });
    });
  });

  describe("compiler-API export agreement", () => {
    it("index.d.ts value exports match runtime index.js exports", async () => {
      const runtime = await import(join(packed.packageDir, "src", "index.js"));

      const declSource = readFileSync(join(packed.packageDir, "types", "index.d.ts"), "utf8");
      const declExports = parseDeclarationExports(declSource, join(packed.packageDir, "types"));

      const runtimeExports = Object.keys(runtime).filter((k) => k !== "default");

      assert.deepEqual(declExports.sort(), runtimeExports.sort());
    });

    it("node.d.ts value exports match runtime node.js exports", async () => {
      const runtime = await import(join(packed.packageDir, "src", "node.js"));

      const declSource = readFileSync(join(packed.packageDir, "types", "node.d.ts"), "utf8");
      const declExports = parseDeclarationExports(declSource, join(packed.packageDir, "types"));

      const runtimeExports = Object.keys(runtime).filter((k) => k !== "default");

      assert.deepEqual(declExports.sort(), runtimeExports.sort());
    });

    it("no private source-only types leak into public signatures", () => {
      const typesDirPkg = join(packed.packageDir, "types");
      const publicFiles = new Set(["index.d.ts", "node.d.ts", "api.d.ts", "errors.d.ts", "preferences.d.ts", "feed.d.ts", "graph.d.ts", "node-csv.d.ts"]);

      const privateModules = new Set([
        "immutable", "diagnostics", "ordering", "geometry",
        "java-numbers", "compat", "traversal", "search", "steps", "itinerary",
      ]);

      for (const file of readdirSync(typesDirPkg)) {
        if (!publicFiles.has(file)) continue;
        const content = readFileSync(join(typesDirPkg, file), "utf8");
        for (const priv of privateModules) {
          assert.ok(
            !content.includes(`./${priv}.js`),
            `${file} references private module '${priv}'`,
          );
        }
      }
    });
  });
});
