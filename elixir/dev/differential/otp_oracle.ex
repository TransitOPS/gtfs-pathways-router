defmodule PathwaysRouter.Dev.Differential.OTPOracle do
  @moduledoc false

  @capture_script Path.expand("../../../corpus/harness/capture.sh", __DIR__)

  @type oracle_result :: {:ok, map()} | {:error, term()}

  @spec query_batch(map(), [map()], Path.t(), Path.t()) ::
          {:ok, [oracle_result()]} | {:error, term()}
  def query_batch(feed, queries, jar, java_home) do
    case_dir =
      Path.join(
        System.tmp_dir!(),
        "pathways-diff-#{System.unique_integer([:positive, :monotonic])}"
      )

    try do
      query_paths = materialize_case!(case_dir, feed, queries)

      env = [
        {"OTP_JAR_PATH", jar},
        {"OTP_JAVA_HOME", java_home}
      ]

      case System.cmd("bash", [@capture_script, case_dir],
             env: env,
             stderr_to_stdout: true
           ) do
        {_output, 0} ->
          {:ok, Enum.map(query_paths, &read_result!/1)}

        {output, status} ->
          {:error, {:capture_failed, status, capture_error(output)}}
      end
    rescue
      error -> {:error, {:oracle_exception, Exception.message(error)}}
    after
      File.rm_rf(case_dir)
    end
  end

  defp capture_error(output) do
    output
    |> String.trim()
    |> String.split("\n")
    |> Enum.take(-80)
    |> Enum.join("\n")
  end

  @doc false
  @spec materialize_case!(Path.t(), map(), [map()]) :: [Path.t()]
  def materialize_case!(case_dir, feed, queries) do
    gtfs_dir = Path.join(case_dir, "gtfs")
    File.mkdir_p!(gtfs_dir)

    entries = gtfs_entries(feed)
    {:ok, {_name, archive}} = :zip.create(~c"gtfs.zip", entries, [:memory])
    File.write!(Path.join(gtfs_dir, "gtfs.zip"), archive)

    queries
    |> Enum.with_index(1)
    |> Enum.map(fn {query, index} ->
      query_path =
        Path.join(
          case_dir,
          "query-#{index |> Integer.to_string() |> String.pad_leading(4, "0")}.json"
        )

      File.write!(query_path, query_json(query, index))
      query_path
    end)
  end

  defp gtfs_entries(feed) do
    [
      {~c"agency.txt",
       csv(
         ~w(agency_id agency_name agency_url agency_timezone),
         [["DIFF", "Differential Transit", "https://example.invalid", "America/New_York"]]
       )},
      {~c"routes.txt",
       csv(
         ~w(route_id agency_id route_short_name route_long_name route_type),
         [["R1", "DIFF", "R1", "Differential Route", 3]]
       )},
      {~c"trips.txt", csv(~w(route_id service_id trip_id), [["R1", "S1", "T1"]])},
      {~c"stop_times.txt", stop_times_csv(feed.stops)},
      {~c"calendar.txt",
       csv(
         ~w(service_id monday tuesday wednesday thursday friday saturday sunday start_date end_date),
         [["S1", 1, 1, 1, 1, 1, 1, 1, "20260101", "20271231"]]
       )},
      {~c"stops.txt", stops_csv(feed.stops)},
      {~c"pathways.txt", pathways_csv(feed.pathways)},
      {~c"levels.txt", levels_csv(feed.levels)}
    ]
  end

  defp stop_times_csv(stops) do
    platform_ids =
      stops
      |> Enum.filter(&(&1.location_type == 0))
      |> Enum.map(& &1.id)

    stop_ids = ["OTP_SERVICE_A" | platform_ids] ++ ["OTP_SERVICE_B"]

    rows =
      stop_ids
      |> Enum.with_index(1)
      |> Enum.map(fn {stop_id, sequence} ->
        time =
          "12:#{sequence |> Kernel.*(2) |> Integer.to_string() |> String.pad_leading(2, "0")}:00"

        ["T1", time, time, stop_id, sequence]
      end)

    csv(~w(trip_id arrival_time departure_time stop_id stop_sequence), rows)
  end

  defp stops_csv(stops) do
    headers =
      ~w(stop_id stop_name stop_code stop_lat stop_lon location_type parent_station wheelchair_boarding level_id)

    boarding_area_parents =
      stops
      |> Enum.filter(&(&1.location_type == 4))
      |> Enum.map(fn stop ->
        [
          "OTP_PARENT_#{stop.id}",
          "Parent for #{stop.id}",
          "",
          stop.lat,
          stop.lon,
          0,
          "OTP_STATION",
          stop[:wheelchair_boarding] || 0,
          stop[:level_id] || ""
        ]
      end)

    rows =
      [
        ["OTP_STATION", "Differential Station", "", 40.0, -75.0, 1, "", 0, ""],
        [
          "OTP_SERVICE_A",
          "Service A",
          "",
          40.0,
          -75.0,
          0,
          "OTP_STATION",
          1,
          ""
        ],
        [
          "OTP_SERVICE_B",
          "Service B",
          "",
          40.0001,
          -75.0001,
          0,
          "OTP_STATION",
          1,
          ""
        ]
      ] ++
        boarding_area_parents ++
        Enum.map(stops, fn stop ->
          [
            stop.id,
            stop[:name] || "",
            stop[:code] || "",
            stop.lat,
            stop.lon,
            stop.location_type,
            otp_parent(stop),
            stop[:wheelchair_boarding] || 0,
            stop[:level_id] || ""
          ]
        end)

    csv(headers, rows)
  end

  defp otp_parent(%{location_type: 4, id: id}), do: "OTP_PARENT_#{id}"
  defp otp_parent(_stop), do: "OTP_STATION"

  defp pathways_csv(pathways) do
    headers =
      ~w(pathway_id pathway_mode from_stop_id to_stop_id is_bidirectional traversal_time length stair_count max_slope signposted_as reversed_signposted_as)

    rows =
      Enum.map(pathways, fn pathway ->
        [
          pathway.pathway_id,
          pathway.pathway_mode,
          pathway.from_stop_id,
          pathway.to_stop_id,
          pathway.is_bidirectional,
          pathway[:traversal_time] || "",
          pathway[:length] || "",
          pathway[:stair_count] || 0,
          pathway[:max_slope] || "",
          pathway[:signposted_as] || "",
          pathway[:reversed_signposted_as] || ""
        ]
      end)

    csv(headers, rows)
  end

  defp levels_csv(levels) do
    rows =
      Enum.map(levels, fn level ->
        [level.level_id, level.level_index, level[:level_name] || ""]
      end)

    csv(~w(level_id level_index level_name), rows)
  end

  defp csv(headers, rows) do
    ([headers] ++ rows)
    |> Enum.map(fn row -> Enum.map_join(row, ",", &escape_csv/1) end)
    |> Enum.join("\n")
    |> Kernel.<>("\n")
  end

  defp escape_csv(nil), do: ""

  defp escape_csv(value) do
    string = to_string(value)

    if String.contains?(string, [",", "\"", "\n", "\r"]) do
      "\"" <> String.replace(string, "\"", "\"\"") <> "\""
    else
      string
    end
  end

  defp query_json(query, index) do
    %{
      "version" => 1,
      "id" => "differential-#{index}",
      "execution" => "library",
      "request" => %{
        "from" => Map.fetch!(query, :from),
        "to" => Map.fetch!(query, :to),
        "wheelchair" => Map.get(query, :wheelchair, false),
        "preferences" => %{}
      },
      "contract_items" => ["C57"],
      "expected" => %{
        "source" => "otp-capture",
        "distance_tolerance_meters" => 1.0,
        "itinerary" => nil,
        "error" => nil
      }
    }
    |> Jason.encode!(pretty: true)
  end

  defp read_result!(query_path) do
    expected =
      query_path
      |> File.read!()
      |> Jason.decode!()
      |> Map.fetch!("expected")

    case expected do
      %{"error" => error} when not is_nil(error) ->
        {:error, error}

      %{"itinerary" => itinerary} when is_map(itinerary) ->
        {:ok,
         %{
           duration_seconds: itinerary["duration_seconds"],
           distance_meters: itinerary["distance_meters"],
           generalized_cost: itinerary["generalized_cost"],
           steps:
             Enum.map(itinerary["steps"] || [], fn step ->
               %{
                 relative_direction: step["relative_direction"],
                 street_name: step["street_name"],
                 distance_meters: step["distance_meters"]
               }
             end)
         }}

      _ ->
        {:error, :invalid_capture_result}
    end
  end
end
