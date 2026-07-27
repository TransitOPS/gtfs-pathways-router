defmodule PathwaysRouter.Dev.Differential.Shrinker do
  @moduledoc false

  alias PathwaysRouter.Dev.Differential.Runner

  defstruct feed: nil,
            query: nil,
            mismatch?: false,
            comparison: nil,
            reductions: 0

  @type t :: %__MODULE__{
          feed: map(),
          query: map(),
          mismatch?: boolean(),
          comparison: Runner.comparison() | nil,
          reductions: non_neg_integer()
        }

  @spec shrink(map(), map(), Runner.oracle_fun()) :: t()
  def shrink(feed, query, oracle) do
    initial = Runner.compare(feed, query, oracle)

    if initial.mismatch? do
      do_shrink(feed, query, oracle, initial, 0)
    else
      %__MODULE__{feed: feed, query: query, mismatch?: false, comparison: initial, reductions: 0}
    end
  end

  defp do_shrink(feed, query, oracle, comparison, reductions) do
    candidates = generate_candidates(feed)

    case find_smaller_mismatch(candidates, query, oracle, comparison.categories) do
      {reduced_feed, new_comparison} ->
        do_shrink(reduced_feed, query, oracle, new_comparison, reductions + 1)

      :none ->
        %__MODULE__{
          feed: feed,
          query: query,
          mismatch?: true,
          comparison: comparison,
          reductions: reductions
        }
    end
  end

  defp find_smaller_mismatch(candidates, query, oracle, categories) do
    Enum.find_value(candidates, :none, fn candidate ->
      comparison = Runner.compare(candidate, query, oracle)

      if comparison.mismatch? and comparison.categories == categories do
        {candidate, comparison}
      else
        nil
      end
    end)
  end

  defp generate_candidates(feed) do
    remove_pathway_candidates(feed) ++
      remove_stop_candidates(feed) ++
      simplify_field_candidates(feed)
  end

  defp remove_pathway_candidates(feed) do
    Enum.map(feed.pathways, fn pw ->
      %{feed | pathways: List.delete(feed.pathways, pw)}
    end)
    |> Enum.filter(&valid_feed?/1)
  end

  defp remove_stop_candidates(feed) do
    Enum.map(feed.stops, fn stop ->
      remaining_pathways =
        Enum.reject(feed.pathways, fn pw ->
          pw.from_stop_id == stop.id or pw.to_stop_id == stop.id
        end)

      %{feed | stops: List.delete(feed.stops, stop), pathways: remaining_pathways}
    end)
    |> Enum.filter(&valid_feed?/1)
  end

  defp simplify_field_candidates(feed) do
    Enum.flat_map(feed.pathways, fn pw ->
      [
        simplify_pathway(feed, pw, :signposted_as, nil),
        simplify_pathway(feed, pw, :reversed_signposted_as, nil),
        simplify_pathway(feed, pw, :traversal_time, nil),
        simplify_pathway(feed, pw, :length, nil)
      ]
    end)
    |> Enum.reject(&is_nil/1)
    |> Enum.filter(&valid_feed?/1)
  end

  defp simplify_pathway(feed, pw, field, value) do
    if Map.get(pw, field) == value do
      nil
    else
      updated = Map.put(pw, field, value)

      pathways =
        Enum.map(feed.pathways, fn
          ^pw -> updated
          other -> other
        end)

      %{feed | pathways: pathways}
    end
  end

  defp valid_feed?(feed) do
    stop_ids = MapSet.new(Enum.map(feed.stops, & &1.id))

    Enum.all?(feed.pathways, fn pw ->
      MapSet.member?(stop_ids, pw.from_stop_id) and MapSet.member?(stop_ids, pw.to_stop_id)
    end) and length(feed.stops) >= 2 and
      query_reachable?(feed)
  end

  defp query_reachable?(_feed), do: true

  @spec write_corpus_case(t(), Path.t(), keyword()) :: Path.t()
  def write_corpus_case(%__MODULE__{} = result, corpus_root, opts) do
    seed = Keyword.get(opts, :seed, 0)
    divergence = Keyword.get(opts, :divergence, :unknown)

    case_id = "gen-#{seed}-#{System.unique_integer([:positive])}"
    synthetic_root = Path.join([corpus_root, "cases", "synthetic"])
    case_dir = Path.join(synthetic_root, case_id)
    staging_dir = Path.join(synthetic_root, ".tmp-#{case_id}")
    File.mkdir_p!(synthetic_root)

    try do
      feed_dir = Path.join(staging_dir, "feed")
      queries_dir = Path.join(staging_dir, "queries")
      File.mkdir_p!(feed_dir)
      File.mkdir_p!(queries_dir)

      write_feed_files(feed_dir, result.feed)
      write_query_file(queries_dir, result, case_id)
      write_meta_file(staging_dir, seed, divergence, case_id)
      File.rename!(staging_dir, case_dir)
    after
      File.rm_rf(staging_dir)
    end

    case_dir
  end

  defp write_feed_files(feed_dir, feed) do
    stops_csv = to_stops_csv(feed.stops)
    pathways_csv = to_pathways_csv(feed.pathways)
    levels_csv = to_levels_csv(feed.levels)

    File.write!(Path.join(feed_dir, "stops.txt"), stops_csv)
    File.write!(Path.join(feed_dir, "pathways.txt"), pathways_csv)
    File.write!(Path.join(feed_dir, "levels.txt"), levels_csv)
  end

  defp to_stops_csv(stops) do
    header =
      "stop_id,stop_name,stop_code,stop_lat,stop_lon,location_type,wheelchair_boarding,level_id,parent_station\n"

    rows =
      Enum.map(stops, fn s ->
        [
          s.id,
          s[:name] || "",
          s[:code] || "",
          to_string(s.lat),
          to_string(s.lon),
          to_string(s.location_type),
          to_string(s[:wheelchair_boarding] || 0),
          s[:level_id] || "",
          s[:parent_station] || ""
        ]
        |> Enum.join(",")
      end)

    header <> Enum.join(rows, "\n") <> "\n"
  end

  defp to_pathways_csv(pathways) do
    header =
      "pathway_id,pathway_mode,from_stop_id,to_stop_id,is_bidirectional,traversal_time,length,stair_count,max_slope,signposted_as,reversed_signposted_as\n"

    rows =
      Enum.map(pathways, fn pw ->
        [
          pw.pathway_id,
          to_string(pw.pathway_mode),
          pw.from_stop_id,
          pw.to_stop_id,
          to_string(pw.is_bidirectional),
          to_string(pw[:traversal_time] || ""),
          to_string(pw[:length] || ""),
          to_string(pw[:stair_count] || 0),
          to_string(pw[:max_slope] || ""),
          pw[:signposted_as] || "",
          pw[:reversed_signposted_as] || ""
        ]
        |> Enum.join(",")
      end)

    header <> Enum.join(rows, "\n") <> "\n"
  end

  defp to_levels_csv(levels) do
    header = "level_id,level_index,level_name\n"

    rows =
      Enum.map(levels, fn l ->
        [l.level_id, to_string(l.level_index), l[:level_name] || ""]
        |> Enum.join(",")
      end)

    header <> Enum.join(rows, "\n") <> "\n"
  end

  defp write_query_file(queries_dir, result, case_id) do
    query = %{
      "version" => 1,
      "id" => "#{case_id}-q1",
      "execution" => "library",
      "request" => %{
        "from" => result.query.from,
        "to" => result.query.to,
        "wheelchair" => Map.get(result.query, :wheelchair, false),
        "preferences" => serialize_preferences(Map.get(result.query, :preferences, %{}))
      },
      "contract_items" => ["C57"],
      "expected" => %{
        "source" => "generated",
        "distance_tolerance_meters" => 1.0,
        "itinerary" => nil,
        "error" => nil
      }
    }

    path = Path.join(queries_dir, "q1.json")
    File.write!(path, Jason.encode!(query, pretty: true))
  end

  defp serialize_preferences(%PathwaysRouter.Preferences{} = preferences) do
    Map.from_struct(preferences)
  end

  defp serialize_preferences(preferences), do: preferences

  defp write_meta_file(case_dir, seed, divergence, case_id) do
    meta = %{
      "id" => case_id,
      "title" => "Generated differential mismatch (seed #{seed})",
      "description" => "Minimized feed that diverges from OTP on #{divergence}.",
      "divergence" => to_string(divergence),
      "provenance" => %{
        "source" => "generated",
        "seed" => seed,
        "date" => Date.utc_today() |> Date.to_iso8601()
      }
    }

    path = Path.join(case_dir, "meta.json")
    File.write!(path, Jason.encode!(meta, pretty: true))
  end
end
