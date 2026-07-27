defmodule PathwaysRouter do
  @moduledoc """
  In-station GTFS Pathways trip planner.

  Plans trips between any two station elements — stops, entrances, pathway
  nodes, or boarding areas — using `stops.txt`, `pathways.txt`, and
  `levels.txt` row data.

  See `CONTRACT.md` and `PORTING.md` in the repository root for the full
  behavioral contract and porting invariants.

  ## Example

      iex> stops = [
      ...>   %{id: "ENT1", name: "Entrance", lat: 40.0, lon: -75.0, location_type: 2},
      ...>   %{id: "PLAT1", name: "Platform", lat: 40.0001, lon: -75.0001, location_type: 0}
      ...> ]
      iex> pathways = [
      ...>   %{pathway_id: "PW1", pathway_mode: 1, from_stop_id: "ENT1", to_stop_id: "PLAT1",
      ...>     is_bidirectional: 1, traversal_time: 60, length: 80.0}
      ...> ]
      iex> {:ok, itinerary, _diags} =
      ...>   PathwaysRouter.plan([stops: stops, pathways: pathways, levels: []],
      ...>     from: "ENT1", to: "PLAT1")
      iex> itinerary.duration_seconds
      60
      iex> itinerary.distance_meters
      80.0
  """

  alias PathwaysRouter.Feed
  alias PathwaysRouter.Feed.CSV
  alias PathwaysRouter.Feed.Loader
  alias PathwaysRouter.Graph
  alias PathwaysRouter.Graph.Builder
  alias PathwaysRouter.Graph.Vertex
  alias PathwaysRouter.Itinerary
  alias PathwaysRouter.Preferences
  alias PathwaysRouter.Search

  @type row :: %{optional(String.t() | atom()) => term()}

  @doc """
  Loads GTFS row maps into a validated feed.

  All documented row faults are recoverable diagnostics; the feed is always
  returned when the input is list-shaped.
  """
  @spec load(stops: [row()], pathways: [row()], levels: [row()]) ::
          {:ok, Feed.t(), [PathwaysRouter.Diagnostic.t()]}
  def load(opts) when is_list(opts) do
    {feed, diags} = Loader.load(opts)
    {:ok, feed, diags}
  end

  @doc """
  Builds a routable graph from a loaded feed.
  """
  @spec build(Feed.t()) :: {:ok, Graph.t(), [PathwaysRouter.Diagnostic.t()]}
  def build(%Feed{} = feed) do
    {graph, diags} = Builder.build(feed)
    {:ok, graph, diags}
  end

  @doc """
  Plans a trip between two station elements.

  When the first argument is a `%Graph{}`, plans on the pre-built graph.
  When it is a keyword list of row maps, chains `load/1`, `build/1`, and
  graph-based planning, accumulating diagnostics.

  ## Route options

    * `:from` — (required) origin element ID string
    * `:to` — (required) destination element ID string
    * `:wheelchair` — boolean, defaults to `false`
    * `:preferences` — a `PathwaysRouter.Preferences.t()`, defaults to `Preferences.default()`
  """
  @spec plan(Graph.t() | keyword(), keyword()) ::
          {:ok, Itinerary.t()}
          | {:ok, Itinerary.t(), [PathwaysRouter.Diagnostic.t()]}
          | {:error, :no_path | :same_origin_and_destination | {:unknown_element, String.t()}}
          | {:error, :no_path | :same_origin_and_destination | {:unknown_element, String.t()},
             [PathwaysRouter.Diagnostic.t()]}
  def plan(graph_or_feed_opts, route_opts)

  def plan(%Graph{} = graph, opts) when is_list(opts) do
    from = Keyword.fetch!(opts, :from)
    to = Keyword.fetch!(opts, :to)
    wheelchair? = Keyword.get(opts, :wheelchair, false)
    preferences = Keyword.get(opts, :preferences, Preferences.default())

    if from == to do
      {:error, :same_origin_and_destination}
    else
      with {:ok, from_key} <- resolve_element(graph, from),
           {:ok, to_key} <- resolve_element(graph, to),
           {:ok, states} <-
             Search.shortest_path(graph, from_key, to_key, preferences, wheelchair?) do
        {:ok, Itinerary.from_states(states)}
      end
    end
  end

  def plan(feed_opts, route_opts) when is_list(feed_opts) and is_list(route_opts) do
    {:ok, feed, load_diags} = load(feed_opts)
    {:ok, graph, build_diags} = build(feed)
    all_diags = load_diags ++ build_diags

    case plan(graph, route_opts) do
      {:ok, itinerary} -> {:ok, itinerary, all_diags}
      {:error, reason} -> {:error, reason, all_diags}
    end
  end

  @doc """
  Loads a feed from `stops.txt`, `pathways.txt`, and `levels.txt` in a directory.

  Requires the optional `:nimble_csv` dependency.
  """
  @spec load_files(Path.t()) ::
          {:ok, Feed.t(), [PathwaysRouter.Diagnostic.t()]}
          | {:error, :csv_dependency_unavailable | {:file_error, Path.t(), File.posix()}}
  def load_files(dir) do
    CSV.load_files(dir)
  end

  @element_kinds [:stop, :entrance, :pathway_node, :boarding_area]

  defp resolve_element(%Graph{vertices: vertices}, id) do
    found =
      Enum.find(@element_kinds, fn kind ->
        Map.has_key?(vertices, Vertex.element_key(kind, id))
      end)

    case found do
      nil -> {:error, {:unknown_element, id}}
      kind -> {:ok, Vertex.element_key(kind, id)}
    end
  end
end
