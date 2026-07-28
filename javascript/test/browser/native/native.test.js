import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { packAndInstall } from "../../helpers/packed-package.js";
import { startServer } from "../server.js";

const here = dirname(fileURLToPath(import.meta.url));

/** @type {Awaited<ReturnType<typeof packAndInstall>> | undefined} */
let packed;
/** @type {Awaited<ReturnType<typeof startServer>> | undefined} */
let server;

test.beforeAll(async () => {
  packed = packAndInstall();
  const html = readFileSync(join(here, "index.html"), "utf-8");
  server = await startServer({
    packageDir: packed.packageDir,
    installDir: packed.installDir,
    extraRoutes: { "/": html, "/index.html": html },
  });
});

test.afterAll(async () => {
  if (server) await server.close();
  if (packed) packed.cleanup();
});

test("native import map executes route and returns expected itinerary", async ({ page }) => {
  if (!server) throw new Error("Native browser fixture was not initialized");
  await page.goto(`${server.base}/index.html`);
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

test("no Node globals leak into the browser context", async ({ page }) => {
  if (!server) throw new Error("Native browser fixture was not initialized");
  await page.goto(`${server.base}/index.html`);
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

test("request log contains no Node-only module requests", async ({ page }) => {
  if (!server) throw new Error("Native browser fixture was not initialized");
  await page.goto(`${server.base}/index.html`);
  await page.waitForFunction(
    () => /** @type {any} */ (window).__DONE__ === true,
    null,
    { timeout: 10000 },
  );

  const forbidden = ["csv-parse", "node-csv", "node:", "node_modules/csv-parse"];
  for (const req of server.requests) {
    for (const pattern of forbidden) {
      expect(req, `request "${req}" must not contain "${pattern}"`).not.toContain(pattern);
    }
  }

  const allowed = server.requests.filter(
    (r) => r === "/" || r === "/index.html" || r.startsWith("/package/") || r.startsWith("/decimal/"),
  );
  expect(allowed.length).toBe(server.requests.length);
});
