defmodule PathwaysRouter.Integration.CsvRoundTripTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.FeedBuilder

  @tmp_dir Path.join(System.tmp_dir!(), "pathways_router_integration_csv")

  setup do
    File.mkdir_p!(@tmp_dir)
    on_exit(fn -> File.rm_rf!(@tmp_dir) end)
    :ok
  end

  test "load_files → build → plan matches the row-fed equivalent" do
    stops_csv = """
    stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,level_id,wheelchair_boarding
    ENT1,Entrance,40.0,-75.0,2,,,0\r
    PLAT1,Platform,40.0001,-75.0001,0,,,0\r
    PLAT2,Platform 2,40.0002,-75.0002,0,,,0\r
    """

    pathways_csv = """
    pathway_id,pathway_mode,from_stop_id,to_stop_id,is_bidirectional,traversal_time,length,stair_count,max_slope,signposted_as,reversed_signposted_as
    PW1,1,ENT1,PLAT1,1,60,80.0,0,0.0,,\r
    PW2,1,PLAT1,PLAT2,1,45,50.0,0,0.0,,\r
    """

    levels_csv = """
    level_id,level_index,level_name
    L0,0.0,Ground\r
    """

    File.write!(Path.join(@tmp_dir, "stops.txt"), stops_csv)
    File.write!(Path.join(@tmp_dir, "pathways.txt"), pathways_csv)
    File.write!(Path.join(@tmp_dir, "levels.txt"), levels_csv)

    {:ok, feed, csv_diags} = PathwaysRouter.load_files(@tmp_dir)
    {:ok, graph, build_diags} = PathwaysRouter.build(feed)
    csv_all_diags = csv_diags ++ build_diags

    {:ok, csv_itinerary} = PathwaysRouter.plan(graph, from: "ENT1", to: "PLAT2")

    row_stops = [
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
      )
    ]

    row_pathways = [
      FeedBuilder.pathway(
        pathway_id: "PW1",
        from_stop_id: "ENT1",
        to_stop_id: "PLAT1",
        is_bidirectional: 1,
        traversal_time: 60,
        length: 80.0
      ),
      FeedBuilder.pathway(
        pathway_id: "PW2",
        from_stop_id: "PLAT1",
        to_stop_id: "PLAT2",
        is_bidirectional: 1,
        traversal_time: 45,
        length: 50.0
      )
    ]

    {:ok, row_itinerary, row_diags} =
      PathwaysRouter.plan(
        [stops: row_stops, pathways: row_pathways, levels: []],
        from: "ENT1",
        to: "PLAT2"
      )

    assert csv_itinerary.duration_seconds == row_itinerary.duration_seconds
    assert csv_itinerary.distance_meters == row_itinerary.distance_meters
    assert csv_itinerary.generalized_cost == row_itinerary.generalized_cost
    assert csv_itinerary.steps == row_itinerary.steps

    assert csv_itinerary.duration_seconds == 105
    assert csv_itinerary.distance_meters == 130.0

    assert csv_all_diags == []
    assert row_diags == []
  end

  test "CSV with diagnostics produces same itinerary as equivalent faulty rows" do
    stops_csv = """
    stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,level_id,wheelchair_boarding
    A,Stop A,40.0,-75.0,0,,,0\r
    B,Stop B,40.0001,-75.0001,0,,,0\r
    """

    pathways_csv = """
    pathway_id,pathway_mode,from_stop_id,to_stop_id,is_bidirectional,traversal_time,length,stair_count,max_slope,signposted_as,reversed_signposted_as
    ,1,A,B,1,30,40.0,0,0.0,,\r
    PW-GOOD,1,A,B,1,50,60.0,0,0.0,,\r
    """

    levels_csv = """
    level_id,level_index,level_name
    """

    File.write!(Path.join(@tmp_dir, "stops.txt"), stops_csv)
    File.write!(Path.join(@tmp_dir, "pathways.txt"), pathways_csv)
    File.write!(Path.join(@tmp_dir, "levels.txt"), levels_csv)

    {:ok, feed, csv_diags} = PathwaysRouter.load_files(@tmp_dir)
    {:ok, graph, _} = PathwaysRouter.build(feed)
    {:ok, csv_itinerary} = PathwaysRouter.plan(graph, from: "A", to: "B")

    assert Enum.any?(csv_diags, &(&1.code == :blank_pathway_id))

    row_stops = [
      FeedBuilder.stop(id: "A", name: "Stop A", lat: 40.0, lon: -75.0),
      FeedBuilder.stop(id: "B", name: "Stop B", lat: 40.0001, lon: -75.0001)
    ]

    row_pathways = [
      FeedBuilder.pathway(pathway_id: "", from_stop_id: "A", to_stop_id: "B", traversal_time: 30),
      FeedBuilder.pathway(
        pathway_id: "PW-GOOD",
        from_stop_id: "A",
        to_stop_id: "B",
        is_bidirectional: 1,
        traversal_time: 50,
        length: 60.0
      )
    ]

    {:ok, row_itinerary, row_diags} =
      PathwaysRouter.plan(
        [stops: row_stops, pathways: row_pathways, levels: []],
        from: "A",
        to: "B"
      )

    assert csv_itinerary == row_itinerary
    assert Enum.any?(row_diags, &(&1.code == :blank_pathway_id))
  end
end
