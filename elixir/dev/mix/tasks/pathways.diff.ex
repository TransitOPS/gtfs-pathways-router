defmodule Mix.Tasks.Pathways.Diff do
  @moduledoc false

  use Mix.Task

  alias PathwaysRouter.Dev.Differential.Runner
  alias PathwaysRouter.Dev.Differential.Shrinker
  alias PathwaysRouter.Dev.Differential.OTPOracle

  @shortdoc "Runs the differential runner comparing library routes against OTP"
  @pin_file Path.expand("../../../../corpus/otp-pin.json", __DIR__)

  @impl Mix.Task
  def run(args) do
    {opts, _, _} =
      OptionParser.parse(args,
        strict: [seed: :integer, count: :integer, shrink: :boolean, corpus: :string]
      )

    base_seed = Keyword.get(opts, :seed, 1)
    count = Keyword.get(opts, :count, 10)
    shrink? = Keyword.get(opts, :shrink, false)
    corpus_root = Keyword.get(opts, :corpus, default_corpus_root())

    batch_oracle = build_oracle()

    # The OTP oracle can only judge feeds it can ingest; the adversarial alphabet used by
    # the ordering harnesses makes every query an oracle_failure.
    report =
      Runner.run(
        seed: base_seed,
        count: count,
        batch_oracle: batch_oracle,
        id_profile: :portable
      )
    Mix.shell().info(Runner.format_report(report))

    if shrink? and report.mismatches > 0 do
      shrink_mismatches(report, corpus_root, base_seed)
    end

    ensure_oracle_evidence!(batch_oracle, report)
  end

  defp build_oracle do
    jar = System.get_env("OTP_JAR_PATH")
    java_home = System.get_env("OTP_JAVA_HOME")

    case {jar, java_home} do
      {nil, nil} ->
        nil

      {jar, java_home} when is_binary(jar) and is_binary(java_home) ->
        verify_oracle!(jar, java_home)

        fn feed, queries ->
          query_otp(feed, queries, jar, java_home)
        end

      _ ->
        Mix.raise("OTP_JAR_PATH and OTP_JAVA_HOME must be set together")
    end
  end

  defp verify_oracle!(jar, java_home) do
    pin = @pin_file |> File.read!() |> Jason.decode!()
    verify_ordering_version!(pin)
    java = Path.join(java_home, "java")

    unless File.regular?(jar) do
      Mix.raise("OTP jar not found at #{jar}")
    end

    unless File.regular?(java) do
      Mix.raise("java not found at #{java}")
    end

    unless Path.basename(jar) == pin["jar"] do
      Mix.raise("OTP jar name does not match corpus/otp-pin.json")
    end

    {java_version, java_status} = System.cmd(java, ["-version"], stderr_to_stdout: true)

    unless java_status == 0 and Regex.match?(~r/version "21(?:[."]|$)/, java_version) do
      Mix.raise("OTP differential oracle requires Java 21")
    end

    {otp_version, otp_status} =
      System.cmd(java, ["-jar", jar, "--version"], stderr_to_stdout: true)

    serialization_version = pin["serialization_version_id"]

    unless otp_status == 0 and String.contains?(otp_version, pin["commit"]) and
             Regex.match?(~r/ser\.ver\.id:?\s+#{serialization_version}\b/, otp_version) do
      Mix.raise("OTP differential oracle does not match corpus/otp-pin.json provenance")
    end
  end

  # test/support is not on the dev compile path, so this repeats CorpusLoader's check
  # rather than calling it: a bumped pin must not silently produce expectations under a
  # different ordering contract.
  defp verify_ordering_version!(%{"ordering_version" => version}) when is_binary(version) do
    unless version == PathwaysRouter.Ordering.version() do
      Mix.raise(
        "corpus/otp-pin.json declares ordering version #{inspect(version)}, " <>
          "but this build implements #{inspect(PathwaysRouter.Ordering.version())}"
      )
    end
  end

  defp verify_ordering_version!(_pin) do
    Mix.raise("corpus/otp-pin.json is missing a string ordering_version")
  end

  defp query_otp(feed, queries, jar, java_home) do
    OTPOracle.query_batch(feed, queries, jar, java_home)
  end

  defp shrink_mismatches(report, corpus_root, _base_seed) do
    mismatches =
      report.results
      |> Enum.flat_map(fn result ->
        result.comparisons
        |> Enum.with_index()
        |> Enum.filter(fn {c, _} -> c.mismatch? end)
        |> Enum.map(fn {c, idx} ->
          {result.feed, Enum.at(result.queries, idx), c, result.seed}
        end)
      end)

    Enum.each(mismatches, fn {feed, query, comparison, seed} ->
      shrink_one(feed, query, comparison, seed, corpus_root)
    end)
  end

  defp shrink_one(feed, query, comparison, seed, corpus_root) do
    batch_oracle = build_oracle()

    if batch_oracle do
      oracle = fn candidate_feed, from, to ->
        single_query =
          query
          |> Map.put(:from, from)
          |> Map.put(:to, to)

        case batch_oracle.(candidate_feed, [single_query]) do
          {:ok, [result]} -> result
          {:ok, results} -> {:error, {:unexpected_oracle_result_count, length(results)}}
          {:error, reason} -> {:error, reason}
        end
      end

      result = Shrinker.shrink(feed, query, oracle)

      if result.mismatch? do
        divergence = hd(comparison.categories)

        case_dir =
          Shrinker.write_corpus_case(result, corpus_root, seed: seed, divergence: divergence)

        Mix.shell().info("Wrote minimized case: #{case_dir}")
      end
    end
  end

  defp default_corpus_root do
    Path.expand("../../../../corpus", __DIR__)
  end

  defp ensure_oracle_evidence!(nil, _report), do: :ok

  defp ensure_oracle_evidence!(_batch_oracle, %{mismatches: mismatches})
       when mismatches > 0 do
    Mix.raise("OTP differential run found #{mismatches} mismatches")
  end

  defp ensure_oracle_evidence!(_batch_oracle, report) do
    if report.matches == 0 do
      Mix.raise("configured OTP oracle produced no comparable routes")
    end
  end
end
