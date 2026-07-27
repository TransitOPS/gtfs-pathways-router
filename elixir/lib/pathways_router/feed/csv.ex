defmodule PathwaysRouter.Feed.CSV do
  @moduledoc false

  alias PathwaysRouter.Feed
  alias PathwaysRouter.Feed.Loader

  @stops_column_map %{
    "stop_id" => :id,
    "stop_name" => :name,
    "stop_code" => :code,
    "stop_desc" => :desc,
    "stop_lat" => :lat,
    "stop_lon" => :lon,
    "location_type" => :location_type,
    "wheelchair_boarding" => :wheelchair_boarding,
    "level_id" => :level_id,
    "parent_station" => :parent_station
  }

  @spec load_files(Path.t()) ::
          {:ok, Feed.t(), [PathwaysRouter.Diagnostic.t()]}
          | {:error, :csv_dependency_unavailable | {:file_error, Path.t(), File.posix()}}
  def load_files(dir) do
    if Code.ensure_loaded?(NimbleCSV.RFC4180) do
      with {:ok, stops} <- read_file(dir, "stops.txt", @stops_column_map),
           {:ok, pathways} <- read_file(dir, "pathways.txt"),
           {:ok, levels} <- read_file(dir, "levels.txt") do
        {feed, diags} = Loader.load(stops: stops, pathways: pathways, levels: levels)
        {:ok, feed, diags}
      end
    else
      {:error, :csv_dependency_unavailable}
    end
  end

  defp read_file(dir, filename, column_map \\ nil) do
    path = Path.join(dir, filename)

    case File.read(path) do
      {:ok, content} -> {:ok, parse_csv(content, column_map)}
      {:error, posix} -> {:error, {:file_error, path, posix}}
    end
  end

  defp parse_csv(content, column_map) do
    [headers | rows] = NimbleCSV.RFC4180.parse_string(content, skip_headers: false)

    keys =
      Enum.map(headers, fn header ->
        case column_map do
          nil -> String.to_atom(header)
          map -> Map.get(map, header, String.to_atom(header))
        end
      end)

    Enum.map(rows, fn values ->
      keys
      |> Enum.zip(values)
      |> Map.new()
    end)
  end
end
