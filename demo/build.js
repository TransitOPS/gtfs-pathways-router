import { build as esbuild } from "esbuild";
import {
  mkdirSync,
  renameSync,
  rmSync,
  copyFileSync,
  readdirSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_DIR = join(__dirname, "web");
const DEFAULT_OUTDIR = join(__dirname, "dist");

const FORBIDDEN_INPUTS = ["node:", "csv-parse", "node-csv"];
const REMOTE_PATTERN = /https?:\/\//;

/**
 * The gate exists to keep the bundle free of remote *subresources* — anything
 * the page would fetch at runtime. A hyperlink is navigation the user chooses,
 * not a load, so `<a href="https://…">` is stripped before the scan. Every
 * other remote URL, including `<script src>` and `<link href>`, still fails.
 *
 * @param {string} content
 * @returns {string}
 */
export function stripHyperlinkTargets(content) {
  return content.replace(
    /<a\b[^>]*?\shref\s*=\s*("[^"]*"|'[^']*')/gi,
    (match, target) => match.slice(0, match.length - String(target).length),
  );
}

/**
 * @param {{ outdir?: string, entries?: string[], webDir?: string }} [options]
 * @returns {Promise<{ metafiles: object[], written: string[] }>}
 */
export async function build(options) {
  const outdir = options?.outdir ?? DEFAULT_OUTDIR;
  const tmpDir = `${outdir}.tmp.${randomBytes(6).toString("hex")}`;
  const useDefaultEntries = !options?.entries;
  const webDir = options?.webDir ?? WEB_DIR;

  const entries = options?.entries ?? [
    join(webDir, "src", "main.js"),
    join(webDir, "src", "worker.js"),
  ];

  mkdirSync(tmpDir, { recursive: true });

  try {
    const metafiles = [];

    for (const entry of entries) {
      const result = await esbuild({
        entryPoints: [entry],
        bundle: true,
        format: "esm",
        platform: "browser",
        metafile: true,
        outdir: tmpDir,
        entryNames: "[name]",
        legalComments: "none",
      });
      metafiles.push(result.metafile);
    }

    if (useDefaultEntries) {
      copyFileSync(join(webDir, "index.html"), join(tmpDir, "index.html"));
      copyFileSync(join(webDir, "styles.css"), join(tmpDir, "styles.css"));
    }

    for (const meta of metafiles) {
      for (const input of Object.keys(meta.inputs)) {
        for (const pattern of FORBIDDEN_INPUTS) {
          if (input.includes(pattern)) {
            throw new Error(
              `Bundle input "${input}" contains forbidden pattern "${pattern}"`,
            );
          }
        }
      }
    }

    const emitted = readdirSync(tmpDir);
    for (const file of emitted) {
      const content = stripHyperlinkTargets(
        readFileSync(join(tmpDir, file), "utf8"),
      );
      const match = content.match(REMOTE_PATTERN);
      if (match) {
        throw new Error(
          `Emitted asset "${file}" contains remote reference "${match[0]}"`,
        );
      }
    }

    if (existsSync(outdir)) {
      rmSync(outdir, { recursive: true, force: true });
    }
    renameSync(tmpDir, outdir);

    const written = readdirSync(outdir).map((f) => join(outdir, f));
    return { metafiles, written };
  } catch (err) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }
}

const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  build().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
