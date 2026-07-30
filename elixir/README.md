# PathwaysRouter

In-station GTFS Pathways trip planner. Takes parsed `stops.txt`, `pathways.txt`,
and `levels.txt` rows, builds an in-memory station graph, and returns an itinerary
with turn-by-turn signage steps between any two station elements.

The full behavioral contract lives in
[CONTRACT.md](https://github.com/transitops/gtfs-pathways-router/blob/main/CONTRACT.md)
and porting invariants in
[PORTING.md](https://github.com/transitops/gtfs-pathways-router/blob/main/PORTING.md)
at the repository root; neither is included in this package.

## Installation

```elixir
def deps do
  [
    {:pathways_router, "~> 0.1.0"}
  ]
end
```

Documentation is available at <https://hexdocs.pm/pathways_router>.

## Supported Elixir and OTP versions

This package requires Elixir `~> 1.19`. Mix has no field for an OTP requirement,
so the supported OTP range is declared in the repository's
[`ci/support-matrix.json`](../ci/support-matrix.json):

| Elixir | OTP range tested |
| --- | --- |
| 1.19.x | 26 through 28 |
| 1.20.x | 27 through 29 |

CI tests each minor on its lowest and highest supported OTP major. The upstream
compatibility listing at <https://elixir-lang.org/docs.html> is the source of
truth for which OTP majors each Elixir minor supports.

## Routing

Load the three GTFS Pathways tables once, build the graph, and plan between any
two connected station elements:

```elixir
{:ok, feed, load_diagnostics} = PathwaysRouter.load_files("/tmp/station/feed")
{:ok, graph, build_diagnostics} = PathwaysRouter.build(feed)

{:ok, itinerary} =
  PathwaysRouter.plan(graph,
    from: "entrance-or-stop-id",
    to: "platform-or-node-id",
    wheelchair: true
  )
```

`plan/2` returns an `%PathwaysRouter.Itinerary{}`. For a single 80-meter
pathway with a 60-second traversal time, the value is:

```elixir
%PathwaysRouter.Itinerary{
  duration_seconds: 60,
  distance_meters: 80.0,
  generalized_cost: 120,
  steps: [
    %{
      relative_direction: :depart,
      street_name: "pathway",
      distance_meters: 80.0,
      name_derived?: true
    }
  ]
}
```

The input can contain one station or many station closures. Each `plan/2` call
routes one origin/destination pair through the loaded pathway graph; callers can
plan any number of pairs without rebuilding it. The router needs only
`stops.txt`, `pathways.txt`, and optionally `levels.txt`. It does not download or
use OSM data, transit schedules, or a running OTP service.

## Official-data evidence

The repository includes executable external tests using SEPTA's official GTFS
release and Olney Transit Center. No SEPTA bytes are committed. Follow the
[temporary download instructions](../corpus/README.md#official-septa-olney-verification)
to prepare the hash-verified station closure and run walking and wheelchair
routes for both stop-to-platform OTP parity and the deliberate real
entrance-to-platform D1 capability.
