defmodule PathwaysRouter.PerformanceTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Dev.Differential.Generator
  alias PathwaysRouter.Feed.Loader
  alias PathwaysRouter.Graph.Builder
  alias PathwaysRouter.Preferences
  alias PathwaysRouter.Search

  @tag :performance
  test "build/1 completes in under 250 ms for a 1000-pathway feed" do
    {stops, pathways, levels} = Generator.random_feed(99, min_elements: 1001, max_elements: 1001)

    assert length(pathways) == 1000

    {feed, _diags} = Loader.load(stops: stops, pathways: pathways, levels: levels)

    {elapsed_us, {graph, _diags}} = :timer.tc(fn -> Builder.build(feed) end)
    elapsed_ms = elapsed_us / 1000

    assert elapsed_ms < 250, "build/1 took #{Float.round(elapsed_ms, 1)} ms (budget: 250 ms)"
    assert_complete_cache(graph)
  end

  @tag :performance
  test "shortest_path/5 completes 100 canonical reachable searches in under 100 ms" do
    {stops, pathways, levels} = Generator.random_feed(99, min_elements: 1001, max_elements: 1001)
    {feed, _diags} = Loader.load(stops: stops, pathways: pathways, levels: levels)
    {graph, _diags} = Builder.build(feed)

    assert_complete_cache(graph)

    queries =
      graph.out_edges
      |> Enum.sort_by(fn {from, _edges} -> Map.fetch!(graph.sort_bytes, from) end)
      |> Enum.map(fn {from, [edge | _edges]} -> {from, edge.to} end)
      |> Enum.take(100)

    assert length(queries) == 100

    preferences = Preferences.default()

    {elapsed_us, results} =
      :timer.tc(fn ->
        Enum.map(queries, fn {from, to} ->
          Search.shortest_path(graph, from, to, preferences, false)
        end)
      end)

    elapsed_ms = elapsed_us / 1000

    assert Enum.all?(results, &match?({:ok, _states}, &1))

    assert elapsed_ms < 100,
           "100 shortest_path/5 calls took #{Float.round(elapsed_ms, 1)} ms (budget: 100 ms)"
  end

  defp assert_complete_cache(graph) do
    assert Map.keys(graph.sort_bytes) |> MapSet.new() == Map.keys(graph.vertices) |> MapSet.new()

    assert map_size(graph.sort_bytes) ==
             graph.sort_bytes |> Map.values() |> MapSet.new() |> MapSet.size()
  end
end
