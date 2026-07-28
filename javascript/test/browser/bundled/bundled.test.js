import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { packAndInstall } from "../../helpers/packed-package.js";
import { startServer } from "../server.js";

const here = dirname(fileURLToPath(import.meta.url));

/** @type {Awaited<ReturnType<typeof packAndInstall>> | undefined} */
let packed;
/** @type {Awaited<ReturnType<typeof startServer>> | undefined} */
let server;
/** @type {string | undefined} */
let bundleDir;
/** @type {any} */
let metafile;

test.beforeAll(async () => {
  packed = packAndInstall();
  bundleDir = mkdtempSync(join(tmpdir(), "gtfs-bundle-"));

  writeFileSync(join(bundleDir, "entry.js"), readFileSync(join(here, "entry.js"), "utf-8"));
  writeFileSync(
    join(bundleDir, "package.json"),
    JSON.stringify({ type: "module", dependencies: {} }),
  );

  execFileSync(
    "npm",
    ["install", packed.tarballPath, "--ignore-scripts", "--no-package-lock"],
    { cwd: bundleDir, stdio: "pipe" },
  );

  const esbuildBin = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "node_modules", ".bin", "esbuild");
  execFileSync(
    esbuildBin,
    [
      "entry.js",
      "--bundle",
      "--format=esm",
      "--platform=browser",
      "--outfile=bundle.js",
      "--metafile=meta.json",
    ],
    { cwd: bundleDir, stdio: "pipe" },
  );

  metafile = JSON.parse(readFileSync(join(bundleDir, "meta.json"), "utf-8"));

  const bundleSource = readFileSync(join(bundleDir, "bundle.js"), "utf-8");
  server = await startServer({
    packageDir: packed.packageDir,
    installDir: packed.installDir,
    extraRoutes: {
      "/bundle.js": bundleSource,
      "/": `<!DOCTYPE html><html><body><script type="module" src="/bundle.js"></script></body></html>`,
    },
  });
});

test.afterAll(async () => {
  if (server) await server.close();
  if (packed) packed.cleanup();
  if (bundleDir) rmSync(bundleDir, { recursive: true, force: true });
});

test("esbuild metafile contains no Node-only modules", async () => {
  const inputs = Object.keys(metafile.inputs);
  const forbidden = ["node-csv", "csv-parse", "node:"];

  for (const input of inputs) {
    for (const pattern of forbidden) {
      expect(input, `bundle input "${input}" must not contain "${pattern}"`).not.toContain(pattern);
    }
  }

  const outputs = Object.values(metafile.outputs);
  expect(outputs.length).toBeGreaterThan(0);
  for (const output of outputs) {
    if (output.inputs) {
      for (const input of Object.keys(output.inputs)) {
        for (const pattern of forbidden) {
          expect(input, `output input "${input}" must not contain "${pattern}"`).not.toContain(pattern);
        }
      }
    }
  }
});

test("bundled route executes in Chromium and returns expected itinerary", async ({ page }) => {
  if (!server) throw new Error("Bundled browser fixture was not initialized");
  await page.goto(`${server.base}/`);
  await page.waitForFunction(
    () => /** @type {any} */ (window).__DONE__ === true,
    null,
    { timeout: 10000 },
  );

  const result = await page.evaluate(
    () => /** @type {any} */ (window).__ROUTE_RESULT__,
  );
  expect(result.duration).toBe(60);
  expect(result.generalizedCost).toBe(120);
  expect(result.stepsLength).toBe(1);
  expect(result.distance).toBeGreaterThan(0);
});

test("no Node globals leak into bundled browser context", async ({ page }) => {
  if (!server) throw new Error("Bundled browser fixture was not initialized");
  await page.goto(`${server.base}/`);
  await page.waitForFunction(
    () => /** @type {any} */ (window).__DONE__ === true,
    null,
    { timeout: 10000 },
  );

  const globals = await page.evaluate(
    () => /** @type {any} */ (window).__GLOBALS_CHECK__,
  );
  expect(globals.hasProcess).toBe(false);
  expect(globals.hasRequire).toBe(false);
  expect(globals.hasBuffer).toBe(false);
});
