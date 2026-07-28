#!/usr/bin/env node
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync, realpathSync } from "node:fs";
import { startServer } from "./server.js";
import { openBrowser } from "./open-browser.js";

/**
 * @param {string[]} argv
 * @returns {{ port: number, open: boolean }}
 */
export function parseArgs(argv) {
  let port = 0;
  let open = true;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--port") {
      i++;
      const raw = argv[i];
      const n = Number(raw);
      if (raw === undefined || !Number.isInteger(n) || n < 0 || n > 65535) {
        throw new Error("usage: --port <0-65535>");
      }
      port = n;
    } else if (arg === "--no-open") {
      open = false;
    } else {
      throw new Error(`usage: unknown option "${arg}"`);
    }
  }

  return { port, open };
}

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${/** @type {Error} */ (err).message}\n`);
    return 1;
  }

  const distPath =
    process.env.GTFS_DEMO_DIST ??
    fileURLToPath(new URL("../dist", import.meta.url));

  if (!existsSync(distPath)) {
    process.stderr.write(`error: missing bundle at ${distPath}\n`);
    return 1;
  }

  let handle;
  try {
    handle = await startServer({ root: distPath, port: args.port });
  } catch (err) {
    if (
      /** @type {NodeJS.ErrnoException} */ (err).code === "EADDRINUSE" &&
      args.port !== 0
    ) {
      process.stderr.write(`error: port ${args.port} is already in use\n`);
      return 1;
    }
    throw err;
  }

  const demoUrl = `${handle.url}/index.html`;
  process.stdout.write(`${demoUrl}\n`);

  if (args.open) {
    await openBrowser(demoUrl);
  }

  return new Promise((resolve) => {
    const shutdown = () => {
      handle.close().then(() => resolve(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  });
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
