defmodule PathwaysRouter.Dev.Differential.GeneratorTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Dev.Differential.Generator
  alias PathwaysRouter.Feed.Loader
  alias PathwaysRouter.Graph.Builder
  alias PathwaysRouter.Preferences
  alias PathwaysRouter.Search

  describe "determinism" do
    test "same seed produces byte-identical feeds" do
      {stops_a, pathways_a, levels_a} = Generator.random_feed(42)
      {stops_b, pathways_b, levels_b} = Generator.random_feed(42)

      assert :erlang.term_to_binary(stops_a) == :erlang.term_to_binary(stops_b)
      assert :erlang.term_to_binary(pathways_a) == :erlang.term_to_binary(pathways_b)
      assert :erlang.term_to_binary(levels_a) == :erlang.term_to_binary(levels_b)
    end

    test "different seeds produce different feeds" do
      {stops_a, pathways_a, levels_a} = Generator.random_feed(1)
      {stops_b, pathways_b, levels_b} = Generator.random_feed(2)

      feed_a = :erlang.term_to_binary({stops_a, pathways_a, levels_a})
      feed_b = :erlang.term_to_binary({stops_b, pathways_b, levels_b})

      assert feed_a != feed_b
    end
  end

  describe "validity" do
    test "every generated feed loads with no error-severity diagnostics" do
      for seed <- 1..20 do
        {stops, pathways, levels} = Generator.random_feed(seed)
        {_feed, diags} = Loader.load(stops: stops, pathways: pathways, levels: levels)

        errors = Enum.filter(diags, &(&1.severity == :error))
        assert errors == [], "seed #{seed} produced error diagnostics: #{inspect(errors)}"
      end
    end

    test "generated feeds have between 3 and 10 stops" do
      for seed <- 1..20 do
        {stops, _pathways, _levels} = Generator.random_feed(seed)
        assert length(stops) >= 3
        assert length(stops) <= 10
      end
    end

    test "sampled feeds exercise the valid identifier alphabet without duplicate entity ids" do
      sampled_ids =
        Enum.reduce(1..100, %{stops: [], pathways: [], levels: []}, fn seed, ids ->
          {stops, pathways, levels} = Generator.random_feed(seed)

          %{
            stops: ids.stops ++ Enum.map(stops, & &1.id),
            pathways: ids.pathways ++ Enum.map(pathways, & &1.pathway_id),
            levels: ids.levels ++ Enum.map(levels, & &1.level_id)
          }
        end)

      all_ids = sampled_ids.stops ++ sampled_ids.pathways ++ sampled_ids.levels

      assert Enum.any?(all_ids, &String.contains?(&1, ":"))
      assert proper_prefix_pair?(all_ids)
      assert Enum.any?(all_ids, &String.contains?(&1, <<0>>))
      assert Enum.any?(all_ids, &String.contains?(&1, "é"))
      assert Enum.any?(all_ids, &String.contains?(&1, "🚇"))
      assert "" in sampled_ids.stops

      for seed <- 1..100 do
        {stops, pathways, levels} = Generator.random_feed(seed)
        stop_ids = Enum.map(stops, & &1.id)
        pathway_ids = Enum.map(pathways, & &1.pathway_id)
        level_ids = Enum.map(levels, & &1.level_id)

        assert length(stop_ids) == length(Enum.uniq(stop_ids)), "seed #{seed} duplicated stop ids"

        assert length(pathway_ids) == length(Enum.uniq(pathway_ids)),
               "seed #{seed} duplicated pathway ids"

        assert Enum.all?(pathway_ids, &(&1 != "")), "seed #{seed} generated a blank pathway id"

        assert Enum.all?(pathways, fn pathway ->
                 pathway.from_stop_id in stop_ids and pathway.to_stop_id in stop_ids
               end),
               "seed #{seed} changed a generated endpoint reference"

        assert Enum.all?(stops, fn stop -> is_nil(stop.level_id) or stop.level_id in level_ids end),
               "seed #{seed} changed a generated level reference"
      end
    end

    test "sampled feeds load, build, and have complete injective sort byte caches" do
      for seed <- 1..100 do
        {stops, pathways, levels} = Generator.random_feed(seed)
        {feed, load_diags} = Loader.load(stops: stops, pathways: pathways, levels: levels)
        {graph, build_diags} = Builder.build(feed)

        assert Enum.reject(load_diags ++ build_diags, &(&1.severity != :error)) == [],
               "seed #{seed} produced error diagnostics: #{inspect(load_diags ++ build_diags)}"

        assert Map.keys(graph.sort_bytes) |> MapSet.new() ==
                 Map.keys(graph.vertices) |> MapSet.new()

        assert map_size(graph.sort_bytes) ==
                 graph.sort_bytes |> Map.values() |> Enum.uniq() |> length()
      end
    end
  end

  defp proper_prefix_pair?(ids) do
    Enum.any?(ids, fn short ->
      short != "" and
        Enum.any?(ids, fn long -> long != short and String.starts_with?(long, short) end)
    end)
  end

  describe "known symmetric diamond" do
    test "reports tie_count > 0" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "C", name: "C", lat: 40.0, lon: -75.0001, location_type: 0, wheelchair_boarding: 1},
        %{
          id: "D",
          name: "D",
          lat: 40.0001,
          lon: -75.0001,
          location_type: 0,
          wheelchair_boarding: 1
        }
      ]

      pathways = [
        %{
          pathway_id: "AB",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        },
        %{
          pathway_id: "AC",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "C",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        },
        %{
          pathway_id: "BD",
          pathway_mode: 1,
          from_stop_id: "B",
          to_stop_id: "D",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        },
        %{
          pathway_id: "CD",
          pathway_mode: 1,
          from_stop_id: "C",
          to_stop_id: "D",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        }
      ]

      {feed, _diags} = Loader.load(stops: stops, pathways: pathways, levels: [])
      {graph, _build_diags} = Builder.build(feed)

      a_key = {:stop, "A"}
      d_key = {:stop, "D"}

      {:ok, _states, tie_count} =
        Search.shortest_path_with_ties(graph, a_key, d_key, Preferences.default(), false)

      assert tie_count > 0
    end
  end
end
