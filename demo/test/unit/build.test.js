import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  readdirSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { build, stripHyperlinkTargets } from "../../build.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const demoRoot = join(__dirname, "..", "..");

/** @type {string} */
let outdir;

before(() => {
  outdir = mkdtempSync(join(tmpdir(), "build-test-"));
});

after(() => {
  rmSync(outdir, { recursive: true, force: true });
});

test("clean build writes exactly main.js, worker.js, index.html, styles.css", async () => {
  const result = await build({ outdir });

  const files = readdirSync(outdir).sort();
  assert.deepEqual(files, ["index.html", "main.js", "styles.css", "worker.js"]);

  assert.equal(result.metafiles.length, 2);
  assert.ok(result.written.length >= 4);
  for (const w of result.written) {
    assert.ok(existsSync(w), `written path must exist: ${w}`);
  }
});

test("metafiles contain no node:, csv-parse, or node-csv inputs", async () => {
  const result = await build({ outdir });
  const forbidden = ["node:", "csv-parse", "node-csv"];

  for (const meta of result.metafiles) {
    const inputs = Object.keys(meta.inputs);
    assert.ok(inputs.length > 0, "metafile must have inputs");
    for (const input of inputs) {
      for (const pattern of forbidden) {
        assert.ok(
          !input.includes(pattern),
          `bundle input "${input}" must not contain "${pattern}"`,
        );
      }
    }
  }
});

test("build throws for entry importing node:fs and leaves no partial bundle", async () => {
  const tmpEntry = mkdtempSync(join(tmpdir(), "build-forbidden-"));
  const entryFile = join(tmpEntry, "bad-entry.js");
  const forbiddenOut = join(tmpEntry, "out");
  writeFileSync(entryFile, 'import fs from "node:fs";\nconsole.log(fs);\n');

  await assert.rejects(
    () => build({ outdir: forbiddenOut, entries: [entryFile] }),
    (err) => {
      assert.ok(
        err.message.includes("node:"),
        `error must name the offending input: ${err.message}`,
      );
      return true;
    },
  );

  assert.ok(
    !existsSync(forbiddenOut),
    "output directory must not exist after failed build",
  );
  rmSync(tmpEntry, { recursive: true, force: true });
});

test("build throws for emitted asset containing https:// URL", async () => {
  const tmpEntry = mkdtempSync(join(tmpdir(), "build-remote-"));
  const entryFile = join(tmpEntry, "remote-entry.js");
  const remoteOut = join(tmpEntry, "out");
  writeFileSync(
    entryFile,
    'const url = "https://example.com/x.js";\nconsole.log(url);\n',
  );

  await assert.rejects(
    () => build({ outdir: remoteOut, entries: [entryFile] }),
    (err) => {
      assert.ok(
        err.message.includes("https://"),
        `error must name the remote reference: ${err.message}`,
      );
      return true;
    },
  );

  assert.ok(
    !existsSync(remoteOut),
    "output directory must not exist after failed build",
  );
  rmSync(tmpEntry, { recursive: true, force: true });
});

test("demo/.gitignore contains dist/", () => {
  const gitignore = readFileSync(join(demoRoot, ".gitignore"), "utf8");
  assert.ok(gitignore.split("\n").some((line) => line.trim() === "dist/"));
});

test("hyperlink targets are navigation, not subresources, so they survive the scan", () => {
  const markup =
    '<a class="brandmark" href="https://transitops.co/">TransitOPS</a>';

  const stripped = stripHyperlinkTargets(markup);

  assert.equal(/https?:\/\//.test(stripped), false);
  assert.match(stripped, /class="brandmark"/, "only the target is removed");
});

test("a remote subresource still fails the scan after hyperlink stripping", () => {
  const cases = [
    '<script src="https://cdn.example.com/x.js"></script>',
    '<link rel="stylesheet" href="https://cdn.example.com/x.css" />',
    '<img src="http://example.com/x.png" />',
    'const url = "https://example.com/x.js";',
  ];

  for (const markup of cases) {
    assert.match(
      stripHyperlinkTargets(markup),
      /https?:\/\//,
      `remote reference must survive stripping: ${markup}`,
    );
  }
});

test("stripping is confined to the href value of an anchor", () => {
  const markup =
    '<a href="https://transitops.co/" data-x="https://evil.example">t</a>';

  const stripped = stripHyperlinkTargets(markup);

  assert.match(
    stripped,
    /https:\/\/evil\.example/,
    "other attributes are untouched",
  );
});
