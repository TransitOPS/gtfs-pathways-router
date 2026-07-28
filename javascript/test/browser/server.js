import { createServer } from "node:http";
import { readFileSync, existsSync, realpathSync } from "node:fs";
import { join, extname, resolve, sep } from "node:path";

const MIME = {
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".html": "text/html",
  ".json": "application/json",
};

export function startServer({ packageDir, installDir, extraRoutes = {} }) {
  const requests = [];

  const decimalDir = join(installDir, "node_modules", "decimal.js");

  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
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

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        port,
        base: `http://127.0.0.1:${port}`,
        requests,
        close() {
          return new Promise((r) => server.close(r));
        },
      });
    });
  });
}
