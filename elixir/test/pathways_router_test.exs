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

    test "resolves an entrance ID as origin (D1)", %{graph: graph} do
      assert {:ok, %Itinerary{} = itin} =
               PathwaysRouter.plan(graph, from: "ENT1", to: "PLAT1")

      assert itin.duration_seconds == 60
      assert itin.distance_meters == 80.0
    end

    test "returns {:error, :same_origin_and_destination}", %{graph: graph} do
      assert {:error, :same_origin_and_destination} =
               PathwaysRouter.plan(graph, from: "ENT1", to: "ENT1")
    end

    test "returns {:error, {:unknown_element, id}}", %{graph: graph} do
      assert {:error, {:unknown_element, "NOPE"}} =
               PathwaysRouter.plan(graph, from: "NOPE", to: "PLAT1")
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
