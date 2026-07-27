defmodule PathwaysRouter.Feed.CSVTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Feed

  @tmp_dir Path.join(System.tmp_dir!(), "pathways_router_csv_test")

  setup do
    File.mkdir_p!(@tmp_dir)
    on_exit(fn -> File.rm_rf!(@tmp_dir) end)
    :ok
  end

  describe "load_files/1" do
    test "three CSV files produce the same Feed as equivalent row maps" do
      stops_csv = """
      stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,level_id,wheelchair_boarding
      ENT1,Entrance,40.0,-75.0,2,,,\r
      PLAT1,Platform,40.0001,-75.0001,0,,,0\r
      """

      pathways_csv = """
      pathway_id,pathway_mode,from_stop_id,to_stop_id,is_bidirectional,traversal_time,length,stair_count,max_slope,signposted_as,reversed_signposted_as
      PW1,1,ENT1,PLAT1,1,60,80.0,0,0.0,,\r
      """

      levels_csv = """
      level_id,level_index,level_name
      L0,0.0,Ground\r
      """

      File.write!(Path.join(@tmp_dir, "stops.txt"), stops_csv)
      File.write!(Path.join(@tmp_dir, "pathways.txt"), pathways_csv)
      File.write!(Path.join(@tmp_dir, "levels.txt"), levels_csv)

      assert {:ok, %Feed{} = csv_feed, csv_diags} = PathwaysRouter.load_files(@tmp_dir)

      row_stops = [
        %{
          id: "ENT1",
          name: "Entrance",
          lat: "40.0",
          lon: "-75.0",
          location_type: "2",
          parent_station: "",
          level_id: "",
          wheelchair_boarding: ""
        },
        %{
          id: "PLAT1",
          name: "Platform",
          lat: "40.0001",
          lon: "-75.0001",
          location_type: "0",
          parent_station: "",
          level_id: "",
          wheelchair_boarding: "0"
        }
      ]

      row_pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: "1",
          from_stop_id: "ENT1",
          to_stop_id: "PLAT1",
          is_bidirectional: "1",
          traversal_time: "60",
          length: "80.0",
          stair_count: "0",
          max_slope: "0.0",
          signposted_as: "",
          reversed_signposted_as: ""
        }
      ]

      {:ok, row_feed, row_diags} =
        PathwaysRouter.load(stops: row_stops, pathways: row_pathways, levels: [])

      assert csv_feed.stops == row_feed.stops
      assert csv_feed.pathways == row_feed.pathways
      assert csv_feed.levels == row_feed.levels
      assert csv_diags == row_diags
    end

    test "returns file_error for missing file" do
      empty_dir = Path.join(@tmp_dir, "empty")
      File.mkdir_p!(empty_dir)

      assert {:error, {:file_error, _path, :enoent}} = PathwaysRouter.load_files(empty_dir)
    end

    test "unrecognized headers remain strings and do not allocate atoms" do
      header = "untrusted_csv_header_#{System.unique_integer([:positive])}"
      assert_raise ArgumentError, fn -> String.to_existing_atom(header) end

      File.write!(
        Path.join(@tmp_dir, "stops.txt"),
        "stop_id,stop_lat,stop_lon,#{header}\nS1,40.0,-75.0,value\n"
      )

      File.write!(
        Path.join(@tmp_dir, "pathways.txt"),
        "pathway_id,pathway_mode,from_stop_id,to_stop_id\n"
      )

      File.write!(Path.join(@tmp_dir, "levels.txt"), "level_id,level_index\n")

      assert {:ok, %Feed{}, []} = PathwaysRouter.load_files(@tmp_dir)
      assert_raise ArgumentError, fn -> String.to_existing_atom(header) end
    end
  end
end
