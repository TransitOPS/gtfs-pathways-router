defmodule PathwaysRouter.Integration.PreferencesTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.FeedBuilder
  alias PathwaysRouter.Preferences

  describe "walk speed affects length-derived but not traversal_time-derived pathways (C149)" do
    setup do
      stops = [
        FeedBuilder.stop(id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0),
        FeedBuilder.stop(id: "B", name: "B", lat: 40.0001, lon: -75.0001, location_type: 0),
        FeedBuilder.stop(id: "C", name: "C", lat: 40.0002, lon: -75.0002, location_type: 0)
      ]

      pathways = [
        FeedBuilder.pathway(
          pathway_id: "PW-LENGTH",
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 0,
          length: 133.0
        ),
        FeedBuilder.pathway(
          pathway_id: "PW-TIME",
          from_stop_id: "B",
          to_stop_id: "C",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 200.0
        )
      ]

      {:ok, stops: stops, pathways: pathways}
    end

    test "default speed gives expected durations", ctx do
      {:ok, itinerary, _} =
        PathwaysRouter.plan(
          [stops: ctx.stops, pathways: ctx.pathways, levels: []],
          from: "A",
          to: "C"
        )

      assert itinerary.duration_seconds == 160
    end

    test "faster walk speed shortens length-derived segment only", ctx do
      fast_prefs = Preferences.new(walk: %{speed: 2.66})

      {:ok, fast, _} =
        PathwaysRouter.plan(
          [stops: ctx.stops, pathways: ctx.pathways, levels: []],
          from: "A",
          to: "C",
          preferences: fast_prefs
        )

      {:ok, default, _} =
        PathwaysRouter.plan(
          [stops: ctx.stops, pathways: ctx.pathways, levels: []],
          from: "A",
          to: "C"
        )

      assert fast.duration_seconds < default.duration_seconds
      assert fast.duration_seconds == 110
    end

    test "slower walk speed lengthens length-derived segment only", ctx do
      slow_prefs = Preferences.new(walk: %{speed: 0.5})

      {:ok, slow, _} =
        PathwaysRouter.plan(
          [stops: ctx.stops, pathways: ctx.pathways, levels: []],
          from: "A",
          to: "C",
          preferences: slow_prefs
        )

      assert slow.duration_seconds == 326
    end
  end

  describe "wheelchair reroutes around stairs" do
    setup do
      stops = [
        FeedBuilder.stop(id: "ENT", name: "Entrance", lat: 40.0, lon: -75.0, location_type: 2),
        FeedBuilder.stop(id: "PLAT", name: "Platform", lat: 40.0002, lon: -75.0, location_type: 0)
      ]

      pathways = [
        FeedBuilder.pathway(
          pathway_id: "PW-STAIRS",
          from_stop_id: "ENT",
          to_stop_id: "PLAT",
          is_bidirectional: 1,
          pathway_mode: 2,
          traversal_time: 30,
          length: 20.0,
          stair_count: 12
        ),
        FeedBuilder.pathway(
          pathway_id: "PW-RAMP",
          from_stop_id: "ENT",
          to_stop_id: "PLAT",
          is_bidirectional: 1,
          pathway_mode: 1,
          traversal_time: 90,
          length: 120.0,
          stair_count: 0
        )
      ]

      {:ok, stops: stops, pathways: pathways}
    end

    test "walking takes the shorter stairs route", ctx do
      {:ok, itinerary, _} =
        PathwaysRouter.plan(
          [stops: ctx.stops, pathways: ctx.pathways, levels: []],
          from: "ENT",
          to: "PLAT"
        )

      assert itinerary.duration_seconds == 30
      assert itinerary.distance_meters == 20.0
    end

    test "wheelchair reroutes to the longer step-free path", ctx do
      {:ok, itinerary, _} =
        PathwaysRouter.plan(
          [stops: ctx.stops, pathways: ctx.pathways, levels: []],
          from: "ENT",
          to: "PLAT",
          wheelchair: true
        )

      assert itinerary.duration_seconds == 90
      assert itinerary.distance_meters == 120.0
    end
  end
end
