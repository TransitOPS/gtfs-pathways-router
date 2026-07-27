defmodule Mix.Tasks.Pathways.Diff do
  @moduledoc false

  use Mix.Task

  alias PathwaysRouter.Dev.Differential.Runner
  alias PathwaysRouter.Dev.Differential.Shrinker

  @shortdoc "Runs the differential runner comparing library routes against OTP"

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

    oracle = build_oracle()

    report = Runner.run(seed: base_seed, count: count, oracle: oracle)
    Mix.shell().info(Runner.format_report(report))

    if shrink? and report.mismatches > 0 do
      shrink_mismatches(report, corpus_root, base_seed)
    end
  end

  defp build_oracle do
    jar = System.get_env("OTP_JAR_PATH")
    java_home = System.get_env("OTP_JAVA_HOME")

    if jar && java_home do
      fn feed, from, to ->
        query_otp(feed, from, to, jar, java_home)
      end
    else
      nil
    end
  end

  defp query_otp(_feed, _from, _to, _jar, _java_home) do
    {:error, :otp_oracle_not_implemented_in_mix_task}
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
    oracle = build_oracle()

    if oracle do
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
    Path.expand("../../../corpus", __DIR__)
  end
end
