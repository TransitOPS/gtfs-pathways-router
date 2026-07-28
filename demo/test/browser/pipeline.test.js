import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { packAndInstallRouter } from "../helpers/packed-router.js";
import { makeGtfsZip, makeZip } from "../helpers/make-zip.js";
import { build } from "../../build.js";
import { startServer } from "../../src/server.js";

const DEMO_ROOT = resolve(import.meta.dirname, "../..");
let packed;
let server;
let baseUrl;
let testRoot;
let fixtureDir;
let fixturePath;
let largeFixturePath;
let corruptFixturePath;

test.beforeAll(async () => {
  packed = packAndInstallRouter();
  testRoot = mkdtempSync(join(tmpdir(), "pw-demo-"));
  cpSync(join(DEMO_ROOT, "web"), join(testRoot, "web"), { recursive: true });

  execFileSync(
    "npm",
    [
      "install",
      "--no-save",
      "--ignore-scripts",
      "--no-package-lock",
      packed.tarballPath,
    ],
    { cwd: testRoot, stdio: "pipe" },
  );

  const distDir = join(testRoot, "dist");
  await build({ outdir: distDir, webDir: join(testRoot, "web") });

  server = await startServer({ root: distDir });
  baseUrl = server.url;

  fixtureDir = mkdtempSync(join(tmpdir(), "pw-fixture-"));

  const blob = await makeZip([
    {
      name: "stops.txt",
      data: "stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station\nSTATION,Test Station,40.0,-75.0,1,\nENTRANCE,North Entrance,40.0,-75.0,2,STATION\nPLATFORM_A,Platform A,40.0,-75.0,0,STATION\nBOARDING_A,Platform A Boarding,40.0,-75.0,4,PLATFORM_A\nPLATFORM_B,Platform B,40.0,-75.0,0,STATION\n",
      method: 8,
    },
    {
      name: "pathways.txt",
      data: "pathway_id,from_stop_id,to_stop_id,pathway_mode,is_bidirectional,traversal_time,length\nTO_BOARDING,ENTRANCE,BOARDING_A,1,1,30,40\n",
      method: 8,
    },
    {
      name: "levels.txt",
      data: "level_id,level_index,level_name\n",
      method: 8,
    },
  ]);
  fixturePath = join(fixtureDir, "station.zip");
  writeFileSync(fixturePath, Buffer.from(await blob.arrayBuffer()));

  const largeBlob = await makeGtfsZip("boundaries");
  largeFixturePath = join(fixtureDir, "boundaries.zip");
  writeFileSync(largeFixturePath, Buffer.from(await largeBlob.arrayBuffer()));

  const corruptBlob = await makeZip([
    {
      name: "stops.txt",
      data: "stop_id,stop_name\nS1,Stop One\n",
      method: 8,
      crcOverride: 0xdeadbeef,
    },
    {
      name: "pathways.txt",
      data: "pathway_id,from_stop_id,to_stop_id,pathway_mode\nP1,S1,S2,1\n",
      method: 8,
      crcOverride: 0xdeadbeef,
    },
  ]);
  corruptFixturePath = join(fixtureDir, "corrupt.zip");
  writeFileSync(
    corruptFixturePath,
    Buffer.from(await corruptBlob.arrayBuffer()),
  );
});

test.afterAll(async () => {
  if (server) await server.close();
  if (packed) packed.cleanup();
  if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true });
  if (testRoot) rmSync(testRoot, { recursive: true, force: true });
});

test("file-input load renders confirmation panel", async ({ page }) => {
  await page.goto(`${baseUrl}/index.html`);
  await page.setInputFiles("#feed-file", fixturePath);
  await expect(page.locator("#panel .panel")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#feed-context")).toBeVisible();
  await expect(page.locator(".members tbody tr")).toHaveCount(3);
  await expect(page.getByRole("tab", { name: "Stations" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel", { name: "Stations" })).toBeVisible();
  await expect(page.locator(".stations tbody tr")).toHaveCount(1);
  await expect(page.locator(".stations")).toContainText("Test Station");
  await page.getByRole("tab", { name: "Diagnostics" }).click();
  await expect(
    page.getByRole("tabpanel", { name: "Diagnostics" }),
  ).toBeVisible();
  await expect(page.locator(".panel-diag")).toBeVisible();
  await expect(page.locator(".diagnostic-counts")).toContainText("1 clean");
  await page.getByRole("tab", { name: "Diagnostics" }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Stats" })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Stats" })).toBeVisible();

  await page.getByRole("tab", { name: "Stations" }).click();
  await page.getByRole("link", { name: "Test Station" }).click();
  await expect(page.locator(".station-detail")).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".station-route-group")).toContainText(
    "North Entrance",
  );
  await expect(page.locator(".routes")).toContainText("Platform A");
  await expect(page.locator(".routes")).toContainText("Reachable");
  await expect(page.locator(".routes")).toContainText("No path");
  await expect(page.getByText("1 instructions")).toBeVisible();

  await page.getByRole("button", { name: "Reset feed" }).click();
  await expect(page.locator("#picker")).toBeVisible();
  await expect(page.locator("#panel .panel")).toHaveCount(0);
});

test("drag-and-drop load renders confirmation panel", async ({ page }) => {
  await page.goto(`${baseUrl}/index.html`);

  const fileBuffer = await import("node:fs").then((fs) =>
    fs.readFileSync(fixturePath),
  );
  const base64 = fileBuffer.toString("base64");

  await page.evaluate(
    ([b64, name]) => {
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const file = new File([bytes], name, { type: "application/zip" });
      const dt = new DataTransfer();
      dt.items.add(file);
      const target = document.getElementById("drop-target");
      const event = new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      });
      target.dispatchEvent(event);
    },
    [base64, "station.zip"],
  );

  await expect(page.locator("#panel .panel")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#feed-context")).toBeVisible();
  await expect(page.locator(".members tbody tr")).toHaveCount(3);
});

test("request allowlist", async ({ page }) => {
  const requests = [];
  page.on("request", (req) => requests.push(req));

  await page.goto(`${baseUrl}/index.html`);
  await page.setInputFiles("#feed-file", fixturePath);
  await expect(page.locator("#panel .panel")).toBeVisible({ timeout: 15000 });

  const allowedPaths = new Set([
    "/",
    "/index.html",
    "/styles.css",
    "/main.js",
    "/worker.js",
    "/favicon.ico",
  ]);
  const origin = new URL(baseUrl).origin;

  const appRequests = requests.filter((req) => !req.url().startsWith("blob:"));

  expect(appRequests.length).toBeGreaterThan(0);
  for (const req of appRequests) {
    const url = new URL(req.url());
    expect(url.origin).toBe(origin);
    expect(allowedPaths.has(url.pathname)).toBe(true);
    expect(req.method()).toBe("GET");
  }
});

test("long-task budget", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Long Tasks API is Chromium-only");

  await page.goto(`${baseUrl}/index.html`);

  await page.evaluate(() => {
    window.__longTasks = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        window.__longTasks.push(entry.duration);
      }
    });
    observer.observe({ type: "longtask", buffered: true });
  });

  await page.setInputFiles("#feed-file", largeFixturePath);
  await expect(page.locator("#panel .panel")).toBeVisible({ timeout: 15000 });

  const longTasks = await page.evaluate(() => window.__longTasks);
  for (const duration of longTasks) {
    expect(duration).toBeLessThanOrEqual(200);
  }
});

test("cancel during ingestion returns to empty state", async ({ page }) => {
  await page.goto(`${baseUrl}/index.html`);

  const bigStops = ["stop_id,stop_name,stop_lat,stop_lon"];
  const bigPathways = ["pathway_id,from_stop_id,to_stop_id,pathway_mode"];
  for (let i = 0; i < 5000; i++) {
    bigStops.push(`S${i},Stop ${i},40.7128,-74.006`);
  }
  for (let i = 0; i < 4999; i++) {
    bigPathways.push(`P${i},S${i},S${i + 1},1`);
  }

  const bigBlob = await makeZip([
    { name: "stops.txt", data: bigStops.join("\n"), method: 8 },
    { name: "pathways.txt", data: bigPathways.join("\n"), method: 8 },
  ]);
  const tmpDir2 = mkdtempSync(join(tmpdir(), "pw-cancel-"));
  const bigPath = join(tmpDir2, "big.zip");
  writeFileSync(bigPath, Buffer.from(await bigBlob.arrayBuffer()));

  try {
    await page.setInputFiles("#feed-file", bigPath);

    const cancelBtn = page.locator("#state .btn-secondary");
    await cancelBtn.waitFor({ state: "visible", timeout: 5000 });
    await page.evaluate(() => {
      const btn = document.querySelector("#state .btn-secondary");
      if (btn) btn.click();
    });

    await expect(page.locator("#state .loading")).toBeHidden({
      timeout: 10000,
    });
    await expect(page.locator("#panel .panel")).not.toBeVisible();
    await expect(page.locator("#choose-feed")).toBeEnabled();
    await expect(page.locator("#drop-target")).toHaveAttribute(
      "aria-disabled",
      "false",
    );
  } finally {
    rmSync(tmpDir2, { recursive: true, force: true });
  }
});

test("error state and retry", async ({ page }) => {
  await page.goto(`${baseUrl}/index.html`);
  await page.setInputFiles("#feed-file", corruptFixturePath);

  await expect(page.locator("#state .problem")).toBeVisible({ timeout: 15000 });
  await expect(page.locator(".problem-title")).toHaveText("Load failed");
  await expect(page.locator("#choose-feed")).toBeEnabled();
  await expect(page.locator("#drop-target")).toHaveAttribute(
    "aria-disabled",
    "false",
  );

  const stateText = await page.locator("#state").textContent();
  expect(stateText).not.toContain("    at ");

  await page.setInputFiles("#feed-file", fixturePath);
  await expect(page.locator("#panel .panel")).toBeVisible({ timeout: 15000 });
  await expect(page.locator("#feed-context")).toBeVisible();
});

test("the masthead carries the feed identity and keeps it when a station opens", async ({
  page,
}) => {
  await page.goto(`${baseUrl}/index.html`);
  await expect(page.locator("#feed-context")).toBeHidden();

  await page.setInputFiles("#feed-file", fixturePath);
  await expect(page.locator("#panel .panel")).toBeVisible({ timeout: 15000 });

  await expect(page.locator("#feed-context-name")).toHaveText("station.zip");
  await expect(page.locator("#reset-feed")).toBeVisible();
  await expect(page.locator("#panel #reset-feed")).toHaveCount(0);

  await page.locator(".station-link").first().click();
  await expect(page.locator(".station-detail")).toBeVisible({ timeout: 15000 });

  await expect(page.locator("#feed-context-name")).toHaveText("station.zip");
});

test("resetting from the masthead returns to the picker and clears the feed", async ({
  page,
}) => {
  await page.goto(`${baseUrl}/index.html`);
  await page.setInputFiles("#feed-file", fixturePath);
  await expect(page.locator("#panel .panel")).toBeVisible({ timeout: 15000 });

  await page.locator("#reset-feed").click();

  await expect(page.locator("#feed-context")).toBeHidden();
  await expect(page.locator("#picker")).toBeVisible();
  await expect(page.locator("#panel .panel")).toHaveCount(0);
});

test("focus lands on the selected tab once the panel arrives", async ({
  page,
}) => {
  await page.goto(`${baseUrl}/index.html`);
  await page.setInputFiles("#feed-file", fixturePath);
  await expect(page.locator("#panel .panel")).toBeVisible({ timeout: 15000 });

  await expect(page.locator("#stations-tab")).toBeFocused();
});
