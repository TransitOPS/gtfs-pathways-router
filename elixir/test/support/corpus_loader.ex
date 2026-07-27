defmodule PathwaysRouter.CorpusLoader do
  @moduledoc false

  @required_fields ["id", "contract_items", "expected"]

  @spec validate_query(map()) :: {:ok, map()} | {:error, String.t()}
  def validate_query(query) when is_map(query) do
    case missing_fields(query) do
      [] -> validate_contract_items(query)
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
      {:error, reason} -> {:error, reason}
    end
  end

  @spec case_feed_dir(String.t()) :: Path.t()
  def case_feed_dir(query_path) do
    query_path
    |> Path.dirname()
    |> Path.dirname()
    |> Path.join("feed")
  end

  @spec build_preferences(map()) :: PathwaysRouter.Preferences.t()
  def build_preferences(prefs_json) when is_map(prefs_json) do
    overrides =
      prefs_json
      |> Enum.map(fn {category, fields} ->
        {String.to_atom(category), atomize_keys(fields)}
      end)

    if overrides == [] do
      PathwaysRouter.Preferences.default()
    else
      PathwaysRouter.Preferences.new(overrides)
    end
  end

  defp atomize_keys(map) when is_map(map) do
    Map.new(map, fn {k, v} -> {String.to_atom(k), v} end)
  end
end
