defmodule Mix.Tasks.Contract.Coverage do
  @moduledoc false

  use Mix.Task

  @shortdoc "Reports contract coverage against CONTRACT.md"

  @expected_rows 152

  @impl Mix.Task
  def run(args) do
    {opts, _, _} =
      OptionParser.parse(args,
        strict: [contract: :string, test_dir: :string, corpus: :string]
      )

    contract_path = opts[:contract] || Path.expand("../CONTRACT.md")
    test_dir = opts[:test_dir] || "test"
    corpus_root = opts[:corpus] || Path.expand("../corpus")

    report = analyze(contract_path, test_dir, corpus_root)
    Mix.shell().info(format(report))

    if report.ok? do
      :ok
    else
      exit({:shutdown, 1})
    end
  end

  @spec analyze(Path.t(), Path.t(), Path.t()) :: map()
  def analyze(contract_path, test_dir, corpus_root) do
    rows = parse_contract(contract_path)
    known_ids = MapSet.new(rows, & &1.id)

    test_ids = test_dir |> collect_test_tags() |> Enum.map(&normalize_id/1)
    corpus_refs = collect_corpus_refs(corpus_root)

    refs_by_id = build_refs(test_ids, corpus_refs)

    failures =
      Enum.sort(
        row_count_failures(rows) ++
          unknown_id_failures(refs_by_id, known_ids) ++
          parity_failures(rows, refs_by_id)
      )

    %{
      rows: rows,
      failures: failures,
      scope_summary: scope_summary(rows, refs_by_id),
      verified_summary: verified_summary(rows),
      ref_counts: ref_counts(test_ids, corpus_refs),
      ok?: failures == []
    }
  end

  @spec format(map()) :: String.t()
  def format(report) do
    [
      "Contract Coverage",
      "=================",
      "",
      "Contract items parsed: #{length(report.rows)}",
      "",
      "Coverage by scope:",
      "  #{pad("scope", 22)}#{pad("total", 8)}referenced",
      for {scope, total, referenced} <- report.scope_summary do
        "  #{pad(scope, 22)}#{pad(total, 8)}#{referenced}"
      end,
      "",
      "By verified status:",
      "  #{pad("verified", 16)}count",
      for {verified, count} <- report.verified_summary do
        "  #{pad(verified, 16)}#{count}"
      end,
      "",
      "References:",
      "  test tags:        #{report.ref_counts.test} distinct ids",
      "  synthetic corpus: #{report.ref_counts.synthetic} distinct ids",
      "  external corpus:  #{report.ref_counts.external} distinct ids",
      "",
      if(report.ok?, do: "RESULT: PASS", else: "RESULT: FAIL"),
      failure_section(report.failures)
    ]
    |> List.flatten()
    |> Enum.join("\n")
  end

  @spec parse_contract(Path.t()) :: [%{id: String.t(), scope: String.t(), verified: String.t()}]
  def parse_contract(path) do
    path
    |> File.read!()
    |> String.split("\n")
    |> Enum.flat_map(&parse_row/1)
  end

  # The claim column may itself contain pipes — escaped (`\|`) or bare absolute
  # value notation such as C57's `|steps|` — so the row cannot be split into a
  # fixed column count. The id is always the first column and scope/verified are
  # always the third- and second-last data columns, so read them from the ends
  # and ignore the claim middle entirely.
  defp parse_row(line) do
    trimmed = String.trim(line)

    if String.starts_with?(trimmed, "|") do
      parse_table_row(trimmed)
    else
      []
    end
  end

  defp parse_table_row(line) do
    parts = line |> String.split("|") |> Enum.map(&String.trim/1)
    id = Enum.at(parts, 1)

    if contract_row?(parts, id) do
      [%{id: id, scope: Enum.at(parts, -4), verified: Enum.at(parts, -3)}]
    else
      []
    end
  end

  defp contract_row?(parts, id) do
    length(parts) >= 7 and List.first(parts) == "" and List.last(parts) == "" and
      Regex.match?(~r/^C\d+$/, id)
  end

  defp collect_test_tags(test_dir) do
    if File.dir?(test_dir) do
      test_dir
      |> Path.join("**/*.exs")
      |> Path.wildcard()
      |> Enum.sort()
      |> Enum.flat_map(fn file ->
        file
        |> File.read!()
        |> String.split("\n")
        |> Enum.flat_map(&extract_tag_contract/1)
      end)
    else
      []
    end
  end

  defp extract_tag_contract(line) do
    case Regex.run(~r/@tag\s+contract:\s*\[(.*?)\]/, line) do
      [_, inner] -> Regex.scan(~r/"([^"]+)"/, inner) |> Enum.map(&Enum.at(&1, 1))
      _ -> []
    end
  end

  defp collect_corpus_refs(corpus_root) do
    if File.dir?(corpus_root) do
      corpus_root
      |> Path.join("cases/**/queries/*.json")
      |> Path.wildcard()
      |> Enum.sort()
      |> Enum.flat_map(&corpus_refs_for_file/1)
    else
      []
    end
  end

  defp corpus_refs_for_file(path) do
    query = path |> File.read!() |> Jason.decode!()

    if Map.get(query, "execution", "library") == "reference-only" do
      []
    else
      [{classify_tier(path), Map.get(query, "contract_items", [])}]
    end
  end

  defp classify_tier(path) do
    if String.contains?(path, "/external/"), do: :external, else: :synthetic
  end

  defp normalize_id(ref) do
    case Regex.run(~r/^(C\d+)/, to_string(ref)) do
      [_, base] -> base
      _ -> to_string(ref)
    end
  end

  defp build_refs(test_ids, corpus_refs) do
    empty = %{test: false, synthetic: false, external: false}

    mark = fn acc, id, key ->
      Map.update(acc, id, Map.put(empty, key, true), fn ref -> Map.put(ref, key, true) end)
    end

    acc = Enum.reduce(test_ids, %{}, fn id, acc -> mark.(acc, id, :test) end)

    Enum.reduce(corpus_refs, acc, fn {tier, ids}, acc ->
      Enum.reduce(ids, acc, fn raw_id, acc -> mark.(acc, normalize_id(raw_id), tier) end)
    end)
  end

  defp row_count_failures(rows) do
    count = length(rows)

    if count == @expected_rows do
      []
    else
      [{:wrong_row_count, count}]
    end
  end

  defp unknown_id_failures(refs_by_id, known_ids) do
    for id <- Enum.sort(Map.keys(refs_by_id)),
        not MapSet.member?(known_ids, id) do
      {:unknown_id, id}
    end
  end

  defp parity_failures(rows, refs_by_id) do
    empty = %{test: false, synthetic: false, external: false}

    for %{id: id, scope: "parity"} <- rows, reduce: [] do
      acc ->
        ref = Map.get(refs_by_id, id, empty)
        covered? = ref.test or ref.synthetic or ref.external

        cond do
          not covered? -> acc ++ [{:uncovered_parity, id}]
          not (ref.test or ref.synthetic) -> acc ++ [{:external_only_parity, id}]
          true -> acc
        end
    end
  end

  defp scope_summary(rows, refs_by_id) do
    rows
    |> Enum.group_by(& &1.scope)
    |> Enum.map(fn {scope, scope_rows} ->
      referenced = Enum.count(scope_rows, fn row -> Map.has_key?(refs_by_id, row.id) end)
      {scope, length(scope_rows), referenced}
    end)
    |> Enum.sort()
  end

  defp verified_summary(rows) do
    rows
    |> Enum.group_by(& &1.verified)
    |> Enum.map(fn {verified, verified_rows} -> {verified, length(verified_rows)} end)
    |> Enum.sort()
  end

  defp ref_counts(test_ids, corpus_refs) do
    synthetic = distinct_normalized(corpus_refs, :synthetic)
    external = distinct_normalized(corpus_refs, :external)

    %{
      test: test_ids |> MapSet.new() |> MapSet.size(),
      synthetic: MapSet.size(synthetic),
      external: MapSet.size(external)
    }
  end

  defp distinct_normalized(corpus_refs, tier) do
    for {^tier, ids} <- corpus_refs, id <- ids, into: MapSet.new(), do: normalize_id(id)
  end

  defp failure_section([]), do: []

  defp failure_section(failures) do
    [
      "",
      "Failures (#{length(failures)}):",
      for(failure <- failures, do: "  - #{describe_failure(failure)}")
    ]
  end

  defp describe_failure({:uncovered_parity, id}),
    do: "parity item with no test or corpus reference: #{id}"

  defp describe_failure({:external_only_parity, id}),
    do: "parity item referenced only by external-tier cases: #{id}"

  defp describe_failure({:unknown_id, id}),
    do: "referenced contract ID not in CONTRACT.md: #{id}"

  defp describe_failure({:wrong_row_count, count}),
    do: "CONTRACT.md table has #{count} rows, expected #{@expected_rows}"

  defp pad(value, width) do
    value |> to_string() |> String.pad_trailing(width)
  end
end
