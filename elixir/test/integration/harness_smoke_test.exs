defmodule PathwaysRouter.Integration.HarnessSmokeTest do
  use ExUnit.Case, async: false

  @moduletag :jvm

  @capture_script Path.expand("../../../corpus/harness/capture.sh", __DIR__)

  setup do
    tmp = Path.join(System.tmp_dir!(), "harness_smoke_#{System.unique_integer([:positive])}")
    File.mkdir_p!(tmp)
    on_exit(fn -> File.rm_rf!(tmp) end)
    {:ok, tmp: tmp}
  end

  @tag timeout: 180_000
  test "capture.sh writes a well-formed expectation for a two-stop synthetic case", %{tmp: tmp} do
    case_dir = Path.join(tmp, "synthetic-two-stop")
    gtfs_dir = Path.join(case_dir, "gtfs")
    File.mkdir_p!(gtfs_dir)

    stops_txt = """
    stop_id,stop_name,stop_lat,stop_lon,location_type
    A,Stop A,40.0,-75.0,0
    B,Stop B,40.0001,-75.0001,0
    """

    pathways_txt = """
    pathway_id,pathway_mode,from_stop_id,to_stop_id,is_bidirectional,traversal_time
    PW1,1,A,B,1,60
    """

    agency_txt = """
    agency_id,agency_name,agency_url,agency_timezone
    TEST,Test Transit,https://example.com,America/New_York
    """

    routes_txt = """
    route_id,agency_id,route_short_name,route_long_name,route_type
    R1,TEST,R1,Test Route,3
    """

    trips_txt = """
    route_id,service_id,trip_id
    R1,S1,T1
    """

    stop_times_txt = """
    trip_id,arrival_time,departure_time,stop_id,stop_sequence
    T1,12:00:00,12:00:00,A,1
    T1,12:05:00,12:05:00,B,2
    """

    calendar_txt = """
    service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
    S1,1,1,1,1,1,1,1,20260101,20271231
    """

    zip_entries = [
      {~c"agency.txt", agency_txt},
      {~c"routes.txt", routes_txt},
      {~c"trips.txt", trips_txt},
      {~c"stop_times.txt", stop_times_txt},
      {~c"calendar.txt", calendar_txt},
      {~c"stops.txt", stops_txt},
      {~c"pathways.txt", pathways_txt}
    ]

    {:ok, {~c"gtfs.zip", archive}} = :zip.create(~c"gtfs.zip", zip_entries, [:memory])
    File.write!(Path.join(gtfs_dir, "gtfs.zip"), archive)

    query = %{
      "version" => 1,
      "id" => "smoke-two-stop",
      "execution" => "library",
      "request" => %{
        "from" => "A",
        "to" => "B",
        "wheelchair" => false,
        "preferences" => %{}
      },
      "contract_items" => ["C57"],
      "expected" => %{
        "source" => "otp-capture",
        "distance_tolerance_meters" => 0.0,
        "itinerary" => nil,
        "error" => nil
      }
    }

    query_path = Path.join(case_dir, "query.json")
    File.write!(query_path, Jason.encode!(query, pretty: true))

    jar_path =
      System.get_env("OTP_JAR_PATH") ||
        flunk("OTP_JAR_PATH must point to the real pinned OTP jar")

    java_home =
      System.get_env("OTP_JAVA_HOME") ||
        flunk("OTP_JAVA_HOME must point to the pinned Java 21 bin directory")

    env = [
      {"OTP_JAVA_HOME", java_home},
      {"OTP_JAR_PATH", jar_path}
    ]

    {output, exit_code} =
      System.cmd("bash", [@capture_script, case_dir], env: env, stderr_to_stdout: true)

    assert exit_code == 0, "capture.sh failed: #{output}"

    result = File.read!(query_path) |> Jason.decode!()

    expected = result["expected"]
    assert expected["source"] == "otp-capture"
    assert expected["error"] == nil

    itin = expected["itinerary"]
    assert itin["duration_seconds"] == 60
    assert is_number(itin["distance_meters"])
    assert itin["generalized_cost"] == 120
    assert is_list(itin["steps"])
  end
end
