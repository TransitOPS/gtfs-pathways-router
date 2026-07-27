defmodule PathwaysRouter.Feed.LoaderTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Diagnostic
  alias PathwaysRouter.Feed.Loader
  alias PathwaysRouter.FeedBuilder

  defp load(opts) do
    stops = Keyword.get(opts, :stops, [])
    pathways = Keyword.get(opts, :pathways, [])
    levels = Keyword.get(opts, :levels, [])
    Loader.load(stops: stops, pathways: pathways, levels: levels)
  end

  defp two_stops do
    [
      FeedBuilder.stop(id: "s1", lat: 40.0, lon: -75.0),
      FeedBuilder.stop(id: "s2", lat: 40.1, lon: -75.1)
    ]
  end

  describe "diagnostics" do
    test ":unknown_pathway_mode emits diagnostic and drops nothing" do
      {feed, diags} =
        load(
          stops: two_stops(),
          pathways: [
            FeedBuilder.pathway(pathway_id: "pw-bad", pathway_mode: 99),
            FeedBuilder.pathway(pathway_id: "pw-good", pathway_mode: 1)
          ]
        )

      assert [%Diagnostic{code: :unknown_pathway_mode, entity_id: "pw-bad"}] = diags
      assert length(feed.pathways) == 2
      bad = Enum.find(feed.pathways, &(&1.pathway_id == "pw-bad"))
      assert bad.mode == :unknown
    end

    test ":invalid_endpoint_location_type emits diagnostic and drops the pathway" do
      stops = [
        FeedBuilder.stop(id: "s1", lat: 40.0, lon: -75.0, location_type: 0),
        FeedBuilder.station(id: "station-1", lat: 40.1, lon: -75.1, location_type: 1),
        FeedBuilder.stop(id: "s3", lat: 40.2, lon: -75.2, location_type: 0)
      ]

      {feed, diags} =
        load(
          stops: stops,
          pathways: [
            FeedBuilder.pathway(
              pathway_id: "pw-bad",
              from_stop_id: "s1",
              to_stop_id: "station-1"
            ),
            FeedBuilder.pathway(pathway_id: "pw-good", from_stop_id: "s1", to_stop_id: "s3")
          ]
        )

      assert [%Diagnostic{code: :invalid_endpoint_location_type, entity_id: "pw-bad"}] = diags
      assert length(feed.pathways) == 1
      assert hd(feed.pathways).pathway_id == "pw-good"
    end

    test ":blank_pathway_id emits diagnostic and drops the pathway" do
      {feed, diags} =
        load(
          stops: two_stops(),
          pathways: [
            FeedBuilder.pathway(pathway_id: ""),
            FeedBuilder.pathway(pathway_id: "pw-good")
          ]
        )

      assert [%Diagnostic{code: :blank_pathway_id}] = diags
      assert length(feed.pathways) == 1
      assert hd(feed.pathways).pathway_id == "pw-good"
    end

    test ":invalid_wheelchair_boarding emits diagnostic and falls back to :no_information" do
      {feed, diags} =
        load(
          stops: [
            FeedBuilder.stop(id: "s1", wheelchair_boarding: 9),
            FeedBuilder.stop(id: "s2", wheelchair_boarding: 1)
          ]
        )

      assert [%Diagnostic{code: :invalid_wheelchair_boarding, entity_id: "s1"}] = diags
      assert feed.stops["s1"].wheelchair_boarding == :no_information
      assert feed.stops["s2"].wheelchair_boarding == :possible
    end

    test ":missing_coordinate emits diagnostic when neither stop nor parent resolves" do
      {feed, diags} =
        load(
          stops: [
            FeedBuilder.stop(id: "s1", lat: nil, lon: nil, parent_station: "station-x"),
            FeedBuilder.stop(id: "s2", lat: 40.0, lon: -75.0)
          ]
        )

      assert [%Diagnostic{code: :missing_coordinate, entity_id: "s1"}] = diags
      assert feed.stops["s1"].lat == nil
      assert feed.stops["s2"].lat == 40.0
    end
  end

  describe "representation equivalence" do
    test "string-keyed and atom-keyed rows produce identical Feed structs" do
      atom_stops = [
        FeedBuilder.stop(id: "s1", lat: 40.0, lon: -75.0),
        FeedBuilder.stop(id: "s2", lat: 40.1, lon: -75.1)
      ]

      string_stops =
        Enum.map(atom_stops, fn m ->
          Map.new(m, fn {k, v} -> {to_string(k), v} end)
        end)

      atom_pathways = [FeedBuilder.pathway(pathway_id: "pw-1", pathway_mode: 2)]

      string_pathways =
        Enum.map(atom_pathways, fn m -> Map.new(m, fn {k, v} -> {to_string(k), v} end) end)

      atom_levels = [FeedBuilder.level(level_id: "L0", level_index: 1.0)]

      string_levels =
        Enum.map(atom_levels, fn m -> Map.new(m, fn {k, v} -> {to_string(k), v} end) end)

      {feed_atom, diags_atom} =
        load(stops: atom_stops, pathways: atom_pathways, levels: atom_levels)

      {feed_string, diags_string} =
        load(stops: string_stops, pathways: string_pathways, levels: string_levels)

      assert feed_atom == feed_string
      assert diags_atom == diags_string
    end
  end

  describe "numeric normalization" do
    test "absent traversal_time and explicit 0 are indistinguishable" do
      {feed_absent, _} =
        load(
          stops: two_stops(),
          pathways: [FeedBuilder.pathway(pathway_id: "pw-1", traversal_time: nil)]
        )

      {feed_zero, _} =
        load(
          stops: two_stops(),
          pathways: [FeedBuilder.pathway(pathway_id: "pw-1", traversal_time: 0)]
        )

      assert feed_absent == feed_zero
      assert hd(feed_absent.pathways).traversal_time == 0
    end

    test "Decimal, string, and float all normalize to the same float" do
      base_stops = two_stops()

      {feed_decimal, _} =
        load(
          stops: base_stops,
          pathways: [FeedBuilder.pathway(pathway_id: "pw-1", length: Decimal.new("1.5"))]
        )

      {feed_string, _} =
        load(
          stops: base_stops,
          pathways: [FeedBuilder.pathway(pathway_id: "pw-1", length: "1.5")]
        )

      {feed_float, _} =
        load(stops: base_stops, pathways: [FeedBuilder.pathway(pathway_id: "pw-1", length: 1.5)])

      assert hd(feed_decimal.pathways).length == 1.5
      assert hd(feed_string.pathways).length == 1.5
      assert hd(feed_float.pathways).length == 1.5
      assert feed_decimal == feed_string
      assert feed_string == feed_float
    end

    test "blank or malformed optional numerics become unset defaults" do
      {feed, _} =
        load(
          stops: two_stops(),
          pathways: [
            FeedBuilder.pathway(
              pathway_id: "pw-1",
              length: "",
              max_slope: "abc",
              traversal_time: "  "
            )
          ]
        )

      pw = hd(feed.pathways)
      assert pw.length == 0.0
      assert pw.max_slope == 0.0
      assert pw.traversal_time == 0
    end
  end

  describe "mode mapping" do
    test "maps all known modes" do
      expected = %{
        1 => :walkway,
        2 => :stairs,
        3 => :moving_sidewalk,
        4 => :escalator,
        5 => :elevator,
        6 => :fare_gate,
        7 => :exit_gate
      }

      for {raw, mode} <- expected do
        {feed, diags} =
          load(
            stops: two_stops(),
            pathways: [FeedBuilder.pathway(pathway_id: "pw-1", pathway_mode: raw)]
          )

        assert diags == []
        assert hd(feed.pathways).mode == mode
      end
    end
  end

  describe "bidirectionality" do
    test "integer 1 and string \"1\" and Ecto true normalize to bidirectional" do
      for val <- [1, "1", true] do
        {feed, _} =
          load(
            stops: two_stops(),
            pathways: [FeedBuilder.pathway(pathway_id: "pw-1", is_bidirectional: val)]
          )

        assert hd(feed.pathways).bidirectional? == true
      end
    end

    test "0, \"0\", false, blank, and other values are not bidirectional" do
      for val <- [0, "0", false, "", nil, 2, "yes"] do
        {feed, _} =
          load(
            stops: two_stops(),
            pathways: [FeedBuilder.pathway(pathway_id: "pw-1", is_bidirectional: val)]
          )

        assert hd(feed.pathways).bidirectional? == false
      end
    end
  end

  describe "location_type dispatch" do
    test "maps known location types" do
      stops = [
        FeedBuilder.stop(id: "s0", location_type: 0),
        FeedBuilder.stop(id: "s1", location_type: 1),
        FeedBuilder.stop(id: "s2", location_type: 2),
        FeedBuilder.stop(id: "s3", location_type: 3),
        FeedBuilder.stop(id: "s4", location_type: 4)
      ]

      {feed, _} = load(stops: stops)

      assert feed.stops["s0"].location_type == 0
      assert feed.stops["s1"].location_type == 1
      assert feed.stops["s2"].location_type == 2
      assert feed.stops["s3"].location_type == 3
      assert feed.stops["s4"].location_type == 4
    end

    test "pathway endpoint with location_type >= 5 is invalid" do
      stops = [
        FeedBuilder.stop(id: "s1", location_type: 0, lat: 40.0, lon: -75.0),
        FeedBuilder.stop(id: "s5", location_type: 5, lat: 40.1, lon: -75.1)
      ]

      {feed, diags} =
        load(
          stops: stops,
          pathways: [
            FeedBuilder.pathway(pathway_id: "pw-1", from_stop_id: "s1", to_stop_id: "s5")
          ]
        )

      assert [%Diagnostic{code: :invalid_endpoint_location_type}] = diags
      assert feed.pathways == []
    end
  end

  describe "default names" do
    test "pathway nodes get default name" do
      {feed, _} = load(stops: [FeedBuilder.stop(id: "n1", location_type: 3, name: nil)])
      assert feed.stops["n1"].name == "Pathway node"
    end

    test "boarding areas get default name" do
      {feed, _} = load(stops: [FeedBuilder.stop(id: "b1", location_type: 4, name: nil)])
      assert feed.stops["b1"].name == "Boarding area"
    end

    test "stops and entrances get no default name" do
      {feed, _} =
        load(
          stops: [
            FeedBuilder.stop(id: "s0", location_type: 0, name: nil),
            FeedBuilder.stop(id: "s2", location_type: 2, name: nil)
          ]
        )

      assert feed.stops["s0"].name == nil
      assert feed.stops["s2"].name == nil
    end
  end

  describe "coordinate inheritance" do
    test "inherits coordinates from parent_station" do
      {feed, diags} =
        load(
          stops: [
            FeedBuilder.station(id: "station-1", lat: 41.0, lon: -74.0),
            FeedBuilder.stop(id: "child", lat: nil, lon: nil, parent_station: "station-1")
          ]
        )

      assert diags == []
      assert feed.stops["child"].lat == 41.0
      assert feed.stops["child"].lon == -74.0
    end
  end

  describe "level filtering" do
    test "only referenced levels are retained" do
      {feed, _} =
        load(
          stops: [FeedBuilder.stop(id: "s1", level_id: "L1")],
          levels: [
            FeedBuilder.level(level_id: "L1", level_index: 1.0),
            FeedBuilder.level(level_id: "L2", level_index: 2.0)
          ]
        )

      assert map_size(feed.levels) == 1
      assert feed.levels["L1"].index == 1.0
      refute Map.has_key?(feed.levels, "L2")
    end
  end

  describe "wheelchair boarding mapping" do
    test "maps known values" do
      {feed, _} =
        load(
          stops: [
            FeedBuilder.stop(id: "s0", wheelchair_boarding: 0),
            FeedBuilder.stop(id: "s1", wheelchair_boarding: 1),
            FeedBuilder.stop(id: "s2", wheelchair_boarding: 2)
          ]
        )

      assert feed.stops["s0"].wheelchair_boarding == :no_information
      assert feed.stops["s1"].wheelchair_boarding == :possible
      assert feed.stops["s2"].wheelchair_boarding == :not_possible
    end
  end

  describe "integer-like fields" do
    test "accepts integers, integral floats, Decimals, and trimmed strings" do
      for val <- [3, 3.0, Decimal.new("3"), " 3 "] do
        {feed, _} =
          load(
            stops: two_stops(),
            pathways: [FeedBuilder.pathway(pathway_id: "pw-1", stair_count: val)]
          )

        assert hd(feed.pathways).stair_count == 3
      end
    end
  end
end
