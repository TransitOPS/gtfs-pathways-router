import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function packAndInstall() {
  const suppliedTarball = process.env.PATHWAYS_ROUTER_RELEASE_TARBALL;
  const packDir = suppliedTarball ? null : mkdtempSync(join(tmpdir(), "gtfs-pack-"));
  const installDir = mkdtempSync(join(tmpdir(), "gtfs-install-"));

  try {
    /** @type {string} */
    let tarballPath;
    if (suppliedTarball) {
      if (!existsSync(suppliedTarball)) {
        throw new Error(`release tarball not found: ${suppliedTarball}`);
      }
      tarballPath = suppliedTarball;
    } else {
      execFileSync("npm", ["pack", "--pack-destination", /** @type {string} */ (packDir)], {
        cwd: root,
        stdio: "pipe",
      });
      const tarballs = readdirSync(/** @type {string} */ (packDir))
        .filter((f) => f.endsWith(".tgz"));
      if (tarballs.length !== 1) {
        throw new Error(`expected 1 tarball, found ${tarballs.length}`);
      }
      const tarball = tarballs[0];
      if (tarball === undefined) throw new Error("packed tarball disappeared");
      tarballPath = join(/** @type {string} */ (packDir), tarball);
    }

    const sha256 = createHash("sha256")
      .update(readFileSync(tarballPath))
      .digest("hex");
    const expectedSha256 = process.env.PATHWAYS_ROUTER_RELEASE_TARBALL_SHA256;
    if (expectedSha256 && sha256 !== expectedSha256) {
      throw new Error(`release tarball hash mismatch: got ${sha256}, expected ${expectedSha256}`);
    }

    execFileSync(
      "npm",
      ["install", tarballPath, "--ignore-scripts", "--no-package-lock"],
      { cwd: installDir, stdio: "pipe" },
    );

    const pkgDir = join(installDir, "node_modules", "gtfs-pathways-router");

    return {
      tarballPath,
      sha256,
      installDir,
      packageDir: pkgDir,
      cleanup() {
        if (packDir !== null) rmSync(packDir, { recursive: true, force: true });
        rmSync(installDir, { recursive: true, force: true });
      },
    };
  } catch (err) {
    if (packDir !== null) rmSync(packDir, { recursive: true, force: true });
    rmSync(installDir, { recursive: true, force: true });
    throw err;
  }
}
