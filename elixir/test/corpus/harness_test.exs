defmodule PathwaysRouter.Corpus.HarnessTest do
  use ExUnit.Case, async: true

  @capture_script Path.expand("../../../corpus/harness/capture.sh", __DIR__)
  @fetch_script Path.expand("../../../corpus/harness/fetch-external.sh", __DIR__)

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
end
