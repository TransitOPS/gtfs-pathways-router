import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../../javascript");

export function packAndInstallRouter() {
  const suppliedTarball = process.env.PATHWAYS_ROUTER_RELEASE_TARBALL;
  const packDir =
    suppliedTarball === undefined
      ? mkdtempSync(join(tmpdir(), "gtfs-pack-"))
      : null;
  const installDir = mkdtempSync(join(tmpdir(), "gtfs-install-"));

  try {
    let tarballPath;
    if (suppliedTarball !== undefined) {
      if (!existsSync(suppliedTarball)) {
        throw new Error(`release tarball not found: ${suppliedTarball}`);
      }
      tarballPath = suppliedTarball;
    } else {
      if (packDir === null) throw new Error("pack directory was not created");
      execFileSync("npm", ["pack", "--pack-destination", packDir], {
        cwd: root,
        stdio: "pipe",
      });
      const tarballs = readdirSync(packDir).filter((f) => f.endsWith(".tgz"));
      if (tarballs.length !== 1) {
        throw new Error(`expected 1 tarball, found ${tarballs.length}`);
      }
      const tarball = tarballs[0];
      if (tarball === undefined) throw new Error("packed tarball disappeared");
      tarballPath = join(packDir, tarball);
    }

    if (tarballPath === undefined)
      throw new Error("tarball path was not resolved");
    const sha256 = createHash("sha256")
      .update(readFileSync(tarballPath))
      .digest("hex");
    const expectedSha256 = process.env.PATHWAYS_ROUTER_RELEASE_TARBALL_SHA256;
    if (expectedSha256 && sha256 !== expectedSha256) {
      throw new Error(
        `release tarball hash mismatch: got ${sha256}, expected ${expectedSha256}`,
      );
    }

    execFileSync(
      "npm",
      ["install", tarballPath, "--ignore-scripts", "--no-package-lock"],
      { cwd: installDir, stdio: "pipe" },
    );

    const packageDir = join(installDir, "node_modules", "gtfs-pathways-router");

    return {
      tarballPath,
      sha256,
      installDir,
      packageDir,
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
