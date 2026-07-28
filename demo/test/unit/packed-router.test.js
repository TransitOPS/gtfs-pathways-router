import { test } from "node:test";
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { packAndInstallRouter } from "../helpers/packed-router.js";

test("packageDir contains package.json named gtfs-pathways-router", () => {
  const result = packAndInstallRouter();
  try {
    const pkg = JSON.parse(
      readFileSync(join(result.packageDir, "package.json"), "utf8"),
    );
    assert.strictEqual(pkg.name, "gtfs-pathways-router");
  } finally {
    result.cleanup();
  }
});

test("importing gtfs-pathways-router from installDir exposes load and build", () => {
  const result = packAndInstallRouter();
  try {
    const script = [
      "const mod = await import('gtfs-pathways-router');",
      "if (typeof mod.load !== 'function') process.exit(1);",
      "if (typeof mod.build !== 'function') process.exit(1);",
    ].join("\n");
    execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      cwd: result.installDir,
      stdio: "pipe",
    });
  } finally {
    result.cleanup();
  }
});

test("importing gtfs-pathways-router/src/feed.js from installDir rejects", () => {
  const result = packAndInstallRouter();
  try {
    assert.throws(() => {
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          "await import('gtfs-pathways-router/src/feed.js')",
        ],
        { cwd: result.installDir, stdio: "pipe" },
      );
    });
  } finally {
    result.cleanup();
  }
});

test("PATHWAYS_ROUTER_RELEASE_TARBALL pointing at nonexistent path throws and env is restored", () => {
  const original = process.env.PATHWAYS_ROUTER_RELEASE_TARBALL;
  process.env.PATHWAYS_ROUTER_RELEASE_TARBALL = "/nonexistent/tarball.tgz";
  try {
    assert.throws(
      () => packAndInstallRouter(),
      (err) => err.message.includes("release tarball not found"),
    );
  } finally {
    if (original === undefined) {
      delete process.env.PATHWAYS_ROUTER_RELEASE_TARBALL;
    } else {
      process.env.PATHWAYS_ROUTER_RELEASE_TARBALL = original;
    }
  }
  assert.strictEqual(process.env.PATHWAYS_ROUTER_RELEASE_TARBALL, original);
});

test("cleanup() removes both temp directories", () => {
  const result = packAndInstallRouter();
  const { installDir, tarballPath } = result;
  const packDir = join(tarballPath, "..");
  assert.ok(existsSync(installDir));
  assert.ok(existsSync(packDir));
  result.cleanup();
  assert.ok(!existsSync(installDir));
  assert.ok(!existsSync(packDir));
});
