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

  @spec compare(map(), map(), oracle_fun()) :: comparison()
  def compare(feed, query, oracle) do
    from = Map.fetch!(query, :from)
    to = Map.fetch!(query, :to)
    wheelchair? = Map.get(query, :wheelchair, false)
    preferences = Map.get(query, :preferences, Preferences.default())

    {feed_struct, _diags} = Loader.load(stops: feed.stops, pathways: feed.pathways, levels: feed.levels)
    {graph, _build_diags} = Builder.build(feed_struct)

    case PathwaysRouter.plan(graph, from: from, to: to, wheelchair: wheelchair?, preferences: preferences) do
      {:error, reason} ->
        %__MODULE__{
          skipped?: true,
          skip_reason: "library: #{inspect(reason)} (D1/D4)"
        }

      {:ok, itin} ->
        case oracle.(feed, from, to) do
          {:error, reason} ->
            %__MODULE__{
              skipped?: true,
              skip_reason: "oracle: #{inspect(reason)}"
            }

          {:ok, oracle_itin} ->
            diff_itineraries(itin, oracle_itin)
        end
    end
  end

  @spec run(keyword()) :: map()
  def run(opts \\ []) do
    base_seed = Keyword.get(opts, :seed, 1)
    count = Keyword.get(opts, :count, 10)
    oracle = Keyword.get(opts, :oracle)

    results =
      Enum.map(0..(count - 1), fn i ->
        seed = base_seed + i
        {stops, pathways, levels} = Generator.random_feed(seed)
        feed = %{stops: stops, pathways: pathways, levels: levels}

        queries = generate_queries(feed)

        comparisons =
          Enum.map(queries, fn query ->
            if oracle do
              compare(feed, query, oracle)
            else
              %__MODULE__{skipped?: true, skip_reason: "no oracle configured"}
            end
          end)

        %{seed: seed, feed: feed, queries: queries, comparisons: comparisons}
      end)

    build_report(results)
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

    %{
      total: length(all_comparisons),
      matches: length(matches),
      mismatches: length(mismatches),
      skipped: length(skipped),
      category_counts: category_counts,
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
      "OTP fewer steps (D6/C4): #{report.otp_fewer_steps}"
    ]
    |> Enum.join("\n")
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
          |> Enum.any?(fn {lib_s, oracle_s} ->
            Atom.to_string(lib_s.relative_direction) != Map.get(oracle_s, :relative_direction, "") or
              lib_s.street_name != Map.get(oracle_s, :street_name, "")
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
end
