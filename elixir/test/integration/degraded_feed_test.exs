defmodule PathwaysRouter.Integration.DegradedFeedTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Diagnostic
  alias PathwaysRouter.FeedBuilder

  describe "five simultaneous faults" do
    setup do
      stops = [
        FeedBuilder.stop(id: "ENT1", name: "Entrance", lat: 40.0, lon: -75.0, location_type: 2),
        FeedBuilder.stop(
          id: "PLAT1",
          name: "Platform",
          lat: 40.0001,
          lon: -75.0001,
          location_type: 0
        ),
        FeedBuilder.stop(
          id: "PLAT2",
          name: "Platform 2",
          lat: 40.0002,
          lon: -75.0002,
          location_type: 0
        ),
        FeedBuilder.station(id: "STN1", name: "Station", lat: 40.0, lon: -75.0, location_type: 1),
        FeedBuilder.stop(id: "NOCOORD", name: "No Coord", lat: nil, lon: nil, location_type: 0),
        FeedBuilder.stop(
          id: "BA1",
          name: "Boarding Area",
          lat: 40.0003,
          lon: -75.0003,
          location_type: 4,
          parent_station: nil
        )
      ]

      pathways = [
        FeedBuilder.pathway(
          pathway_id: "",
          from_stop_id: "ENT1",
          to_stop_id: "PLAT1",
          traversal_time: 30
        ),
        FeedBuilder.pathway(
          pathway_id: "PW-MISSING",
          from_stop_id: "ENT1",
          to_stop_id: "GHOST",
          traversal_time: 30
        ),
        FeedBuilder.pathway(
          pathway_id: "PW-STATION",
          from_stop_id: "ENT1",
          to_stop_id: "STN1",
          traversal_time: 30
        ),
        FeedBuilder.pathway(
          pathway_id: "PW-GOOD",
          from_stop_id: "ENT1",
          to_stop_id: "PLAT1",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        ),
        FeedBuilder.pathway(
          pathway_id: "PW-GOOD2",
          from_stop_id: "PLAT1",
          to_stop_id: "PLAT2",
          is_bidirectional: 1,
          traversal_time: 45,
          length: 50.0
        )
      ]

      {:ok, stops: stops, pathways: pathways}
    end

    test "emits all expected diagnostics and routes the unaffected portion", ctx do
      assert {:ok, itinerary, diags} =
               PathwaysRouter.plan(
                 [stops: ctx.stops, pathways: ctx.pathways, levels: []],
                 from: "ENT1",
                 to: "PLAT2"
               )

      codes = Enum.map(diags, & &1.code)

      assert :blank_pathway_id in codes
      assert :invalid_endpoint_location_type in codes
      assert :missing_coordinate in codes
      assert :orphan_boarding_area in codes
      assert :missing_endpoint in codes

      assert itinerary.duration_seconds == 105
      assert itinerary.distance_meters == 130.0
      assert length(itinerary.steps) > 0
    end

    test "diagnostics carry correct entity IDs", ctx do
      assert {:ok, _itinerary, diags} =
               PathwaysRouter.plan(
                 [stops: ctx.stops, pathways: ctx.pathways, levels: []],
                 from: "ENT1",
                 to: "PLAT2"
               )

      by_code = Map.new(diags, &{&1.code, &1})

      assert %Diagnostic{entity_type: "pathway"} = by_code[:blank_pathway_id]
      assert %Diagnostic{entity_id: "PW-STATION"} = by_code[:invalid_endpoint_location_type]
      assert %Diagnostic{entity_id: "NOCOORD"} = by_code[:missing_coordinate]
      assert %Diagnostic{entity_id: "BA1"} = by_code[:orphan_boarding_area]
      assert %Diagnostic{entity_id: "PW-MISSING"} = by_code[:missing_endpoint]
    end
  end

  describe "interacting faults" do
    test "pathway to a coordinate-less stop emits both diagnostics and drops only that edge" do
      stops = [
        FeedBuilder.stop(id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0),
        FeedBuilder.stop(id: "B", name: "B", lat: nil, lon: nil, location_type: 0),
        FeedBuilder.stop(id: "C", name: "C", lat: 40.0002, lon: -75.0002, location_type: 0)
      ]

      pathways = [
        FeedBuilder.pathway(
          pathway_id: "PW-AB",
          from_stop_id: "A",
          to_stop_id: "B",
          traversal_time: 30
        ),
        FeedBuilder.pathway(
          pathway_id: "PW-AC",
          from_stop_id: "A",
          to_stop_id: "C",
          is_bidirectional: 1,
          traversal_time: 50,
          length: 60.0
        )
      ]

      assert {:ok, itinerary, diags} =
               PathwaysRouter.plan(
                 [stops: stops, pathways: pathways, levels: []],
                 from: "A",
                 to: "C"
               )

      codes = Enum.map(diags, & &1.code)
      assert :missing_coordinate in codes
      assert :missing_endpoint in codes

      coord_diag = Enum.find(diags, &(&1.code == :missing_coordinate))
      assert coord_diag.entity_id == "B"

      endpoint_diag = Enum.find(diags, &(&1.code == :missing_endpoint))
      assert endpoint_diag.entity_id == "PW-AB"

      assert itinerary.duration_seconds == 50
      assert itinerary.distance_meters == 60.0
    end

    test "no path to the coordinate-less stop" do
      stops = [
        FeedBuilder.stop(id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0),
        FeedBuilder.stop(id: "B", name: "B", lat: nil, lon: nil, location_type: 0)
      ]

      pathways = [
        FeedBuilder.pathway(
          pathway_id: "PW-AB",
          from_stop_id: "A",
          to_stop_id: "B",
          traversal_time: 30
        )
      ]

      assert {:error, {:unknown_element, "B"}, diags} =
               PathwaysRouter.plan(
                 [stops: stops, pathways: pathways, levels: []],
                 from: "A",
                 to: "B"
               )

      codes = Enum.map(diags, & &1.code)
      assert :missing_coordinate in codes
    end
  end
end
