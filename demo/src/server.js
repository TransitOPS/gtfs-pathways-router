import { createServer } from "node:http";
import { resolve, sep, extname } from "node:path";
import { realpathSync, statSync, readFileSync } from "node:fs";

/** @type {Record<string, string>} */
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; worker-src 'self'; connect-src 'none'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

/**
 * @param {{ root: string, port?: number, host?: string }} options
 * @returns {Promise<{ port: number, url: string, close: () => Promise<void> }>}
 */
export function startServer(options) {
  const root = resolve(options.root);
  const port = options.port ?? 0;
  const host = options.host ?? "127.0.0.1";

  const server = createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      res.end();
      return;
    }

    const rawPath = new URL(req.url ?? "/", "http://localhost").pathname;

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end("Bad Request");
      return;
    }

    const candidate = resolve(root, "." + decodedPath);
    if (!candidate.startsWith(`${root}${sep}`)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    let realRoot;
    let realCandidate;
    try {
      realRoot = realpathSync(root);
      realCandidate = realpathSync(candidate);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    if (!realCandidate.startsWith(`${realRoot}${sep}`)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    let stat;
    try {
      stat = statSync(realCandidate);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    if (stat.isDirectory()) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
      return;
    }

    const ext = extname(realCandidate).toLowerCase();
    const contentType = MIME[ext] || "application/octet-stream";
    const headers = { "Content-Type": contentType, ...SECURITY_HEADERS };

    if (req.method === "HEAD") {
      res.writeHead(200, headers);
      res.end();
      return;
    }

    try {
      const body = readFileSync(realCandidate);
      res.writeHead(200, headers);
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not Found");
    }
  });

  return new Promise((resolvePromise, rejectPromise) => {
    server.on("error", rejectPromise);
    server.listen(port, host, () => {
      const addr = /** @type {import("node:net").AddressInfo} */ (
        server.address()
      );
      const url = `http://${addr.address}:${addr.port}`;
      resolvePromise({
        port: addr.port,
        url,
        close() {
          return new Promise((res) => {
            server.close(() => res());
          });
        },
      });
    });
  });
}
