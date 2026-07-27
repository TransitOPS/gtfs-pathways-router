defmodule PathwaysRouter.Integration.HarnessSmokeTest do
  use ExUnit.Case, async: false

  @moduletag :jvm

  @capture_script Path.expand("../../../corpus/harness/capture.sh", __DIR__)
  @pin_file Path.expand("../../../corpus/otp-pin.json", __DIR__)

  setup do
    tmp = Path.join(System.tmp_dir!(), "harness_smoke_#{System.unique_integer([:positive])}")
    File.mkdir_p!(tmp)
    on_exit(fn -> File.rm_rf!(tmp) end)
    {:ok, tmp: tmp}
  end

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

    File.write!(Path.join(gtfs_dir, "stops.txt"), stops_txt)
    File.write!(Path.join(gtfs_dir, "pathways.txt"), pathways_txt)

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

    pin = Jason.decode!(File.read!(@pin_file))
    jar_path = pin["jar"]
    java_home = System.get_env("OTP_JAVA_HOME") || find_java_home()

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

    if expected["error"] == nil do
      itin = expected["itinerary"]
      assert is_integer(itin["duration_seconds"])
      assert is_number(itin["distance_meters"])
      assert is_integer(itin["generalized_cost"])
      assert is_list(itin["steps"])
      assert itin["duration_seconds"] > 0
    else
      assert expected["error"] == "no_route"
    end
  end

  defp find_java_home do
    case System.cmd("bash", ["-c", "dirname $(dirname $(readlink -f $(which java)))"],
           stderr_to_stdout: true
         ) do
      {path, 0} -> String.trim(path)
      _ -> "/usr"
    end
  end
end
