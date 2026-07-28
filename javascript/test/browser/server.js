import { createServer } from "node:http";
import { readFileSync, existsSync, realpathSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";

/** @type {Record<string, string>} */
const MIME = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".html": "text/html",
  ".json": "application/json",
};

/**
 * @typedef {{
 *   port: number,
 *   base: string,
 *   requests: string[],
 *   close: () => Promise<void>,
 * }} TestServer
 */

/**
 * @param {{
 *   packageDir: string,
 *   installDir: string,
 *   extraRoutes?: Record<string, string>,
 * }} options
 * @returns {Promise<TestServer>}
 */
export function startServer({ packageDir, installDir, extraRoutes = {} }) {
  /** @type {string[]} */
  const requests = [];

  const decimalDir = join(installDir, "node_modules", "decimal.js");

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const pathname = url.pathname;
    requests.push(pathname);

    if (extraRoutes[pathname]) {
      const body = extraRoutes[pathname];
      const ext = extname(pathname);
      const contentType = ext === ".html" || pathname === "/" ? "text/html" : MIME[ext] || "text/javascript";
      res.writeHead(200, { "Content-Type": contentType });
      res.end(body);
      return;
    }

    let filePath = null;
    let allowedRoot = null;
    let relativePath = null;
    if (pathname.startsWith("/package/")) {
      allowedRoot = resolve(packageDir);
      relativePath = pathname.slice("/package/".length);
    } else if (pathname.startsWith("/decimal/")) {
      allowedRoot = resolve(decimalDir);
      relativePath = pathname.slice("/decimal/".length);
    }

    if (allowedRoot !== null && relativePath !== null) {
      try {
        relativePath = decodeURIComponent(relativePath);
      } catch {
        res.writeHead(400, { "Content-Type": "text/plain" });
        res.end("Bad Request");
        return;
      }
      const candidate = resolve(allowedRoot, relativePath);
      if (candidate.startsWith(`${allowedRoot}${sep}`)) {
        filePath = candidate;
      }
    }

    if (filePath && existsSync(filePath)) {
      const realRoot = realpathSync(/** @type {string} */ (allowedRoot));
      const realFile = realpathSync(filePath);
      if (!realFile.startsWith(`${realRoot}${sep}`)) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
        return;
      }
      const ext = extname(filePath);
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      res.end(readFileSync(filePath));
    } else {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    }
  });

  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        throw new Error("Browser test server did not bind to a TCP address");
      }
      const { port } = address;
      resolvePromise({
        port,
        base: `http://127.0.0.1:${port}`,
        requests,
        close() {
          return new Promise((resolveClose, rejectClose) => {
            server.close((error) => {
              if (error) rejectClose(error);
              else resolveClose();
            });
          });
        },
      });
    });
  });
}
