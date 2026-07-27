defmodule Mix.Tasks.Pathways.DiffTest do
  use ExUnit.Case, async: false

  import ExUnit.CaptureIO

  alias Mix.Tasks.Pathways.Diff

  @pin_file Path.expand("../../../../corpus/otp-pin.json", __DIR__)

  setup do
    previous_jar = System.get_env("OTP_JAR_PATH")
    previous_java_home = System.get_env("OTP_JAVA_HOME")

    on_exit(fn ->
      restore_env("OTP_JAR_PATH", previous_jar)
      restore_env("OTP_JAVA_HOME", previous_java_home)
      Mix.Task.reenable("pathways.diff")
    end)

    :ok
  end

  test "runs without an oracle when neither OTP environment variable is configured" do
    System.delete_env("OTP_JAR_PATH")
    System.delete_env("OTP_JAVA_HOME")
    Mix.Task.reenable("pathways.diff")

    output = capture_io(fn -> Diff.run(["--count", "1"]) end)

    assert output =~ "Differential Report"
    assert output =~ "Skipped:"
  end

  test "rejects a non-positive count before generating feeds" do
    System.delete_env("OTP_JAR_PATH")
    System.delete_env("OTP_JAVA_HOME")
    Mix.Task.reenable("pathways.diff")

    assert_raise ArgumentError, "count must be a positive integer", fn ->
      Diff.run(["--count", "0"])
    end
  end

  test "rejects a configured oracle whose jar name does not match the pin", %{test: test} do
    tmp = Path.join(System.tmp_dir!(), "#{test}_#{System.unique_integer([:positive])}")
    java_home = Path.join(tmp, "bin")
    File.mkdir_p!(java_home)
    on_exit(fn -> File.rm_rf!(tmp) end)

    jar = Path.join(tmp, "wrong.jar")
    File.write!(jar, "")
    File.write!(Path.join(java_home, "java"), "")

    System.put_env("OTP_JAR_PATH", jar)
    System.put_env("OTP_JAVA_HOME", java_home)
    Mix.Task.reenable("pathways.diff")

    assert_raise Mix.Error, ~r/jar name/, fn ->
      Diff.run(["--count", "1"])
    end
  end

  test "accepts only the pinned Java, commit, and serialization version", %{test: test} do
    tmp = Path.join(System.tmp_dir!(), "#{test}_#{System.unique_integer([:positive])}")
    java_home = Path.join(tmp, "bin")
    File.mkdir_p!(java_home)
    on_exit(fn -> File.rm_rf!(tmp) end)

    pin = @pin_file |> File.read!() |> Jason.decode!()
    jar = Path.join(tmp, pin["jar"])
    java = Path.join(java_home, "java")
    File.write!(jar, "")

    File.write!(java, """
    #!/bin/sh
    if [ "$1" = "-version" ]; then
      echo 'openjdk version "21.0.10"'
      exit 0
    fi
    echo 'OpenTripPlanner #{pin["commit"]} ser.ver.id: #{pin["serialization_version_id"]}'
    """)

    File.chmod!(java, 0o755)
    System.put_env("OTP_JAR_PATH", jar)
    System.put_env("OTP_JAVA_HOME", java_home)
    Mix.Task.reenable("pathways.diff")

    output =
      capture_io(fn ->
        assert_raise Mix.Error, ~r/differential run found \d+ mismatches/, fn ->
          Diff.run(["--count", "1"])
        end
      end)

    assert output =~ "Differential Report"
    assert output =~ "oracle_failure: 30"
  end

  defp restore_env(name, nil), do: System.delete_env(name)
  defp restore_env(name, value), do: System.put_env(name, value)
end
