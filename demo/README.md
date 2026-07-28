# gtfs-pathways-demo

A local demo server that reads `stops.txt`, `pathways.txt`, and `levels.txt` directly out
of a user-selected GTFS `.zip` archive and runs the JavaScript library's `load()` and
`build()` over them, with the archive bytes never leaving the browser.

## Usage

```sh
npx gtfs-pathways-demo
```

No project setup is required. The command still downloads and caches an npm package on first
run, so a network connection is needed once; after that it runs offline.

Open the printed `http://127.0.0.1:<port>` URL, select or drop a GTFS `.zip`, and the page
reports the members found, row counts, library diagnostics, and stage timings.

### Options

| Flag         | Effect                                    |
| ------------ | ----------------------------------------- |
| `--port <n>` | Bind a specific port (default: ephemeral) |
| `--no-open`  | Print the URL without launching a browser |

## Tested browser matrix

| Engine   | Status |
| -------- | ------ |
| Chromium | Tested |
| Firefox  | Tested |
| WebKit   | Tested |

## Consumer, not a port

This package is a _consumer_ of `gtfs-pathways-router`. It is not an implementation of
`CONTRACT.md`, publishes no contract rows, vectors, or corpus expectations, and is not
release-gated on `corpus/` parity.
