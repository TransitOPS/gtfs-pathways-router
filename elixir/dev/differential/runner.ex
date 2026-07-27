defmodule PathwaysRouter.Dev.Differential.Runner do
  @moduledoc false

  alias PathwaysRouter.Dev.Differential.Generator
  alias PathwaysRouter.Feed.Loader
  alias PathwaysRouter.Graph.Builder
  alias PathwaysRouter.Preferences

  defstruct mismatch?: false,
            skipped?: false,
            skip_reason: nil,
            categories: [],
            otp_fewer_steps?: false,
            library_itinerary: nil,
            oracle_itinerary: nil

  @type comparison :: %__MODULE__{
          mismatch?: boolean(),
          skipped?: boolean(),
          skip_reason: String.t() | nil,
          categories: [atom()],
          otp_fewer_steps?: boolean(),
          library_itinerary: map() | nil,
          oracle_itinerary: map() | nil
        }

  @type oracle_fun :: (map(), String.t(), String.t() -> {:ok, map()} | {:error, term()})
  @type batch_oracle_fun :: (map(), [map()] ->
                               {:ok, [{:ok, map()} | {:error, term()}]} | {:error, term()})

  @spec compare(map(), map(), oracle_fun()) :: comparison()
  def compare(feed, query, oracle) do
    from = Map.fetch!(query, :from)
    to = Map.fetch!(query, :to)

    compare_oracle_result(feed, query, oracle.(feed, from, to))
  end

  @doc false
  @spec compare_oracle_result(map(), map(), {:ok, map()} | {:error, term()}) :: comparison()
  def compare_oracle_result(feed, query, oracle_result) do
    compare_results(feed, query, plan_library(feed, query), oracle_result)
  end

  defp plan_library(feed, query) do
    from = Map.fetch!(query, :from)
    to = Map.fetch!(query, :to)
    wheelchair? = Map.get(query, :wheelchair, false)
    preferences = Map.get(query, :preferences, Preferences.default())

    {feed_struct, _diags} =
      Loader.load(stops: feed.stops, pathways: feed.pathways, levels: feed.levels)

    {graph, _build_diags} = Builder.build(feed_struct)

    case PathwaysRouter.plan(graph,
           from: from,
           to: to,
           wheelchair: wheelchair?,
           preferences: preferences
         ) do
      {:error, reason} -> {:error, reason}
      {:ok, itinerary} -> {:ok, itinerary}
    end
  end

  defp compare_results(_feed, _query, {:error, library_reason}, {:error, oracle_reason}) do
    %__MODULE__{
      skipped?: true,
      skip_reason:
        "both unavailable: library #{inspect(library_reason)}; oracle #{inspect(oracle_reason)}"
    }
  end

  defp compare_results(_feed, _query, {:error, reason}, {:ok, oracle_itinerary}) do
    %__MODULE__{
      mismatch?: true,
      categories: [:availability],
      skip_reason: "library unavailable: #{inspect(reason)}",
      oracle_itinerary: oracle_itinerary
    }
  end

  defp compare_results(feed, query, {:ok, itinerary}, {:error, reason}) do
    if d1_unresolvable_endpoint?(feed, query) do
      %__MODULE__{
        skipped?: true,
        skip_reason: "oracle unavailable for non-stop endpoint: #{inspect(reason)} (D1)",
        library_itinerary: itinerary
      }
    else
      %__MODULE__{
        mismatch?: true,
        categories: [:availability],
        skip_reason: "oracle unavailable: #{inspect(reason)}",
        library_itinerary: itinerary
      }
    end
  end

  defp compare_results(feed, query, {:ok, itinerary}, {:ok, oracle_itinerary}) do
    comparison = diff_itineraries(itinerary, oracle_itinerary)

    if comparison.mismatch? and d4_level_resolution_explains?(feed, query, oracle_itinerary) do
      %__MODULE__{
        skipped?: true,
        skip_reason: "OTP ignores levels on non-stop elevator endpoints (D4)",
        library_itinerary: itinerary,
        oracle_itinerary: oracle_itinerary
      }
    else
      comparison
    end
  end

  defp d1_unresolvable_endpoint?(feed, query) do
    location_types = Map.new(feed.stops, &{&1.id, &1.location_type})

    Enum.any?([Map.fetch!(query, :from), Map.fetch!(query, :to)], fn id ->
      Map.get(location_types, id) in [2, 3, 4]
    end)
  end

  defp d4_level_resolution_explains?(feed, query, oracle_itinerary) do
    otp_level_feed = %{
      feed
      | stops:
          Enum.map(feed.stops, fn stop ->
            if stop.location_type == 0, do: stop, else: Map.put(stop, :level_id, nil)
          end)
    }

    case plan_library(otp_level_feed, query) do
      {:ok, emulated_itinerary} ->
        not diff_itineraries(emulated_itinerary, oracle_itinerary).mismatch?

      {:error, _reason} ->
        false
    end
  end

  @spec run(keyword()) :: map()
  def run(opts \\ []) do
    base_seed = Keyword.get(opts, :seed, 1)
    count = Keyword.get(opts, :count, 10)
    oracle = Keyword.get(opts, :oracle)
    batch_oracle = Keyword.get(opts, :batch_oracle)
    feed_opts = Keyword.take(opts, [:id_profile, :min_elements, :max_elements])

    unless is_integer(count) and count > 0 do
      raise ArgumentError, "count must be a positive integer"
    end

    results =
      Enum.map(0..(count - 1), fn i ->
        seed = base_seed + i
        {stops, pathways, levels} = Generator.random_feed(seed, feed_opts)
        feed = %{stops: stops, pathways: pathways, levels: levels}

        queries = generate_queries(feed)

        comparisons = comparisons(feed, queries, oracle, batch_oracle)

        %{seed: seed, feed: feed, queries: queries, comparisons: comparisons}
      end)

    build_report(results)
  end

  defp comparisons(feed, queries, _oracle, batch_oracle) when is_function(batch_oracle, 2) do
    case batch_oracle.(feed, queries) do
      {:ok, oracle_results} when length(oracle_results) == length(queries) ->
        Enum.zip_with(queries, oracle_results, fn query, oracle_result ->
          compare_oracle_result(feed, query, oracle_result)
        end)

      {:ok, oracle_results} ->
        reason =
          "oracle returned #{length(oracle_results)} results for #{length(queries)} queries"

        failed_comparisons(queries, :oracle_protocol, reason)

      {:error, reason} ->
        failed_comparisons(queries, :oracle_failure, "oracle batch: #{inspect(reason)}")
    end
  end

  defp comparisons(feed, queries, oracle, _batch_oracle) when is_function(oracle, 3) do
    Enum.map(queries, &compare(feed, &1, oracle))
  end

  defp comparisons(_feed, queries, _oracle, _batch_oracle) do
    skipped_comparisons(queries, "no oracle configured")
  end

  defp skipped_comparisons(queries, reason) do
    Enum.map(queries, fn _query ->
      %__MODULE__{skipped?: true, skip_reason: reason}
    end)
  end

  defp failed_comparisons(queries, category, reason) do
    Enum.map(queries, fn _query ->
      %__MODULE__{mismatch?: true, categories: [category], skip_reason: reason}
    end)
  end

  @spec generate_queries(map()) :: [map()]
  def generate_queries(feed) do
    ids = Enum.map(feed.stops, & &1.id)

    for from <- ids, to <- ids, from != to do
      %{from: from, to: to}
    end
  end

  @spec build_report([map()]) :: map()
  def build_report(results) do
    all_comparisons = Enum.flat_map(results, & &1.comparisons)

    mismatches = Enum.filter(all_comparisons, & &1.mismatch?)
    skipped = Enum.filter(all_comparisons, & &1.skipped?)
    matches = Enum.reject(all_comparisons, fn c -> c.mismatch? or c.skipped? end)

    category_counts =
      mismatches
      |> Enum.flat_map(& &1.categories)
      |> Enum.frequencies()

    otp_fewer = Enum.count(mismatches, & &1.otp_fewer_steps?)
    skip_reason_counts = Enum.frequencies_by(skipped, & &1.skip_reason)
    mismatch_examples = mismatch_examples(results)

    %{
      total: length(all_comparisons),
      matches: length(matches),
      mismatches: length(mismatches),
      skipped: length(skipped),
      category_counts: category_counts,
      skip_reason_counts: skip_reason_counts,
      mismatch_examples: mismatch_examples,
      otp_fewer_steps: otp_fewer,
      results: results
    }
  end

  @spec format_report(map()) :: String.t()
  def format_report(report) do
    categories =
      report.category_counts
      |> Enum.sort_by(fn {_, count} -> -count end)
      |> Enum.map(fn {cat, count} -> "  #{cat}: #{count}" end)
      |> Enum.join("\n")

    skip_reasons =
      report.skip_reason_counts
      |> Enum.sort_by(fn {reason, count} -> {-count, reason} end)
      |> Enum.map_join("\n", fn {reason, count} -> "  #{count} × #{reason}" end)

    mismatch_examples =
      Enum.map_join(report.mismatch_examples, "\n", fn example ->
        "  seed #{example.seed} #{example.query.from}→#{example.query.to} " <>
          "#{inspect(example.categories)} " <>
          "library=#{inspect(example.library)} otp=#{inspect(example.oracle)}"
      end)

    [
      "Differential Report",
      "===================",
      "",
      "Total queries:   #{report.total}",
      "Matches:         #{report.matches}",
      "Mismatches:      #{report.mismatches}",
      "Skipped:         #{report.skipped}",
      "",
      "Mismatch categories:",
      categories,
      "",
      "Mismatch examples:",
      mismatch_examples,
      "",
      "Skip reasons:",
      skip_reasons,
      "",
      "OTP fewer steps (D6/C4): #{report.otp_fewer_steps}"
    ]
    |> Enum.join("\n")
  end

  defp mismatch_examples(results) do
    results
    |> Enum.flat_map(fn result ->
      for {query, comparison} <- Enum.zip(result.queries, result.comparisons),
          comparison.mismatch? do
        %{
          seed: result.seed,
          query: query,
          categories: comparison.categories,
          library: itinerary_summary(comparison.library_itinerary),
          oracle: itinerary_summary(comparison.oracle_itinerary)
        }
      end
    end)
    |> Enum.take(10)
  end

  defp itinerary_summary(nil), do: nil

  defp itinerary_summary(itinerary) do
    %{
      duration: itinerary.duration_seconds,
      distance: itinerary.distance_meters,
      cost: itinerary.generalized_cost,
      steps:
        Enum.map(itinerary.steps, fn step ->
          {
            step.relative_direction,
            step.street_name,
            Float.round(step.distance_meters, 2)
          }
        end)
    }
  end

  defp diff_itineraries(lib_itin, oracle_itin) do
    categories = []

    categories =
      if lib_itin.duration_seconds != oracle_itin.duration_seconds do
        [:duration | categories]
      else
        categories
      end

    categories =
      if lib_itin.generalized_cost != oracle_itin.generalized_cost do
        [:generalized_cost | categories]
      else
        categories
      end

    oracle_steps = Map.get(oracle_itin, :steps, [])
    lib_steps = lib_itin.steps

    {categories, otp_fewer?} =
      if length(lib_steps) != length(oracle_steps) do
        {[:steps | categories], length(oracle_steps) < length(lib_steps)}
      else
        step_mismatch? =
          Enum.zip(lib_steps, oracle_steps)
          |> Enum.any?(fn {lib_step, oracle_step} ->
            step_mismatch?(lib_step, oracle_step)
          end)

        if step_mismatch? do
          {[:steps | categories], false}
        else
          {categories, false}
        end
      end

    %__MODULE__{
      mismatch?: categories != [],
      categories: Enum.reverse(categories),
      otp_fewer_steps?: otp_fewer?,
      library_itinerary: lib_itin,
      oracle_itinerary: oracle_itin
    }
  end

  defp step_mismatch?(library_step, oracle_step) do
    direction_mismatch? =
      Atom.to_string(library_step.relative_direction) !=
        Map.get(oracle_step, :relative_direction, "")

    name_mismatch? = library_step.street_name != Map.get(oracle_step, :street_name, "")

    distance_mismatch? =
      abs(library_step.distance_meters - Map.get(oracle_step, :distance_meters, 0.0)) > 0.01

    direction_mismatch? or name_mismatch? or distance_mismatch?
  end
end
