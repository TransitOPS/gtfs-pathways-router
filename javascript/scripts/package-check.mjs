import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;

function check(label, fn) {
  try {
    fn();
    console.log(`  PASS ${label}`);
  } catch (e) {
    failures++;
    console.log(`  FAIL ${label}: ${e.message}`);
  }
}

function assertEqual(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${msg}: got ${a}, want ${b}`);
}

const suppliedTarball = process.env.PATHWAYS_ROUTER_RELEASE_TARBALL;
const packDir = suppliedTarball ? null : mkdtempSync(join(tmpdir(), "gtfs-pkgcheck-"));
const installDir = mkdtempSync(join(tmpdir(), "gtfs-pkgcheck-install-"));

try {
  let tarballPath;
  if (suppliedTarball) {
    if (!existsSync(suppliedTarball)) {
      throw new Error(`release tarball not found: ${suppliedTarball}`);
    }
    tarballPath = suppliedTarball;
  } else {
    execFileSync("npm", ["pack", "--pack-destination", packDir], {
      cwd: root,
      stdio: "pipe",
    });
    const tarballs = readdirSync(packDir).filter((f) => f.endsWith(".tgz"));
    if (tarballs.length !== 1) throw new Error(`expected 1 tarball, found ${tarballs.length}`);
    tarballPath = join(packDir, tarballs[0]);
  }
  const sha256 = createHash("sha256")
    .update(readFileSync(tarballPath))
    .digest("hex");
  const expectedSha256 = process.env.PATHWAYS_ROUTER_RELEASE_TARBALL_SHA256;
  if (expectedSha256 && sha256 !== expectedSha256) {
    throw new Error(`release tarball hash mismatch: got ${sha256}, expected ${expectedSha256}`);
  }

  console.log(`tarball: ${basename(tarballPath)}`);
  console.log(`sha256: ${sha256}`);
  console.log(`node: ${process.version}`);
  console.log("");

  const membersOut = execFileSync("tar", ["-tzf", tarballPath], {
    encoding: "utf8",
    stdio: "pipe",
  });
  const members = membersOut
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => l.replace(/^package\//, ""))
    .filter((l) => !l.endsWith("/"));

  console.log("contents:");

  check("only allowed members", () => {
    const allowed = (m) =>
      m === "package.json" ||
      m === "README.md" ||
      m === "LICENSE" ||
      (m.startsWith("src/") && m.endsWith(".js")) ||
      (m.startsWith("types/") && m.endsWith(".d.ts"));
    const bad = members.filter((m) => !allowed(m));
    if (bad.length > 0) throw new Error(`unexpected: ${bad.join(", ")}`);
  });

  check("no forbidden directories", () => {
    const forbidden = members.filter(
      (m) =>
        m.startsWith("dev/") ||
        m.startsWith("scripts/") ||
        m.startsWith(".specs/") ||
        m.startsWith("corpus/") ||
        m.startsWith("elixir/") ||
        m.includes("node_modules") ||
        m.includes("test/"),
    );
    if (forbidden.length > 0) throw new Error(`found: ${forbidden.join(", ")}`);
  });

  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

  check("exports keys are . and ./node only", () => {
    assertEqual(Object.keys(pkg.exports).sort(), [".", "./node"], "exports keys");
  });

  check("no require/default/module-sync conditions", () => {
    const json = JSON.stringify(pkg.exports);
    if (json.includes('"require"')) throw new Error("has require");
    if (json.includes('"default"')) throw new Error("has default");
    if (json.includes('"module-sync"')) throw new Error("has module-sync");
  });

  check("dependencies are csv-parse and decimal.js", () => {
    assertEqual(Object.keys(pkg.dependencies).sort(), ["csv-parse", "decimal.js"], "deps");
  });

  execFileSync(
    "npm",
    ["install", tarballPath, "--ignore-scripts", "--no-package-lock"],
    { cwd: installDir, stdio: "pipe" },
  );

  console.log("");
  console.log("consumers:");

  check("static import root", () => {
    const entry = join(installDir, "chk-root.mjs");
    writeFileSync(entry, `import * as m from "gtfs-pathways-router"; console.log(Object.keys(m).sort().join(","));`);
    const out = execFileSync("node", [entry], { cwd: installDir, encoding: "utf8", stdio: "pipe" }).trim();
    if (!out.includes("load") || !out.includes("route")) throw new Error(`missing exports: ${out}`);
  });

  check("static import ./node", () => {
    const entry = join(installDir, "chk-node.mjs");
    writeFileSync(entry, `import * as m from "gtfs-pathways-router/node"; console.log(Object.keys(m).sort().join(","));`);
    const out = execFileSync("node", [entry], { cwd: installDir, encoding: "utf8", stdio: "pipe" }).trim();
    if (!out.includes("loadFiles") || !out.includes("FeedFileError")) throw new Error(`missing exports: ${out}`);
  });

  check("require() root fails", () => {
    const entry = join(installDir, "chk-req.cjs");
    writeFileSync(entry, `try { require("gtfs-pathways-router"); console.log("LOADED"); } catch { console.log("REJECTED"); }`);
    const out = execFileSync("node", [entry], {
      cwd: installDir,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
    if (out !== "REJECTED") {
      throw new Error(`unexpected require sentinel: ${out || "<empty>"}`);
    }
  });

  check("undeclared subpath blocked", () => {
    const entry = join(installDir, "chk-sub.mjs");
    writeFileSync(entry, `try { await import("gtfs-pathways-router/src/feed.js"); process.exit(0); } catch { process.exit(1); }`);
    try {
      execFileSync("node", [entry], { cwd: installDir, stdio: "pipe" });
      throw new Error("subpath import succeeded but should fail");
    } catch (e) {
      if (e.message.includes("succeeded but should fail")) throw e;
    }
  });

  console.log("");
  if (failures > 0) {
    console.log(`RESULT: FAIL (${failures} failures)`);
    process.exit(1);
  } else {
    console.log("RESULT: PASS");
  }
} finally {
  if (packDir !== null) rmSync(packDir, { recursive: true, force: true });
  rmSync(installDir, { recursive: true, force: true });
}
