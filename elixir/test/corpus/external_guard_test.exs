defmodule PathwaysRouter.Corpus.ExternalGuardTest do
  use ExUnit.Case, async: true

  @guard_script Path.expand("../../../corpus/harness/check-external-guard.sh", __DIR__)

  describe "check-external-guard.sh" do
    test "rejects a staged .txt file under corpus/cases/external/" do
      {output, exit_code} =
        System.cmd(
          "bash",
          [@guard_script, "--files", "corpus/cases/external/olney/feed/stops.txt"],
          stderr_to_stdout: true
        )

      assert exit_code != 0
      assert output =~ "rejected"
      assert output =~ "stops.txt"
    end

    test "rejects a staged .zip file under corpus/cases/external/" do
      {output, exit_code} =
        System.cmd(
          "bash",
          [@guard_script, "--files", "corpus/cases/external/olney/google_bus.zip"],
          stderr_to_stdout: true
        )

      assert exit_code != 0
      assert output =~ "rejected"
      assert output =~ "google_bus.zip"
    end

    test "rejects a staged .csv file under corpus/cases/external/" do
      {output, exit_code} =
        System.cmd("bash", [@guard_script, "--files", "corpus/cases/external/olney/data.csv"],
          stderr_to_stdout: true
        )

      assert exit_code != 0
      assert output =~ "rejected"
      assert output =~ "data.csv"
    end

    test "rejects staged OSM bytes under corpus/cases/external/" do
      {output, exit_code} =
        System.cmd(
          "bash",
          [@guard_script, "--files", "corpus/cases/external/olney/map.osm.pbf"],
          stderr_to_stdout: true
        )

      assert exit_code != 0
      assert output =~ "rejected"
      assert output =~ "map.osm.pbf"
    end

    test "accepts source.json under corpus/cases/external/" do
      {_output, exit_code} =
        System.cmd("bash", [@guard_script, "--files", "corpus/cases/external/olney/source.json"],
          stderr_to_stdout: true
        )

      assert exit_code == 0
    end

    test "accepts query files under corpus/cases/external/" do
      {_output, exit_code} =
        System.cmd(
          "bash",
          [@guard_script, "--files", "corpus/cases/external/olney/queries/walking.json"],
          stderr_to_stdout: true
        )

      assert exit_code == 0
    end

    test "accepts files outside corpus/cases/external/" do
      {_output, exit_code} =
        System.cmd(
          "bash",
          [@guard_script, "--files", "corpus/cases/synthetic/wheelchair/feed/stops.txt"],
          stderr_to_stdout: true
        )

      assert exit_code == 0
    end

    test "rejects multiple violations in one invocation" do
      {output, exit_code} =
        System.cmd(
          "bash",
          [
            @guard_script,
            "--files",
            "corpus/cases/external/a/feed/stops.txt corpus/cases/external/b/feed/pathways.csv"
          ],
          stderr_to_stdout: true
        )

      assert exit_code != 0
      assert output =~ "stops.txt"
      assert output =~ "pathways.csv"
    end
  end
end
