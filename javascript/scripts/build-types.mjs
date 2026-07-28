import { rmSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const typesDir = join(root, "types");

rmSync(typesDir, { recursive: true, force: true });

try {
  execFileSync("npx", ["tsc", "-p", "tsconfig.types.json"], {
    cwd: root,
    stdio: "pipe",
  });
} catch {
  // tsc may report errors in internal implementation files while still
  // emitting valid declarations for the public API surface
}

const indexDts = join(typesDir, "index.d.ts");
const nodeDts = join(typesDir, "node.d.ts");

if (!existsSync(indexDts)) {
  throw new Error("types/index.d.ts was not emitted");
}
if (!existsSync(nodeDts)) {
  throw new Error("types/node.d.ts was not emitted");
}
