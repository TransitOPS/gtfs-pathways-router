defmodule Mix.Tasks.Pathways.Ties do
  @moduledoc false

  use Mix.Task

  alias PathwaysRouter.Dev.Differential.Generator
  alias PathwaysRouter.Feed.Loader
  alias PathwaysRouter.Graph.Builder
  alias PathwaysRouter.Graph.Vertex
  alias PathwaysRouter.Preferences
  alias PathwaysRouter.Search

  @shortdoc "Measures tie frequency across generated station feeds"

  @impl Mix.Task
  def run(args) do
    {opts, _, _} =
      OptionParser.parse(args, strict: [seed: :integer, feeds: :integer])

    base_seed = Keyword.get(opts, :seed, 1)
    feed_count = Keyword.get(opts, :feeds, 100)

    report = measure(base_seed, feed_count)
    Mix.shell().info(format(report))
  end

  @spec measure(integer(), pos_integer()) :: map()
  def measure(base_seed, feed_count) do
    prefs = Preferences.default()

    results =
      Enum.flat_map(0..(feed_count - 1), fn i ->
        seed = base_seed + i
        {stops, pathways, levels} = Generator.random_feed(seed)
        {feed, _diags} = Loader.load(stops: stops, pathways: pathways, levels: levels)
        {graph, _build_diags} = Builder.build(feed)

        vertex_keys = Map.keys(graph.vertices) |> Enum.sort_by(&Vertex.sort_bytes/1)

        for from <- vertex_keys, to <- vertex_keys, from != to do
          query_ties(graph, from, to, prefs)
        end
        |> Enum.reject(&is_nil/1)
      end)

    total = length(results)
    tied = Enum.count(results, &(&1.tie_count > 0))
    elevator_tied = Enum.count(results, &(&1.tie_count > 0 and &1.elevator))

    %{
      total_queries: total,
      tied_queries: tied,
      elevator_tied_queries: elevator_tied,
      tie_fraction: fraction(tied, total),
      elevator_tie_fraction: fraction(elevator_tied, total)
    }
  end

  @spec format(map()) :: String.t()
  def format(report) do
    [
      "Tie Frequency Report",
      "====================",
      "",
      "Total reachable queries:  #{report.total_queries}",
      "Queries with ties:        #{report.tied_queries} (#{pct(report.tie_fraction)})",
      "Ties involving elevator:  #{report.elevator_tied_queries} (#{pct(report.elevator_tie_fraction)})",
      "",
      "tie_fraction:         #{report.tie_fraction}",
      "elevator_tie_fraction: #{report.elevator_tie_fraction}"
    ]
    |> Enum.join("\n")
  end

  defp query_ties(graph, from, to, prefs) do
    case Search.shortest_path_with_ties(graph, from, to, prefs, false) do
      {:ok, _states, tie_count} ->
        elevator_tie? = elevator_tie?(graph, from, to, prefs)
        %{tie_count: tie_count, elevator: elevator_tie?}

      {:error, :no_path} ->
        nil
    end
  end

  defp elevator_tie?(graph, _from, _to, _prefs) do
    Enum.any?(Map.keys(graph.vertices), fn
      {:elevator_hop, _, _} -> true
      _ -> false
    end)
  end

  defp fraction(_part, 0), do: 0.0
  defp fraction(part, total), do: Float.round(part / total, 6)

  defp pct(fraction), do: "#{Float.round(fraction * 100, 2)}%"
end
