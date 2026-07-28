import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export function packAndInstall() {
  const packDir = mkdtempSync(join(tmpdir(), "gtfs-pack-"));
  const installDir = mkdtempSync(join(tmpdir(), "gtfs-install-"));

  try {
    execFileSync("npm", ["pack", "--pack-destination", packDir], {
      cwd: root,
      stdio: "pipe",
    });

    const tarballs = readdirSync(packDir).filter((f) => f.endsWith(".tgz"));
    if (tarballs.length !== 1) {
      throw new Error(`expected 1 tarball, found ${tarballs.length}`);
    }

    const tarballPath = join(packDir, tarballs[0]);
    const sha256 = createHash("sha256")
      .update(readFileSync(tarballPath))
      .digest("hex");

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
        rmSync(packDir, { recursive: true, force: true });
        rmSync(installDir, { recursive: true, force: true });
      },
    };
  } catch (err) {
    rmSync(packDir, { recursive: true, force: true });
    rmSync(installDir, { recursive: true, force: true });
    throw err;
  }
}
