defmodule PathwaysRouter.Dev.Differential.OTPOracleTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Dev.Differential.OTPOracle

  setup do
    tmp =
      Path.join(
        System.tmp_dir!(),
        "otp_oracle_test_#{System.unique_integer([:positive, :monotonic])}"
      )

    on_exit(fn -> File.rm_rf!(tmp) end)
    %{tmp: tmp}
  end

  test "materializes a valid GTFS archive and ordered capture queries", %{tmp: tmp} do
    feed = %{
      stops: [
        %{
          id: "A",
          name: "A, \"quoted\"",
          code: nil,
          lat: 40.0,
          lon: -75.0,
          location_type: 0,
          wheelchair_boarding: 1,
          level_id: "L1",
          parent_station: nil
        },
        %{
          id: "B",
          name: "Boarding area",
          code: nil,
          lat: 40.0001,
          lon: -75.0001,
          location_type: 4,
          wheelchair_boarding: 1,
          level_id: "L1",
          parent_station: nil
        }
      ],
      pathways: [
        %{
          pathway_id: "P1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0,
          stair_count: 0,
          max_slope: 0.0,
          signposted_as: "Platform, B",
          reversed_signposted_as: nil
        }
      ],
      levels: [%{level_id: "L1", level_index: 1.0, level_name: "Mezzanine"}]
    }

    queries = [
      %{from: "A", to: "B"},
      %{from: "B", to: "A", wheelchair: true}
    ]

    query_paths = OTPOracle.materialize_case!(tmp, feed, queries)

    assert Enum.map(query_paths, &Path.basename/1) == ["query-0001.json", "query-0002.json"]
    assert get_in(Jason.decode!(File.read!(hd(query_paths))), ["request", "from"]) == "A"
    assert get_in(Jason.decode!(File.read!(List.last(query_paths))), ["request", "wheelchair"])

    {:ok, files} = :zip.list_dir(String.to_charlist(Path.join([tmp, "gtfs", "gtfs.zip"])))

    names =
      files
      |> Enum.flat_map(fn
        {:zip_file, name, _, _, _, _} -> [List.to_string(name)]
        _other -> []
      end)

    assert "agency.txt" in names
    assert "calendar.txt" in names
    assert "stops.txt" in names
    assert "pathways.txt" in names

    {:ok, [{_, stops_csv}]} =
      :zip.extract(
        String.to_charlist(Path.join([tmp, "gtfs", "gtfs.zip"])),
        [:memory, file_list: [~c"stops.txt"]]
      )

    assert stops_csv =~ ~s("A, ""quoted""")
    assert stops_csv =~ "OTP_PARENT_B,Parent for B,,40.0001,-75.0001,0,OTP_STATION"
    assert stops_csv =~ "B,Boarding area,,40.0001,-75.0001,4,OTP_PARENT_B"
  end
end
