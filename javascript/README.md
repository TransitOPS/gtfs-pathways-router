# gtfs-pathways-router

Deterministic GTFS Pathways routing for Node and browsers.

## Install

```sh
npm install gtfs-pathways-router
```

## Usage

```js
import { route } from "gtfs-pathways-router";
```

Node-only file loading:

```js
import { loadFiles } from "gtfs-pathways-router/node";
```

## Release verification

The root repository release maintainers gather six schema-v1 Node evidence
records for the supported 22, 24, and 26 floor/latest runtimes against one
tarball. Set `PATHWAYS_ROUTER_NODE_EVIDENCE` to that JSON file and run:

```sh
npm run release:check
```

The check requires repository shared inputs, builds one tarball, reuses its
SHA-256 across packed consumers and browsers, and fails when evidence is
missing, stale, duplicated, failed, or bound to different bytes. Fixture
evidence is accepted only by the validator tests and cannot authorize a
release.

## License

MIT
