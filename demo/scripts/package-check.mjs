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
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(root, "..");
let failures = 0;

function check(label, fn) {
  try {
    fn();
    console.log(`  PASS ${label}`);
  } catch (e) {
    failures++;
    console.log(`  FAIL ${label}: ${e.message}`);
  }
}

function assertOk(cond, msg) {
  if (!cond) throw new Error(msg);
}

const packDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-"));
const routerPackDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-router-"));
const installDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-install-"));

try {
  execFileSync("npm", ["pack", "--pack-destination", packDir], {
    cwd: root,
    stdio: "pipe",
  });
  const tarballs = readdirSync(packDir).filter((f) => f.endsWith(".tgz"));
  if (tarballs.length !== 1)
    throw new Error(`expected 1 tarball, found ${tarballs.length}`);
  const tarballPath = join(packDir, tarballs[0]);

  console.log(`tarball: ${tarballs[0]}`);
  console.log(`node: ${process.version}`);
  console.log("");

  const membersOut = execFileSync("tar", ["-tzf", tarballPath], {
    encoding: "utf8",
    stdio: "pipe",
  });
  const members = membersOut
    .split("\n")
    .filter((l) => l.length > 0)
    .map((l) => l.replace(/^package\//, ""))
    .filter((l) => !l.endsWith("/"));

  console.log("contents:");

  check("only allowed members", () => {
    const allowed = (m) =>
      m === "package.json" ||
      m === "README.md" ||
      m === "LICENSE" ||
      m.startsWith("src/") ||
      m.startsWith("dist/");
    const bad = members.filter((m) => !allowed(m));
    assertOk(bad.length === 0, `unexpected: ${bad.join(", ")}`);
  });

  check("no forbidden directories", () => {
    const forbidden = members.filter(
      (m) =>
        m.startsWith("test/") ||
        m.startsWith("web/") ||
        m.startsWith("scripts/") ||
        m.startsWith("corpus/") ||
        m.includes("node_modules"),
    );
    assertOk(forbidden.length === 0, `found: ${forbidden.join(", ")}`);
  });

  check("bin has shebang and executable mode", () => {
    const binMember = members.find((m) => m === "src/cli.js");
    assertOk(binMember, "src/cli.js must be in tarball");
    const extractDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-bin-"));
    try {
      execFileSync("tar", ["-xzf", tarballPath, "package/src/cli.js"], {
        cwd: extractDir,
        stdio: "pipe",
      });
      const extracted = join(extractDir, "package", "src", "cli.js");
      const content = readFileSync(extracted, "utf8");
      assertOk(content.startsWith("#!/usr/bin/env node"), "missing shebang");
      const mode = statSync(extracted).mode & 0o777;
      assertOk(
        (mode & 0o111) === 0o111,
        `not executable: 0o${mode.toString(8)}`,
      );
    } finally {
      rmSync(extractDir, { recursive: true, force: true });
    }
  });

  console.log("");
  console.log("install and run:");

  execFileSync("npm", ["pack", "--pack-destination", routerPackDir], {
    cwd: join(repoRoot, "javascript"),
    stdio: "pipe",
  });
  const routerTarballs = readdirSync(routerPackDir).filter((f) =>
    f.endsWith(".tgz"),
  );
  assertOk(routerTarballs.length === 1, "expected 1 router tarball");
  const routerTarball = join(routerPackDir, routerTarballs[0]);

  execFileSync(
    "npm",
    ["install", routerTarball, "--ignore-scripts", "--no-package-lock"],
    {
      cwd: installDir,
      stdio: "pipe",
    },
  );
  execFileSync(
    "npm",
    ["install", tarballPath, "--ignore-scripts", "--no-package-lock"],
    {
      cwd: installDir,
      stdio: "pipe",
    },
  );

  await new Promise((resolve, reject) => {
    const child = spawn(
      "npx",
      ["--no-install", "gtfs-pathways-demo", "--no-open", "--port", "0"],
      { cwd: installDir, stdio: ["ignore", "pipe", "pipe"] },
    );

    let buf = "";
    let urlObserved = false;
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("timed out waiting for URL"));
    }, 15000);

    child.stdout.on("data", (chunk) => {
      buf += chunk.toString();
      const match = buf.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) {
        urlObserved = true;
        clearTimeout(timeout);
        check("npx prints loopback URL", () => {
          assertOk(
            match[0].startsWith("http://127.0.0.1:"),
            `bad URL: ${match[0]}`,
          );
        });
        child.kill("SIGTERM");
      }
    });

    child.on("exit", (code) => {
      clearTimeout(timeout);
      if (!urlObserved) {
        reject(
          new Error(`exited ${code} without loopback URL, stdout: ${buf}`),
        );
        return;
      }
      check("SIGTERM exits 0", () => {
        assertOk(code === 0, `exit code: ${code}`);
      });
      resolve();
    });

    child.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });

  console.log("");
  console.log("prepack:");

  check("pack without scripts omits dist/", () => {
    const distPath = join(root, "dist");
    const noDistDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-nodist-"));
    const hadDist = existsSync(distPath);
    let backup;
    if (hadDist) {
      backup = mkdtempSync(join(tmpdir(), "demo-pkgcheck-bak-"));
      execFileSync("cp", ["-R", distPath, join(backup, "dist")]);
      rmSync(distPath, { recursive: true, force: true });
    }
    try {
      execFileSync(
        "npm",
        ["pack", "--ignore-scripts", "--pack-destination", noDistDir],
        {
          cwd: root,
          stdio: "pipe",
        },
      );
      const t = readdirSync(noDistDir).filter((f) => f.endsWith(".tgz"));
      const out = execFileSync("tar", ["-tzf", join(noDistDir, t[0])], {
        encoding: "utf8",
        stdio: "pipe",
      });
      assertOk(
        !out.includes("dist/"),
        "tarball must not contain dist/ without prepack",
      );
    } finally {
      rmSync(noDistDir, { recursive: true, force: true });
      if (hadDist && backup) {
        execFileSync("cp", ["-R", join(backup, "dist"), distPath]);
        rmSync(backup, { recursive: true, force: true });
      }
    }
  });

  check("prepack regenerates dist/", () => {
    const distPath = join(root, "dist");
    const regenDir = mkdtempSync(join(tmpdir(), "demo-pkgcheck-regen-"));
    const hadDist = existsSync(distPath);
    let backup;
    if (hadDist) {
      backup = mkdtempSync(join(tmpdir(), "demo-pkgcheck-bak2-"));
      execFileSync("cp", ["-R", distPath, join(backup, "dist")]);
      rmSync(distPath, { recursive: true, force: true });
    }
    try {
      execFileSync("npm", ["pack", "--pack-destination", regenDir], {
        cwd: root,
        stdio: "pipe",
      });
      assertOk(existsSync(distPath), "dist/ must exist after prepack");
      assertOk(readdirSync(distPath).length > 0, "dist/ must not be empty");
    } finally {
      rmSync(regenDir, { recursive: true, force: true });
      if (hadDist && backup) {
        rmSync(distPath, { recursive: true, force: true });
        execFileSync("cp", ["-R", join(backup, "dist"), distPath]);
        rmSync(backup, { recursive: true, force: true });
      } else {
        rmSync(distPath, { recursive: true, force: true });
      }
    }
  });

  console.log("");
  if (failures > 0) {
    console.log(`RESULT: FAIL (${failures} failures)`);
    process.exit(1);
  } else {
    console.log("RESULT: PASS");
  }
} finally {
  rmSync(packDir, { recursive: true, force: true });
  rmSync(routerPackDir, { recursive: true, force: true });
  rmSync(installDir, { recursive: true, force: true });
}
