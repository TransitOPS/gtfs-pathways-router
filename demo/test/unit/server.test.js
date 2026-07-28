import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  symlinkSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir, networkInterfaces } from "node:os";
import { startServer } from "../../src/server.js";

/** @type {Awaited<ReturnType<typeof startServer>> | undefined} */
let server;
/** @type {string | undefined} */
let root;
/** @type {string | undefined} */
let outsideDir;
/** @type {string} */
let baseUrl;

before(async () => {
  outsideDir = mkdtempSync(join(tmpdir(), "server-outside-"));
  writeFileSync(join(outsideDir, "secret.txt"), "top secret");

  root = mkdtempSync(join(tmpdir(), "server-root-"));
  writeFileSync(join(root, "index.html"), "<html></html>");
  writeFileSync(join(root, "app.js"), "console.log(1)");
  writeFileSync(join(root, "style.css"), "body{}");
  writeFileSync(join(root, "data.unknown"), "bytes");
  mkdirSync(join(root, "subdir"));
  symlinkSync(join(outsideDir, "secret.txt"), join(root, "link.txt"));

  server = await startServer({ root });
  baseUrl = server.url;
});

after(async () => {
  if (server) await server.close();
  if (root) rmSync(root, { recursive: true, force: true });
  if (outsideDir) rmSync(outsideDir, { recursive: true, force: true });
});

test("binds to 127.0.0.1 only", async () => {
  const url = new URL(baseUrl);
  assert.equal(url.hostname, "127.0.0.1");

  const ifaces = networkInterfaces();
  let nonLoopback = null;
  for (const addrs of Object.values(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === "IPv4" && !addr.internal) {
        nonLoopback = addr.address;
        break;
      }
    }
    if (nonLoopback) break;
  }

  if (nonLoopback) {
    const res = await fetch(
      `http://${nonLoopback}:${url.port}/index.html`,
    ).catch(() => null);
    assert.equal(res, null);
  }
});

test("path traversal attempts return 404", async () => {
  const paths = [
    "/../secret.txt",
    "/%2e%2e/secret.txt",
    "/..%2fsecret.txt",
    "/%2e%2e%2fsecret.txt",
    "/..\\secret.txt",
    "/C:/secret.txt",
  ];
  for (const p of paths) {
    const res = await fetch(`${baseUrl}${p}`);
    assert.equal(res.status, 404, `expected 404 for ${p}`);
  }
});

test("symlink escaping root returns 404", async () => {
  const res = await fetch(`${baseUrl}/link.txt`);
  assert.equal(res.status, 404);
});

test("malformed percent-encoding returns 400 without throwing", async () => {
  const res = await fetch(`${baseUrl}/%zz`);
  assert.equal(res.status, 400);
});

test("directory path returns 404", async () => {
  const res = await fetch(`${baseUrl}/subdir`);
  assert.equal(res.status, 404);
});

test("disallowed methods return 405 with Allow header", async () => {
  for (const method of ["POST", "PUT", "DELETE"]) {
    const res = await fetch(`${baseUrl}/index.html`, { method });
    assert.equal(res.status, 405, `expected 405 for ${method}`);
    assert.equal(res.headers.get("allow"), "GET, HEAD");
  }
});

test("200 response carries security headers", async () => {
  const res = await fetch(`${baseUrl}/index.html`);
  assert.equal(res.status, 200);
  const csp = res.headers.get("content-security-policy");
  assert.ok(csp !== null, "CSP header must be present");
  assert.ok(
    csp.includes("connect-src 'none'"),
    "CSP must contain connect-src 'none'",
  );
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
});

test("MIME types map correctly", async () => {
  const cases = [
    ["/index.html", "text/html; charset=utf-8"],
    ["/app.js", "text/javascript; charset=utf-8"],
    ["/style.css", "text/css; charset=utf-8"],
    ["/data.unknown", "application/octet-stream"],
  ];
  for (const [path, expected] of cases) {
    const res = await fetch(`${baseUrl}${path}`);
    assert.equal(res.status, 200, `expected 200 for ${path}`);
    assert.equal(
      res.headers.get("content-type"),
      expected,
      `content-type for ${path}`,
    );
  }
});

test("HEAD returns same status and headers with empty body", async () => {
  const getRes = await fetch(`${baseUrl}/index.html`);
  const headRes = await fetch(`${baseUrl}/index.html`, { method: "HEAD" });

  assert.equal(headRes.status, getRes.status);
  assert.equal(
    headRes.headers.get("content-type"),
    getRes.headers.get("content-type"),
  );
  assert.equal(
    headRes.headers.get("content-security-policy"),
    getRes.headers.get("content-security-policy"),
  );
  const body = await headRes.text();
  assert.equal(body.length, 0);
});
