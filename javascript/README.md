# GTFS Pathways Router (JavaScript)

Deterministic GTFS Pathways routing for Node and browsers. Zero-config ESM.
Node 22.13+, 24.x, or 26.x.

## Install

```sh
npm install gtfs-pathways-router
```

## Public API

The supported top-level API is `load`, `build`, `plan`, and `route`, plus the
documented immutable result, preference, diagnostic, and error values. `route`
is the one-shot convenience call; retain a graph from `build(load(...).feed)`
when planning repeated routes.

```js
import { route } from "gtfs-pathways-router";

const result = route({
  stops: [
    { stop_id: "A", stop_lat: 39.95, stop_lon: -75.16 },
    { stop_id: "B", stop_lat: 39.9501, stop_lon: -75.1601 },
  ],
  pathways: [
    {
      pathway_id: "A-B",
      from_stop_id: "A",
      to_stop_id: "B",
      pathway_mode: 1,
      is_bidirectional: 1,
    },
  ],
  from: "A",
  to: "B",
});
console.log(result.itinerary.durationSeconds);
```

Node-only file loading:

```js
import { loadFiles } from "gtfs-pathways-router/node";
```

`load` and `build` retain recoverable feed diagnostics. `route` returns those
diagnostics with a successful result, or attaches the same immutable array to
`NoPathError`, `SameOriginAndDestinationError`, and `UnknownElementError`.
`loadFiles(directory)` reads `stops.txt`, `pathways.txt`, and optional
`levels.txt`; malformed or missing required files throw `FeedFileError`.

## Run the library

This package has no command-line router. Save a call to `route` in a file, then
run it with Node.

```js
// route.mjs
import { route } from "gtfs-pathways-router";

const result = route({
  stops: [
    { stop_id: "A", stop_lat: 39.95, stop_lon: -75.16 },
    { stop_id: "B", stop_lat: 39.9501, stop_lon: -75.1601 },
  ],
  pathways: [
    {
      pathway_id: "A-B",
      from_stop_id: "A",
      to_stop_id: "B",
      pathway_mode: 1,
      is_bidirectional: 1,
      traversal_time: 10,
      length: 12.0,
    },
  ],
  from: "A",
  to: "B",
});

const { itinerary } = result;
console.log({
  durationSeconds: itinerary.durationSeconds,
  distanceMeters: itinerary.distanceMeters,
  generalizedCost: itinerary.generalizedCost,
  steps: itinerary.steps.map((step) => ({
    relativeDirection: step.relativeDirection,
    streetName: step.streetName,
    distanceMeters: step.distanceMeters,
    nameDerived: step.nameDerived,
  })),
});
```

```sh
node route.mjs
```

This route prints:

```js
{
  durationSeconds: 10,
  distanceMeters: 12,
  generalizedCost: 20,
  steps: [
    {
      relativeDirection: "depart",
      streetName: "pathway",
      distanceMeters: 12,
      nameDerived: true,
    },
  ],
}
```

## Loading from a GTFS directory

```js
// plan.mjs
import { build, plan } from "gtfs-pathways-router/node";
import { loadFiles } from "gtfs-pathways-router/node";

const { feed, diagnostics } = await loadFiles("./gtfs-data");
const { graph } = build(feed);

const itinerary = plan(graph, { from: "entrance-A", to: "platform-1" });
console.log(itinerary.durationSeconds, itinerary.steps.length);
```

## Development

```sh
cd javascript
npm test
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

## Versioning

See `src/compat.js` for the package version and the pinned OTP identity the
port targets.

## License

MIT
