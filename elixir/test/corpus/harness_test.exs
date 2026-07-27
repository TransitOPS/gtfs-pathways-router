defmodule PathwaysRouter.Corpus.HarnessTest do
  use ExUnit.Case, async: true

  @capture_script Path.expand("../../../corpus/harness/capture.sh", __DIR__)
  @fetch_script Path.expand("../../../corpus/harness/fetch-external.sh", __DIR__)
  @prepare_script Path.expand("../../../corpus/harness/prepare-septa-olney.sh", __DIR__)

  setup do
    tmp = Path.join(System.tmp_dir!(), "harness_test_#{System.unique_integer([:positive])}")
    File.mkdir_p!(tmp)
    on_exit(fn -> File.rm_rf!(tmp) end)
    {:ok, tmp: tmp}
  end

  describe "capture.sh guard 1: hand-computed refusal" do
    test "exits non-zero and changes nothing when target has hand-computed expectation", %{
      tmp: tmp
    } do
      case_dir = Path.join(tmp, "case-'001")
      File.mkdir_p!(case_dir)

      query = %{
        "version" => 1,
        "id" => "hand-computed-case",
        "execution" => "library",
        "request" => %{"from" => "A", "to" => "B", "wheelchair" => false, "preferences" => %{}},
        "contract_items" => ["C57"],
        "expected" => %{
          "source" => "hand-computed",
          "distance_tolerance_meters" => 0.0,
          "itinerary" => %{
            "duration_seconds" => 60,
            "distance_meters" => 100.0,
            "generalized_cost" => 120,
            "steps" => []
          },
          "error" => nil
        }
      }

      query_path = Path.join(case_dir, "query.json")
      File.write!(query_path, Jason.encode!(query, pretty: true))

      env = [{"OTP_JAR_PATH", ""}, {"OTP_JAVA_HOME", ""}]

      {output, exit_code} =
        System.cmd("bash", [@capture_script, case_dir], env: env, stderr_to_stdout: true)

      assert exit_code != 0
      assert output =~ "hand-computed"

      reread = File.read!(query_path) |> Jason.decode!()
      assert reread["expected"]["source"] == "hand-computed"
    end
  end

  describe "capture.sh guard 2: provenance check" do
    test "exits non-zero when stub java reports wrong commit", %{tmp: tmp} do
      case_dir = Path.join(tmp, "case-002")
      File.mkdir_p!(case_dir)

      query = %{
        "version" => 1,
        "id" => "provenance-case",
        "execution" => "library",
        "request" => %{"from" => "A", "to" => "B", "wheelchair" => false, "preferences" => %{}},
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

      fake_java_dir = Path.join(tmp, "fake_java_bin")
      File.mkdir_p!(fake_java_dir)

      fake_java = Path.join(fake_java_dir, "java")

      File.write!(fake_java, """
      #!/bin/bash
      if [[ "$1" == "-version" ]]; then
        echo 'openjdk version "21.0.10"'
        exit 0
      fi
      if [[ "$1" == "-jar" ]]; then
        echo "OpenTripPlanner 2.9.0-SNAPSHOT (commit deadbeef0000000000000000000000000000dead, ser.ver.id 999)"
        exit 0
      fi
      exit 1
      """)

      File.chmod!(fake_java, 0o755)

      fake_jar = Path.join(tmp, "otp-shaded-2.9.0-SNAPSHOT.jar")
      File.write!(fake_jar, "fake")

      env = [
        {"OTP_JAR_PATH", fake_jar},
        {"OTP_JAVA_HOME", fake_java_dir},
        {"PATH", "#{fake_java_dir}:#{System.get_env("PATH")}"}
      ]

      {output, exit_code} =
        System.cmd("bash", [@capture_script, case_dir], env: env, stderr_to_stdout: true)

      assert exit_code != 0
      assert output =~ "provenance" or output =~ "commit" or output =~ "version"

      reread = File.read!(query_path) |> Jason.decode!()
      assert reread["expected"]["itinerary"] == nil
    end
  end

  describe "fetch-external.sh: SHA-256 verification" do
    test "exits non-zero and writes nothing on wrong SHA-256", %{tmp: tmp} do
      cache_dir = Path.join(tmp, ".cache")
      File.mkdir_p!(cache_dir)

      feed_content = "fake gtfs zip content"
      feed_file = Path.join(tmp, "feed.zip")
      File.write!(feed_file, feed_content)

      source = %{
        "url" => "file://#{feed_file}",
        "sha256" => "0000000000000000000000000000000000000000000000000000000000000000",
        "member_sha256" => %{},
        "station_closure" => []
      }

      source_path = Path.join(tmp, "source'file.json")
      File.write!(source_path, Jason.encode!(source, pretty: true))

      env = [{"CORPUS_CACHE_DIR", cache_dir}]

      {output, exit_code} =
        System.cmd("bash", [@fetch_script, source_path], env: env, stderr_to_stdout: true)

      assert exit_code != 0
      assert output =~ "rotated" or output =~ "mismatch" or output =~ "sha"

      entries = File.ls!(cache_dir)
      assert entries == []
    end
  end

  describe "prepare-septa-olney.sh" do
    test "verifies a nested release and writes only the requested station closure to temp", %{
      tmp: tmp
    } do
      inner_entries = [
        {~c"stops.txt",
         """
         stop_id,stop_name,stop_lat,stop_lon,location_type,parent_station,level_id
         ST,Test Station,40.0,-75.0,1,,
         A,Platform A,40.0,-75.0,0,ST,L1
         N,Node,40.0,-75.0,3,ST,L1
         OTHER,Other Station,41.0,-76.0,1,,
         X,Other Platform,41.0,-76.0,0,OTHER,L2
         """},
        {~c"pathways.txt",
         """
         pathway_id,pathway_mode,from_stop_id,to_stop_id,is_bidirectional,traversal_time
         P1,1,A,N,1,60
         """},
        {~c"levels.txt",
         """
         level_id,level_index,level_name
         L1,1,Mezzanine
         L2,2,Other
         """}
      ]

      {:ok, {~c"google_bus.zip", inner_archive}} =
        :zip.create(~c"google_bus.zip", inner_entries, [:memory])

      {:ok, {~c"official release.zip", outer_archive}} =
        :zip.create(
          ~c"official release.zip",
          [{~c"google_bus.zip", inner_archive}],
          [:memory]
        )

      outer_path = Path.join(tmp, "official release.zip")
      File.write!(outer_path, outer_archive)

      source = %{
        "url" => "file://#{outer_path}",
        "release_version" => "test-release",
        "sha256" => sha256(outer_archive),
        "member" => "google_bus.zip",
        "member_sha256" => %{"google_bus.zip" => sha256(inner_archive)},
        "station_closure" => ["ST"],
        "expected_slice" => %{"stops" => 3, "pathways" => 1, "levels" => 1},
        "publisher" => "Test Publisher"
      }

      source_path = Path.join(tmp, "source.json")
      File.write!(source_path, Jason.encode!(source))

      temp_root = Path.join(tmp, "prepared")
      File.mkdir_p!(temp_root)

      {output, status} =
        System.cmd("bash", [@prepare_script, temp_root, source_path], stderr_to_stdout: true)

      assert status == 0, output
      assert output =~ "wrote 3 stops, 1 pathways, and 1 levels"
      assert output =~ "no OSM data was downloaded"

      case_dir = Path.join(temp_root, "olney")
      manifest = case_dir |> Path.join("manifest.json") |> File.read!() |> Jason.decode!()

      assert manifest["counts"] == %{"stops" => 3, "pathways" => 1, "levels" => 1}
      refute manifest["osm_downloaded"]
      assert File.regular?(Path.join([case_dir, "gtfs", "gtfs.zip"]))

      stops = File.read!(Path.join([case_dir, "feed", "stops.txt"]))
      assert stops =~ "ST,Test Station"
      assert stops =~ "A,Platform A"
      assert stops =~ "N,Node"
      refute stops =~ "OTHER"
      refute stops =~ "X,Other Platform"
    end

    test "refuses to place publisher data inside the repository", %{tmp: tmp} do
      source_path = Path.join(tmp, "unused-source.json")
      File.write!(source_path, "{}")

      {output, status} =
        System.cmd("bash", [@prepare_script, Path.expand("../../..", __DIR__), source_path],
          stderr_to_stdout: true
        )

      assert status != 0
      assert output =~ "outside the repository"
    end
  end

  defp sha256(binary) do
    :crypto.hash(:sha256, binary)
    |> Base.encode16(case: :lower)
  end
end
