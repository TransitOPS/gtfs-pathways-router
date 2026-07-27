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
