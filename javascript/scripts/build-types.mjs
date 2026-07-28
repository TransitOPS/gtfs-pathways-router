import { rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const typesDir = join(root, "types");
const PUBLIC_SURFACE_ERROR =
  /^src\/(?:index|node|api|errors|preferences|node-csv)\.js\(/;

rmSync(typesDir, { recursive: true, force: true });

const result = spawnSync("npx", ["tsc", "-p", "tsconfig.types.json", "--pretty", "false"], {
  cwd: root,
  encoding: "utf8",
  stdio: "pipe",
});
const compilerOutput = `${result.stdout ?? ""}${result.stderr ?? ""}`;

if (result.error) {
  throw result.error;
}
if (result.signal !== null) {
  throw new Error(`tsc terminated by ${result.signal}`);
}
if (result.status !== 0) {
  const publicErrors = compilerOutput
    .split(/\r?\n/)
    .filter((line) => PUBLIC_SURFACE_ERROR.test(line));
  if (publicErrors.length > 0) {
    process.stderr.write(`${publicErrors.join("\n")}\n`);
    throw new Error("tsc reported errors in the public declaration surface");
  }
  process.stderr.write("tsc reported errors confined to non-public implementation files; validating emitted declarations\n");
}

const indexDts = join(typesDir, "index.d.ts");
const nodeDts = join(typesDir, "node.d.ts");

if (!existsSync(indexDts)) {
  throw new Error("types/index.d.ts was not emitted");
}
if (!existsSync(nodeDts)) {
  throw new Error("types/node.d.ts was not emitted");
}
