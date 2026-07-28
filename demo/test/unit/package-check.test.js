import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const demoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const repoRoot = join(demoRoot, "..");

describe("package-check", () => {
  let packDir;
  let tarballPath;
  let members;

  before(() => {
    packDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-"));
    execFileSync("npm", ["pack", "--pack-destination", packDir], {
      cwd: demoRoot,
      stdio: "pipe",
    });
    const tarballs = readdirSync(packDir).filter((f) => f.endsWith(".tgz"));
    assert.equal(tarballs.length, 1);
    tarballPath = join(packDir, tarballs[0]);

    const out = execFileSync("tar", ["-tzf", tarballPath], {
      encoding: "utf8",
      stdio: "pipe",
    });
    members = out
      .split("\n")
      .filter((l) => l.length > 0)
      .map((l) => l.replace(/^package\//, ""))
      .filter((l) => !l.endsWith("/"));
  });

  after(() => {
    rmSync(packDir, { recursive: true, force: true });
  });

  it("tarball contains only allowlisted members", () => {
    const allowed = (m) =>
      m === "package.json" ||
      m === "README.md" ||
      m === "LICENSE" ||
      m.startsWith("src/") ||
      m.startsWith("dist/");
    const bad = members.filter((m) => !allowed(m));
    assert.deepEqual(bad, []);
  });

  it("tarball contains no test/, web/, scripts/, node_modules/, or corpus/ paths", () => {
    const forbidden = members.filter(
      (m) =>
        m.startsWith("test/") ||
        m.startsWith("web/") ||
        m.startsWith("scripts/") ||
        m.startsWith("corpus/") ||
        m.includes("node_modules"),
    );
    assert.deepEqual(forbidden, []);
  });

  it("bin member starts with shebang and has executable mode", () => {
    const binMember = members.find((m) => m === "src/cli.js");
    assert.ok(binMember, "src/cli.js must be in tarball");

    const extractDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-bin-"));
    try {
      execFileSync("tar", ["-xzf", tarballPath, "package/src/cli.js"], {
        cwd: extractDir,
        stdio: "pipe",
      });
      const extracted = join(extractDir, "package", "src", "cli.js");
      const content = readFileSync(extracted, "utf8");
      assert.ok(
        content.startsWith("#!/usr/bin/env node"),
        "cli.js must start with shebang",
      );
      const mode = statSync(extracted).mode & 0o777;
      assert.equal(mode & 0o111, 0o111, "cli.js must have executable bits");
    } finally {
      rmSync(extractDir, { recursive: true, force: true });
    }
  });

  it("installed tarball runs CLI to loopback URL and exits 0 on SIGTERM", async () => {
    const installDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-install-"));
    const routerPackDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-router-"));
    try {
      execFileSync("npm", ["pack", "--pack-destination", routerPackDir], {
        cwd: join(repoRoot, "javascript"),
        stdio: "pipe",
      });
      const routerTarballs = readdirSync(routerPackDir).filter((f) =>
        f.endsWith(".tgz"),
      );
      assert.equal(routerTarballs.length, 1);
      const routerTarball = join(routerPackDir, routerTarballs[0]);

      execFileSync(
        "npm",
        ["install", routerTarball, "--ignore-scripts", "--no-package-lock"],
        { cwd: installDir, stdio: "pipe" },
      );
      execFileSync(
        "npm",
        ["install", tarballPath, "--ignore-scripts", "--no-package-lock"],
        { cwd: installDir, stdio: "pipe" },
      );

      const child = spawn(
        "npx",
        ["--no-install", "gtfs-pathways-demo", "--no-open", "--port", "0"],
        { cwd: installDir, stdio: ["ignore", "pipe", "pipe"] },
      );

      const url = await new Promise((resolve, reject) => {
        let buf = "";
        const timeout = setTimeout(() => {
          child.kill("SIGKILL");
          reject(new Error("timed out waiting for URL"));
        }, 15000);
        child.stdout.on("data", (chunk) => {
          buf += chunk.toString();
          const match = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
          if (match) {
            clearTimeout(timeout);
            resolve(match[0]);
          }
        });
        child.on("error", (err) => {
          clearTimeout(timeout);
          reject(err);
        });
        child.on("exit", (code) => {
          clearTimeout(timeout);
          if (!buf.includes("http://127.0.0.1:")) {
            reject(new Error(`exited ${code} without URL, stdout: ${buf}`));
          }
        });
      });

      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);

      const exitCode = await new Promise((resolve) => {
        child.on("exit", (code) => resolve(code));
        child.kill("SIGTERM");
      });
      assert.equal(exitCode, 0);
    } finally {
      rmSync(installDir, { recursive: true, force: true });
      rmSync(routerPackDir, { recursive: true, force: true });
    }
  });

  it("npm pack --ignore-scripts without dist/ produces tarball missing bundle", () => {
    const distPath = join(demoRoot, "dist");
    const hadDist = existsSync(distPath);
    let distBackup;
    if (hadDist) {
      distBackup = mkdtempSync(join(tmpdir(), "demo-pkgcheck-distbak-"));
      execFileSync("cp", ["-R", distPath, join(distBackup, "dist")]);
      rmSync(distPath, { recursive: true, force: true });
    }
    const noDistPackDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-nodist-"));
    try {
      execFileSync(
        "npm",
        ["pack", "--ignore-scripts", "--pack-destination", noDistPackDir],
        {
          cwd: demoRoot,
          stdio: "pipe",
        },
      );
      const tarballs = readdirSync(noDistPackDir).filter((f) =>
        f.endsWith(".tgz"),
      );
      assert.equal(tarballs.length, 1);
      const out = execFileSync(
        "tar",
        ["-tzf", join(noDistPackDir, tarballs[0])],
        {
          encoding: "utf8",
          stdio: "pipe",
        },
      );
      const noDistMembers = out.split("\n").filter((l) => l.includes("dist/"));
      assert.equal(
        noDistMembers.length,
        0,
        "tarball must not contain dist/ when packed without prepack",
      );
    } finally {
      rmSync(noDistPackDir, { recursive: true, force: true });
      if (hadDist && distBackup) {
        execFileSync("cp", ["-R", join(distBackup, "dist"), distPath]);
        rmSync(distBackup, { recursive: true, force: true });
      }
    }
  });

  it("prepack regenerates dist/", () => {
    const distPath = join(demoRoot, "dist");
    const hadDist = existsSync(distPath);
    let distBackup;
    if (hadDist) {
      distBackup = mkdtempSync(join(tmpdir(), "demo-pkgcheck-distbak2-"));
      execFileSync("cp", ["-R", distPath, join(distBackup, "dist")]);
      rmSync(distPath, { recursive: true, force: true });
    }
    const regenPackDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-regen-"));
    try {
      execFileSync("npm", ["pack", "--pack-destination", regenPackDir], {
        cwd: demoRoot,
        stdio: "pipe",
      });
      assert.ok(existsSync(distPath), "dist/ must be regenerated by prepack");
      assert.ok(
        readdirSync(distPath).length > 0,
        "dist/ must contain files after prepack",
      );
    } finally {
      rmSync(regenPackDir, { recursive: true, force: true });
      if (hadDist && distBackup) {
        rmSync(distPath, { recursive: true, force: true });
        execFileSync("cp", ["-R", join(distBackup, "dist"), distPath]);
        rmSync(distBackup, { recursive: true, force: true });
      } else {
        rmSync(distPath, { recursive: true, force: true });
      }
    }
  });

  it("root README.md language table has a demo/ consumer row", () => {
    const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
    const lines = readme.split("\n");
    const tableStart = lines.findIndex((l) => l.startsWith("| Language"));
    assert.ok(tableStart >= 0, "language table must exist");

    const tableLines = [];
    for (let i = tableStart; i < lines.length; i++) {
      if (lines[i].startsWith("|")) tableLines.push(lines[i]);
      else break;
    }

    const demoRow = tableLines.find((l) => l.toLowerCase().includes("demo"));
    assert.ok(demoRow, "table must contain a demo row");
    assert.ok(
      demoRow.toLowerCase().includes("consumer") ||
        demoRow.toLowerCase().includes("package runner") ||
        demoRow.toLowerCase().includes("local demo"),
      "demo row must mark it as a consumer",
    );
  });
});
