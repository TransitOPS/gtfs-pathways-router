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
    test ":ill_formed_id carries the message the spec mandates" do
      {_feed, [diagnostic]} = load(stops: [FeedBuilder.stop(id: <<0xFF>>)], pathways: [])

      assert diagnostic.code == :ill_formed_id
      assert diagnostic.message == "Entity id is not valid UTF-8"
    end

    test ":ill_formed_id drops non-binary ids instead of aborting the build" do
      {feed, diags} =
        load(
          stops: [
            FeedBuilder.stop(id: "s1"),
            FeedBuilder.stop(id: 123),
            FeedBuilder.stop(id: nil)
          ],
          pathways: []
        )

      assert Enum.map(diags, & &1.code) == [:ill_formed_id, :ill_formed_id]
      assert Map.keys(feed.stops) == ["s1"]
    end

    test ":ill_formed_id drops invalid stop, pathway, and level entities" do
      invalid_id = <<0xFF>>

      {feed, diags} =
        load(
          stops: [
            FeedBuilder.stop(id: "s1", level_id: "L1"),
            FeedBuilder.stop(id: "s2", level_id: "L1"),
            FeedBuilder.stop(id: invalid_id)
          ],
          pathways: [
            FeedBuilder.pathway(pathway_id: "pw-good"),
            FeedBuilder.pathway(pathway_id: invalid_id)
          ],
          levels: [
            FeedBuilder.level(level_id: "L1"),
            FeedBuilder.level(level_id: invalid_id)
          ]
        )

      assert [
               %Diagnostic{
                 severity: :warning,
                 code: :ill_formed_id,
                 entity_type: "stop",
                 entity_id: nil
               },
               %Diagnostic{
                 severity: :warning,
                 code: :ill_formed_id,
                 entity_type: "pathway",
                 entity_id: nil
               },
               %Diagnostic{
                 severity: :warning,
                 code: :ill_formed_id,
                 entity_type: "level",
                 entity_id: nil
               }
             ] = diags

      refute Map.has_key?(feed.stops, invalid_id)
      refute Enum.any?(feed.pathways, &(&1.pathway_id == invalid_id))
      refute Map.has_key?(feed.levels, invalid_id)
    end

    test "public planning composition keeps valid routes while dropping ill-formed entities" do
      invalid_id = <<0xFF>>

      assert {:ok, itinerary,
              [
                %Diagnostic{
                  severity: :warning,
                  code: :ill_formed_id,
                  entity_type: "stop",
                  entity_id: nil
                }
              ]} =
               PathwaysRouter.plan(
                 [
                   stops: [
                     FeedBuilder.stop(id: "A", lat: 40.0, lon: -75.0),
                     FeedBuilder.stop(id: "B", lat: 40.1, lon: -75.1),
                     FeedBuilder.stop(id: invalid_id)
                   ],
                   pathways: [
                     FeedBuilder.pathway(
                       pathway_id: "A-to-B",
                       from_stop_id: "A",
                       to_stop_id: "B",
                       traversal_time: 60,
                       length: 80.0
                     )
                   ],
                   levels: []
                 ],
                 from: "A",
                 to: "B"
               )

      assert itinerary.duration_seconds == 60
    end

    test "ill-formed reference fields retain the missing-endpoint diagnostic path" do
      invalid_id = <<0xFF>>

      assert {:ok, _itinerary,
              [
                %Diagnostic{
                  code: :missing_endpoint,
                  entity_type: "pathway",
                  entity_id: "bad-reference"
                }
              ]} =
               PathwaysRouter.plan(
                 [
                   stops: [
                     FeedBuilder.stop(id: "A", lat: 40.0, lon: -75.0),
                     FeedBuilder.stop(id: "B", lat: 40.1, lon: -75.1)
                   ],
                   pathways: [
                     FeedBuilder.pathway(
                       pathway_id: "bad-reference",
                       from_stop_id: invalid_id,
                       to_stop_id: "B"
                     ),
                     FeedBuilder.pathway(
                       pathway_id: "A-to-B",
                       from_stop_id: "A",
                       to_stop_id: "B"
                     )
                   ],
                   levels: []
                 ],
                 from: "A",
                 to: "B"
               )
    end

    @tag contract: ["C6"]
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

    @tag contract: ["C10"]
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

    test ":invalid_wheelchair_boarding covers present non-integer values" do
      for raw <- ["abc", 1.5, true] do
        {feed, diags} =
          load(stops: [FeedBuilder.stop(id: "s1", wheelchair_boarding: raw)])

        assert [
                 %Diagnostic{
                   code: :invalid_wheelchair_boarding,
                   entity_id: "s1",
                   detail: %{raw_value: ^raw}
                 }
               ] = diags

        assert feed.stops["s1"].wheelchair_boarding == :no_information
      end
    end

    @tag contract: ["C16"]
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
    @tag contract: ["C1", "C12"]
    test "reads every in-scope pathway and station-element field" do
      stops = [
        FeedBuilder.stop(
          id: "s1",
          name: "Platform",
          code: "P1",
          desc: "Northbound platform",
          lat: 40.0,
          lon: -75.0,
          wheelchair_boarding: 1,
          level_id: "L1",
          parent_station: "station"
        ),
        FeedBuilder.stop(id: "s2", lat: 40.1, lon: -75.1)
      ]

      pathways = [
        FeedBuilder.pathway(
          pathway_id: "pw-all",
          pathway_mode: 2,
          from_stop_id: "s1",
          to_stop_id: "s2",
          signposted_as: "Northbound",
          reversed_signposted_as: "Exit",
          is_bidirectional: 1,
          traversal_time: 12,
          length: 34.5,
          stair_count: 6,
          max_slope: 0.125
        )
      ]

      {feed, []} =
        load(
          stops: [FeedBuilder.station(id: "station") | stops],
          pathways: pathways,
          levels: [FeedBuilder.level(level_id: "L1", level_index: 1.0)]
        )

      stop = feed.stops["s1"]

      assert stop == %PathwaysRouter.Feed.Stop{
               id: "s1",
               name: "Platform",
               code: "P1",
               desc: "Northbound platform",
               lat: 40.0,
               lon: -75.0,
               location_type: 0,
               wheelchair_boarding: :possible,
               level_id: "L1",
               parent_station: "station"
             }

      [pathway] = feed.pathways
      assert pathway.pathway_id == "pw-all"
      assert pathway.mode == :stairs
      assert pathway.from_stop_id == "s1"
      assert pathway.to_stop_id == "s2"
      assert pathway.signposted_as == "Northbound"
      assert pathway.reversed_signposted_as == "Exit"
      assert pathway.bidirectional?
      assert pathway.traversal_time == 12
      assert pathway.length == 34.5
      assert pathway.stair_count == 6
      assert pathway.max_slope == 0.125
    end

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

    @tag contract: ["C9"]
    test "multiple pathways reuse the same station-element entries" do
      {feed, []} =
        load(
          stops: two_stops(),
          pathways: [
            FeedBuilder.pathway(pathway_id: "pw-1", from_stop_id: "s1", to_stop_id: "s2"),
            FeedBuilder.pathway(pathway_id: "pw-2", from_stop_id: "s1", to_stop_id: "s2")
          ]
        )

      assert map_size(feed.stops) == 2
      assert Enum.map(feed.pathways, & &1.from_stop_id) == ["s1", "s1"]
      assert Enum.map(feed.pathways, & &1.to_stop_id) == ["s2", "s2"]
    end
  end

  describe "numeric normalization" do
    @tag contract: ["C4"]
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

    @tag contract: ["C105"]
    test "pathway numerics retain raw values without preference normalization" do
      {feed, []} =
        load(
          stops: two_stops(),
          pathways: [
            FeedBuilder.pathway(
              pathway_id: "pw-raw",
              from_stop_id: "s1",
              to_stop_id: "s2",
              traversal_time: 7,
              length: 1.335,
              stair_count: 3,
              max_slope: 0.0915
            )
          ]
        )

      [pathway] = feed.pathways
      assert pathway.traversal_time === 7
      assert pathway.length === 1.335
      assert pathway.stair_count === 3
      assert pathway.max_slope === 0.0915
    end

    @tag contract: ["C4"]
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
    @tag contract: ["C6"]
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
    @tag contract: ["C3"]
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

    @tag contract: ["C3"]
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
    @tag contract: ["C7"]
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
    @tag contract: ["C14"]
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
    test "reads canonical stop_lat and stop_lon atom or string keys" do
      for row <- [
            %{id: "s1", stop_lat: 41.5, stop_lon: -73.5},
            %{"id" => "s1", "stop_lat" => "41.5", "stop_lon" => "-73.5"}
          ] do
        {feed, []} = load(stops: [row])

        assert feed.stops["s1"].lat == 41.5
        assert feed.stops["s1"].lon == -73.5
      end
    end

    @tag contract: ["C16"]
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
    @tag contract: ["C17"]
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
    @tag contract: ["C10", "C11"]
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

    @tag contract: ["C11"]
    test "nil wheelchair boarding defaults to no information" do
      {feed, []} =
        load(stops: [FeedBuilder.stop(id: "s0", wheelchair_boarding: nil)])

      assert feed.stops["s0"].wheelchair_boarding == :no_information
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
