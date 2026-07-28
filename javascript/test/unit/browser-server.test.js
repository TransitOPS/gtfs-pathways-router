import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startServer } from "../browser/server.js";

/** @type {string[]} */
const temporaryDirectories = [];
/** @type {Array<Awaited<ReturnType<typeof startServer>>>} */
const servers = [];

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop();
    if (server) await server.close();
  }
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop();
    if (directory) rmSync(directory, { recursive: true, force: true });
  }
});

describe("browser fixture server containment", () => {
  it("rejects traversal and symlink escapes from an allowed root", async () => {
    const directory = mkdtempSync(join(tmpdir(), "gtfs-browser-server-"));
    temporaryDirectories.push(directory);
    const packageDir = join(directory, "package");
    const installDir = join(directory, "install");
    mkdirSync(packageDir, { recursive: true });
    mkdirSync(join(installDir, "node_modules", "decimal.js"), { recursive: true });
    writeFileSync(join(packageDir, "index.js"), "export {};");
    writeFileSync(join(directory, "secret.txt"), "secret");
    symlinkSync(join(directory, "secret.txt"), join(packageDir, "escape.txt"));

    const server = await startServer({ packageDir, installDir });
    servers.push(server);

    const valid = await fetch(`${server.base}/package/index.js`);
    assert.equal(valid.status, 200);

    const traversal = await fetch(`${server.base}/package/%2e%2e/secret.txt`);
    assert.equal(traversal.status, 404);

    const symlink = await fetch(`${server.base}/package/escape.txt`);
    assert.equal(symlink.status, 404);
  });
});
