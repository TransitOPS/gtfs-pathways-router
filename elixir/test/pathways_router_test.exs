defmodule PathwaysRouterTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.FeedBuilder
  alias PathwaysRouter.Itinerary
  alias PathwaysRouter.Preferences

  doctest PathwaysRouter

  defp simple_feed_opts do
    [
      stops: [
        FeedBuilder.stop(id: "ENT1", name: "Entrance", location_type: 2),
        FeedBuilder.stop(
          id: "PLAT1",
          name: "Platform",
          location_type: 0,
          lat: 40.0001,
          lon: -75.0001
        )
      ],
      pathways: [
        FeedBuilder.pathway(
          pathway_id: "PW1",
          from_stop_id: "ENT1",
          to_stop_id: "PLAT1",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        )
      ],
      levels: []
    ]
  end

  describe "plan/2 with graph" do
    setup do
      {:ok, graph, _diags} =
        simple_feed_opts()
        |> PathwaysRouter.load()
        |> then(fn {:ok, feed, _} -> PathwaysRouter.build(feed) end)

      %{graph: graph}
    end

    @tag contract: ["C119", "C121", "C138"]
    test "resolves an entrance ID as origin and returns a flat itinerary (D1, D7)", %{
      graph: graph
    } do
      assert {:ok, %Itinerary{} = itin} =
               PathwaysRouter.plan(graph, from: "ENT1", to: "PLAT1")

      assert itin.duration_seconds == 60
      assert itin.distance_meters == 80.0
      refute Map.has_key?(itin, :legs)
    end

    test "returns {:error, :same_origin_and_destination}", %{graph: graph} do
      assert {:error, :same_origin_and_destination} =
               PathwaysRouter.plan(graph, from: "ENT1", to: "ENT1")
    end

    test "returns {:error, {:unknown_element, id}}", %{graph: graph} do
      assert {:error, {:unknown_element, "NOPE"}} =
               PathwaysRouter.plan(graph, from: "NOPE", to: "PLAT1")
    end

    @tag contract: ["C120"]
    test "does not reinterpret a coordinate-like origin as a station element (D2)", %{
      graph: graph
    } do
      assert {:error, {:unknown_element, "40.0,-75.0"}} =
               PathwaysRouter.plan(graph, from: "40.0,-75.0", to: "PLAT1")
    end

    test "returns {:error, :no_path} when disconnected", %{graph: _graph} do
      {:ok, feed, _} =
        PathwaysRouter.load(
          stops: [
            FeedBuilder.stop(id: "A", lat: 40.0, lon: -75.0),
            FeedBuilder.stop(id: "B", lat: 40.1, lon: -75.1)
          ],
          pathways: [],
          levels: []
        )

      {:ok, graph, _} = PathwaysRouter.build(feed)

      assert {:error, :no_path} = PathwaysRouter.plan(graph, from: "A", to: "B")
    end

    test "graph is reusable across multiple plan/2 calls with different preferences", %{
      graph: graph
    } do
      assert {:ok, %Itinerary{} = default_itin} =
               PathwaysRouter.plan(graph, from: "ENT1", to: "PLAT1")

      fast_prefs = Preferences.new(walk: %{speed: 2.0})

      assert {:ok, %Itinerary{} = fast_itin} =
               PathwaysRouter.plan(graph, from: "ENT1", to: "PLAT1", preferences: fast_prefs)

      assert default_itin.duration_seconds == fast_itin.duration_seconds
      assert default_itin.distance_meters == fast_itin.distance_meters
    end

    @tag contract: ["C13"]
    test "separately built feed versions isolate identical local IDs (D8)" do
      [pathway] = simple_feed_opts()[:pathways]

      graph_for_time = fn traversal_time ->
        feed_opts =
          Keyword.put(
            simple_feed_opts(),
            :pathways,
            [%{pathway | traversal_time: traversal_time}]
          )

        {:ok, feed, []} = PathwaysRouter.load(feed_opts)
        {:ok, graph, []} = PathwaysRouter.build(feed)
        graph
      end

      first_graph = graph_for_time.(30)
      second_graph = graph_for_time.(90)

      assert {:ok, first} = PathwaysRouter.plan(first_graph, from: "ENT1", to: "PLAT1")
      assert {:ok, second} = PathwaysRouter.plan(second_graph, from: "ENT1", to: "PLAT1")
      assert {:ok, first_again} = PathwaysRouter.plan(first_graph, from: "ENT1", to: "PLAT1")

      assert first.duration_seconds == 30
      assert second.duration_seconds == 90
      assert first_again == first
    end

    @tag contract: ["C119", "C121"]
    test "resolves pathway nodes and boarding areas as public endpoints (D1)" do
      feed_opts = [
        stops: [
          FeedBuilder.stop(id: "ENT", location_type: 2),
          FeedBuilder.stop(id: "NODE", location_type: 3),
          FeedBuilder.stop(id: "PLAT", location_type: 0, wheelchair_boarding: 1),
          FeedBuilder.stop(
            id: "BOARD",
            location_type: 4,
            parent_station: "PLAT",
            wheelchair_boarding: 1
          )
        ],
        pathways: [
          FeedBuilder.pathway(
            pathway_id: "P1",
            from_stop_id: "ENT",
            to_stop_id: "NODE",
            is_bidirectional: 1,
            traversal_time: 20,
            length: 25.0
          ),
          FeedBuilder.pathway(
            pathway_id: "P2",
            from_stop_id: "NODE",
            to_stop_id: "PLAT",
            is_bidirectional: 1,
            traversal_time: 30,
            length: 35.0
          )
        ],
        levels: []
      ]

      {:ok, feed, []} = PathwaysRouter.load(feed_opts)
      {:ok, graph, []} = PathwaysRouter.build(feed)

      assert {:ok, node_to_boarding_area} =
               PathwaysRouter.plan(graph, from: "NODE", to: "BOARD")

      assert {:ok, boarding_area_to_entrance} =
               PathwaysRouter.plan(graph, from: "BOARD", to: "ENT")

      assert node_to_boarding_area.duration_seconds == 30
      assert boarding_area_to_entrance.duration_seconds == 50
    end
  end

  describe "plan/2 with row maps" do
    test "chains load, build, plan and returns diagnostics on success" do
      assert {:ok, %Itinerary{} = itin, diags} =
               PathwaysRouter.plan(simple_feed_opts(), from: "ENT1", to: "PLAT1")

      assert itin.duration_seconds == 60
      assert is_list(diags)
    end

    test "returns error with accumulated diagnostics" do
      assert {:error, {:unknown_element, "MISSING"}, diags} =
               PathwaysRouter.plan(simple_feed_opts(), from: "MISSING", to: "PLAT1")

      assert is_list(diags)
    end
  end

  describe "load/1 and build/1" do
    test "load returns ok tuple with feed and diagnostics" do
      assert {:ok, %PathwaysRouter.Feed{}, diags} = PathwaysRouter.load(simple_feed_opts())
      assert is_list(diags)
    end

    test "build returns ok tuple with graph and diagnostics" do
      {:ok, feed, _} = PathwaysRouter.load(simple_feed_opts())
      assert {:ok, %PathwaysRouter.Graph{}, diags} = PathwaysRouter.build(feed)
      assert is_list(diags)
    end
  end
end
