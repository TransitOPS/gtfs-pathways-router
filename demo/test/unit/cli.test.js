import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { startServer } from "../../src/server.js";
import { parseArgs } from "../../src/cli.js";

const CLI_PATH = fileURLToPath(new URL("../../src/cli.js", import.meta.url));

test("parseArgs([]) yields defaults", () => {
  assert.deepEqual(parseArgs([]), { port: 0, open: true });
});

test("parseArgs with --port and --no-open", () => {
  assert.deepEqual(parseArgs(["--port", "8080", "--no-open"]), {
    port: 8080,
    open: false,
  });
});

test("parseArgs rejects non-integer port", () => {
  assert.throws(() => parseArgs(["--port", "abc"]), /usage/i);
});

test("parseArgs rejects negative port", () => {
  assert.throws(() => parseArgs(["--port", "-1"]), /usage/i);
});

test("parseArgs rejects port above 65535", () => {
  assert.throws(() => parseArgs(["--port", "65536"]), /usage/i);
});

test("parseArgs rejects unknown flag", () => {
  assert.throws(() => parseArgs(["--unknown"]), /usage/i);
});

test("CLI prints URL and exits 0 on SIGTERM", async () => {
  const dist = mkdtempSync(join(tmpdir(), "cli-dist-"));
  writeFileSync(join(dist, "index.html"), "<html></html>");

  const cwd = resolve(CLI_PATH, "../..");
  const child = spawn(
    process.execPath,
    [CLI_PATH, "--no-open", "--port", "0"],
    { cwd, env: { ...process.env, GTFS_DEMO_DIST: dist } },
  );

  let stdout = "";
  child.stdout.on("data", (d) => {
    stdout += d;
  });

  await new Promise((resolveWait, rejectWait) => {
    const timer = setTimeout(
      () => rejectWait(new Error("timeout waiting for URL")),
      10000,
    );
    timer.unref();
    child.stdout.on("data", (d) => {
      if (d.toString().includes("http://127.0.0.1:")) {
        resolveWait(undefined);
      }
    });
    child.on("error", rejectWait);
  });

  assert.match(stdout, /http:\/\/127\.0\.0\.1:\d+\/index\.html/);

  child.kill("SIGTERM");

  const code = await new Promise((res) => {
    child.on("exit", (c) => res(c));
  });
  assert.equal(code, 0);

  rmSync(dist, { recursive: true, force: true });
});

test("CLI exits non-zero when port is already bound", async () => {
  const dist = mkdtempSync(join(tmpdir(), "cli-dist-"));
  writeFileSync(join(dist, "index.html"), "<html></html>");

  const blocker = await startServer({ root: dist, port: 0 });
  const blockedPort = blocker.port;

  const cwd = resolve(CLI_PATH, "../..");
  const child = spawn(
    process.execPath,
    [CLI_PATH, "--no-open", "--port", String(blockedPort)],
    { cwd, env: { ...process.env, GTFS_DEMO_DIST: dist } },
  );

  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d;
  });

  const code = await new Promise((res) => {
    child.on("exit", (c) => res(c));
  });

  assert.notEqual(code, 0);
  assert.ok(
    stderr.includes(String(blockedPort)),
    `stderr should mention port ${blockedPort}`,
  );

  await blocker.close();
  rmSync(dist, { recursive: true, force: true });
});

test("CLI exits 1 when dist/ is absent", async () => {
  const cwd = resolve(CLI_PATH, "../..");
  const child = spawn(process.execPath, [CLI_PATH, "--no-open"], {
    cwd,
    env: {
      ...process.env,
      GTFS_DEMO_DIST: join(tmpdir(), "nonexistent-dist-dir"),
    },
  });

  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d;
  });

  const code = await new Promise((res) => {
    child.on("exit", (c) => res(c));
  });

  assert.equal(code, 1);
  assert.ok(
    stderr.includes("dist"),
    "stderr should name the missing bundle directory",
  );
});
