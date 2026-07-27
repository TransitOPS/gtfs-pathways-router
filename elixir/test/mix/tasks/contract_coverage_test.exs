defmodule Mix.Tasks.Contract.CoverageTest do
  use ExUnit.Case, async: true

  import ExUnit.CaptureIO

  alias Mix.Tasks.Contract.Coverage

  setup do
    tmp =
      Path.join(
        System.tmp_dir!(),
        "contract_coverage_test_#{System.unique_integer([:positive])}"
      )

    File.mkdir_p!(tmp)
    on_exit(fn -> File.rm_rf!(tmp) end)
    {:ok, tmp: tmp}
  end

  describe "failure gates" do
    test "exits non-zero when a parity item has no test or corpus reference", %{tmp: tmp} do
      contract = write_contract(tmp, [1])
      args = coverage_args(tmp, contract)

      assert exit_status(args) == 1

      report = Coverage.analyze(contract, Path.join(tmp, "test"), Path.join(tmp, "corpus"))
      assert {:uncovered_parity, "C1"} in report.failures
      refute report.ok?
    end

    test "exits non-zero when a parity item is referenced only by an external-tier case", %{
      tmp: tmp
    } do
      contract = write_contract(tmp, [1])
      write_corpus_query(tmp, :external, "ext-1", ["C1"])
      args = coverage_args(tmp, contract)

      assert exit_status(args) == 1

      report = Coverage.analyze(contract, Path.join(tmp, "test"), Path.join(tmp, "corpus"))
      assert {:external_only_parity, "C1"} in report.failures
      refute {:uncovered_parity, "C1"} in report.failures
    end

    test "exits non-zero when a referenced ID does not exist in CONTRACT.md", %{tmp: tmp} do
      contract = write_contract(tmp, [1])
      write_corpus_query(tmp, :synthetic, "syn-1", ["C1"])
      write_corpus_query(tmp, :synthetic, "syn-2", ["C999"])
      args = coverage_args(tmp, contract)

      assert exit_status(args) == 1

      report = Coverage.analyze(contract, Path.join(tmp, "test"), Path.join(tmp, "corpus"))
      assert {:unknown_id, "C999"} in report.failures
      refute {:uncovered_parity, "C1"} in report.failures
    end

    test "exits non-zero when the table does not contain exactly 152 rows", %{tmp: tmp} do
      contract = write_contract(tmp, [], 3)
      args = coverage_args(tmp, contract)

      assert exit_status(args) == 1

      report = Coverage.analyze(contract, Path.join(tmp, "test"), Path.join(tmp, "corpus"))
      assert {:wrong_row_count, 3} in report.failures
    end
  end

  describe "reference collection" do
    test "a synthetic corpus reference satisfies a parity item", %{tmp: tmp} do
      contract = write_contract(tmp, [1])
      write_corpus_query(tmp, :synthetic, "syn-1", ["C1"])

      report = Coverage.analyze(contract, Path.join(tmp, "test"), Path.join(tmp, "corpus"))
      assert report.ok?
      assert report.failures == []
    end

    test "a literal @tag contract: reference satisfies a parity item and defeats external-only",
         %{tmp: tmp} do
      contract = write_contract(tmp, [1])
      write_corpus_query(tmp, :external, "ext-1", ["C1"])
      write_test_tag(tmp, "SomeTest", ["C1"])

      report = Coverage.analyze(contract, Path.join(tmp, "test"), Path.join(tmp, "corpus"))
      assert report.ok?
    end

    test "a sub-reference like C57.1 maps to its parent contract C57", %{tmp: tmp} do
      contract = write_contract(tmp, [57])
      write_corpus_query(tmp, :synthetic, "syn-1", ["C57.1"])

      report = Coverage.analyze(contract, Path.join(tmp, "test"), Path.join(tmp, "corpus"))
      assert report.ok?
      refute {:unknown_id, "C57.1"} in report.failures
    end

    test "reference-only corpus queries never count as coverage", %{tmp: tmp} do
      contract = write_contract(tmp, [1])
      write_corpus_query(tmp, :synthetic, "ref-1", ["C1"], "reference-only")

      report = Coverage.analyze(contract, Path.join(tmp, "test"), Path.join(tmp, "corpus"))
      assert {:uncovered_parity, "C1"} in report.failures
    end
  end

  describe "contract parsing" do
    test "parses rows whose claim text contains escaped pipes", %{tmp: tmp} do
      content = """
      # Behavioral Contract

      | id | claim | scope | verified | notes |
      | --- | --- | --- | --- | --- |
      | C1 | levels = \\|a − b\\| absolute value | parity | source | |
      """

      path = Path.join(tmp, "CONTRACT.md")
      File.write!(path, content)

      assert [%{id: "C1", scope: "parity", verified: "source"}] = Coverage.parse_contract(path)
    end

    test "parses rows whose claim contains bare absolute-value pipes (C57's |steps|)", %{
      tmp: tmp
    } do
      content = """
      # Behavioral Contract

      | id | claim | scope | verified | notes |
      | --- | --- | --- | --- | --- |
      | C57 | else `steps > 0` ⇒ `time_ms = (long)((1000.0 × 0.4 × |steps|) / walk.speed())` | parity | source | |
      """

      path = Path.join(tmp, "CONTRACT.md")
      File.write!(path, content)

      assert [%{id: "C57", scope: "parity", verified: "source"}] = Coverage.parse_contract(path)
    end

    test "ignores the header and separator rows", %{tmp: tmp} do
      contract = write_contract(tmp, [1], 3)
      rows = Coverage.parse_contract(contract)
      assert Enum.map(rows, & &1.id) == ["C1", "C2", "C3"]
    end
  end

  describe "report" do
    test "prints a summary by scope and verified status and passes when covered", %{tmp: tmp} do
      contract = write_contract(tmp, [1])
      write_corpus_query(tmp, :synthetic, "syn-1", ["C1"])
      args = coverage_args(tmp, contract)

      output =
        capture_io(fn ->
          assert :ok = Coverage.run(args)
        end)

      assert output =~ "Coverage by scope"
      assert output =~ "parity"
      assert output =~ "By verified status"
      assert output =~ "transcribed"
      assert output =~ "RESULT: PASS"
    end

    test "lists each failure when the gate fails", %{tmp: tmp} do
      contract = write_contract(tmp, [1])
      args = coverage_args(tmp, contract)

      output =
        try do
          capture_io(fn -> Coverage.run(args) end)
        catch
          :exit, {:shutdown, 1} -> :failed
        end

      assert output == :failed

      report = Coverage.analyze(contract, Path.join(tmp, "test"), Path.join(tmp, "corpus"))
      assert Coverage.format(report) =~ "parity item with no test or corpus reference: C1"
      assert Coverage.format(report) =~ "RESULT: FAIL"
    end
  end

  defp coverage_args(tmp, contract_path) do
    [
      "--contract",
      contract_path,
      "--test-dir",
      Path.join(tmp, "test"),
      "--corpus",
      Path.join(tmp, "corpus")
    ]
  end

  defp exit_status(args) do
    capture_io(fn -> Coverage.run(args) end)
    0
  catch
    :exit, {:shutdown, code} -> code
  end

  defp write_contract(dir, parity_ids, row_count \\ 152) do
    rows =
      for n <- 1..row_count do
        scope = if n in parity_ids, do: "parity", else: "diverged"
        "| C#{n} | claim text | #{scope} | transcribed | |"
      end

    content = """
    # Behavioral Contract

    | id | claim | scope | verified | notes |
    | --- | --- | --- | --- | --- |
    #{Enum.join(rows, "\n")}
    """

    path = Path.join(dir, "CONTRACT.md")
    File.write!(path, content)
    path
  end

  defp write_corpus_query(tmp, tier, id, contract_items, execution \\ "library") do
    queries_dir = Path.join([tmp, "corpus", "cases", to_string(tier), "case-#{id}", "queries"])
    File.mkdir_p!(queries_dir)

    query = %{
      "version" => 1,
      "id" => id,
      "execution" => execution,
      "request" => %{"from" => "A", "to" => "B", "wheelchair" => false, "preferences" => %{}},
      "contract_items" => contract_items,
      "expected" => %{
        "source" => "otp-capture",
        "distance_tolerance_meters" => 0.0,
        "itinerary" => nil,
        "error" => nil
      }
    }

    File.write!(Path.join(queries_dir, "#{id}.json"), Jason.encode!(query, pretty: true))
  end

  defp write_test_tag(tmp, module_name, contract_items) do
    test_dir = Path.join(tmp, "test")
    File.mkdir_p!(test_dir)

    content = """
    defmodule #{module_name} do
      use ExUnit.Case

      @tag contract: #{inspect(contract_items)}
      test "example" do
        assert true
      end
    end
    """

    File.write!(Path.join(test_dir, "#{module_name}.exs"), content)
  end
end
