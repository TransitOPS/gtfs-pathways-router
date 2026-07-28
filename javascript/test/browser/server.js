import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, extname } from "node:path";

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
    if (pathname.startsWith("/package/")) {
      filePath = join(packageDir, pathname.slice("/package/".length));
    } else if (pathname.startsWith("/decimal/")) {
      filePath = join(decimalDir, pathname.slice("/decimal/".length));
    }

    if (filePath && existsSync(filePath)) {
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
