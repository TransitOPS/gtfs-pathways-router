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
