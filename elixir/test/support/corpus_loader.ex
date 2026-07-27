defmodule PathwaysRouter.CorpusLoader do
  @moduledoc false

  @required_fields ["version", "id", "contract_items", "expected"]
  @preference_categories %{
    "walk" => :walk,
    "wheelchair" => :wheelchair,
    "elevator" => :elevator,
    "street" => :street
  }
  @preference_fields %{
    "speed" => :speed,
    "reluctance" => :reluctance,
    "board_cost" => :board_cost,
    "stairs_reluctance" => :stairs_reluctance,
    "stairs_time_factor" => :stairs_time_factor,
    "safety_factor" => :safety_factor,
    "trip" => :trip,
    "stop" => :stop,
    "elevator" => :elevator,
    "only_consider_accessible?" => :only_consider_accessible?,
    "unknown_cost" => :unknown_cost,
    "inaccessible_cost" => :inaccessible_cost,
    "inaccessible_street_reluctance" => :inaccessible_street_reluctance,
    "max_slope" => :max_slope,
    "slope_exceeded_reluctance" => :slope_exceeded_reluctance,
    "board_slack" => :board_slack,
    "hop_time" => :hop_time,
    "turn_reluctance" => :turn_reluctance,
    "max_direct_duration" => :max_direct_duration,
    "routing_timeout" => :routing_timeout
  }

  @spec validate_query(map()) :: {:ok, map()} | {:error, String.t()}
  def validate_query(query) when is_map(query) do
    case missing_fields(query) do
      [] -> validate_version(query)
      fields -> {:error, "missing required fields: #{Enum.join(fields, ", ")}"}
    end
  end

  defp missing_fields(query) do
    Enum.filter(@required_fields, fn field ->
      case Map.get(query, field) do
        nil -> true
        _ -> false
      end
    end)
  end

  defp validate_version(%{"version" => 1} = query), do: validate_contract_items(query)
  defp validate_version(_query), do: {:error, "unsupported query version: expected 1"}

  defp validate_contract_items(query) do
    case Map.get(query, "contract_items") do
      [] -> {:error, "contract_items must not be empty"}
      _ -> {:ok, query}
    end
  end

  @spec classify_tier(String.t()) :: :synthetic | :external
  def classify_tier(path) do
    if String.contains?(path, "/external/") do
      :external
    else
      :synthetic
    end
  end

  @spec classify_execution(map()) :: :library | :reference_only
  def classify_execution(query) do
    case Map.get(query, "execution", "library") do
      "reference-only" -> :reference_only
      _ -> :library
    end
  end

  @spec discover_queries(Path.t()) :: [String.t()]
  def discover_queries(corpus_root) do
    pattern = Path.join(corpus_root, "cases/**/queries/*.json")
    Path.wildcard(pattern) |> Enum.sort()
  end

  @spec load_query_file(String.t()) :: {:ok, map()} | {:error, String.t()}
  def load_query_file(path) do
    with {:ok, content} <- File.read(path),
         {:ok, query} <- Jason.decode(content) do
      validate_query(query)
    else
      {:error, %Jason.DecodeError{} = e} -> {:error, "JSON parse error: #{Exception.message(e)}"}
      {:error, posix} when is_atom(posix) -> {:error, "file error: #{posix}"}
    end
  end

  @spec case_feed_dir(String.t()) :: Path.t()
  def case_feed_dir(query_path) do
    if classify_tier(query_path) == :external and external_case_name(query_path) == "olney" do
      case System.get_env("SEPTA_OLNEY_CASE_DIR") do
        nil ->
          raise """
          SEPTA_OLNEY_CASE_DIR is required for the external Olney tests.
          Run corpus/harness/prepare-septa-olney.sh with a temporary directory first.
          """

        case_dir ->
          Path.join(case_dir, "feed")
      end
    else
      query_path
      |> Path.dirname()
      |> Path.dirname()
      |> Path.join("feed")
    end
  end

  defp external_case_name(query_path) do
    query_path
    |> Path.dirname()
    |> Path.dirname()
    |> Path.basename()
  end

  @spec build_preferences(map()) :: PathwaysRouter.Preferences.t()
  def build_preferences(prefs_json) when is_map(prefs_json) do
    overrides =
      prefs_json
      |> Enum.map(fn {category, fields} ->
        {preference_category!(category), atomize_keys(fields)}
      end)

    if overrides == [] do
      PathwaysRouter.Preferences.default()
    else
      PathwaysRouter.Preferences.new(overrides)
    end
  end

  defp atomize_keys(map) when is_map(map) do
    Map.new(map, fn {key, value} ->
      atom_key =
        Map.get(@preference_fields, key) ||
          raise ArgumentError, "unknown corpus preference field: #{inspect(key)}"

      atom_value = if is_map(value), do: atomize_keys(value), else: value
      {atom_key, atom_value}
    end)
  end

  defp preference_category!(category) do
    Map.get(@preference_categories, category) ||
      raise ArgumentError, "unknown corpus preference category: #{inspect(category)}"
  end
end
