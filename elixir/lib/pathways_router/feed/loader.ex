defmodule PathwaysRouter.Feed.Loader do
  @moduledoc false

  alias PathwaysRouter.Diagnostic
  alias PathwaysRouter.Feed
  alias PathwaysRouter.Feed.{Level, Pathway, Stop}

  @spec load(stops: [map()], pathways: [map()], levels: [map()]) :: {Feed.t(), [Diagnostic.t()]}
  def load(opts) do
    stop_rows = Keyword.get(opts, :stops, [])
    pathway_rows = Keyword.get(opts, :pathways, [])
    level_rows = Keyword.get(opts, :levels, [])

    {stops, stop_diags} = load_stops(stop_rows)
    {pathways, pathway_diags} = load_pathways(pathway_rows, stops)
    {levels, level_diags} = load_levels(level_rows, stops)

    feed = %Feed{stops: stops, pathways: pathways, levels: levels}
    {feed, stop_diags ++ pathway_diags ++ level_diags}
  end

  defp load_stops(rows) do
    {reversed_raw_stops, reversed_id_diags} =
      Enum.reduce(rows, {[], []}, fn row, {raw_stops, id_diags} ->
        id = fetch(row, :id)

        # A stop has no blank-id diagnostic of its own, and a nil id would otherwise reach
        # Vertex.element_key/2 and abort the build, so it is dropped here with a warning.
        if is_nil(id) or ill_formed_id?(id) do
          diag = Diagnostic.new(:warning, :ill_formed_id, "stop", nil)
          {raw_stops, [diag | id_diags]}
        else
          raw_stop = build_raw_stop(row, id)
          {[raw_stop | raw_stops], id_diags}
        end
      end)

    raw_stops = Enum.reverse(reversed_raw_stops)
    id_diags = Enum.reverse(reversed_id_diags)

    stop_map = Map.new(raw_stops, fn {stop, _wheelchair_boarding} -> {stop.id, stop} end)

    {resolved, reversed_diags} =
      Enum.map_reduce(raw_stops, [], fn {stop, raw_wheelchair_boarding}, acc ->
        {lat, lon} = resolve_coordinates(stop, stop_map)

        {wb, wb_diags} =
          normalize_wheelchair(raw_wheelchair_boarding, stop.id)

        name = default_name(stop.location_type, stop.name)

        resolved = %{stop | lat: lat, lon: lon, wheelchair_boarding: wb, name: name}
        {resolved, Enum.reverse(wb_diags, acc)}
      end)

    diags = Enum.reverse(reversed_diags)

    coord_diags =
      resolved
      |> Enum.filter(fn s -> s.lat == nil or s.lon == nil end)
      |> Enum.map(fn s ->
        Diagnostic.new(:warning, :missing_coordinate, "stop", s.id)
      end)

    final_map = Map.new(resolved, &{&1.id, &1})
    {final_map, id_diags ++ diags ++ coord_diags}
  end

  defp build_raw_stop(row, id) do
    parent = fetch(row, :parent_station)
    lat = to_optional_float(fetch_first(row, [:stop_lat, :lat]))
    lon = to_optional_float(fetch_first(row, [:stop_lon, :lon]))
    location_type = to_integer(fetch(row, :location_type)) || 0

    stop = %Stop{
      id: id,
      name: blank_to_nil(fetch(row, :name)),
      code: blank_to_nil(fetch(row, :code)),
      desc: blank_to_nil(fetch(row, :desc)),
      lat: lat,
      lon: lon,
      location_type: location_type,
      wheelchair_boarding: :no_information,
      level_id: blank_to_nil(fetch(row, :level_id)),
      parent_station: blank_to_nil(parent)
    }

    {stop, fetch(row, :wheelchair_boarding)}
  end

  defp load_pathways(rows, stops) do
    {reversed_pathways, reversed_diags} =
      Enum.reduce(rows, {[], []}, fn row, {pathways, diags} ->
        raw_pathway_id = fetch(row, :pathway_id)

        cond do
          ill_formed_id?(raw_pathway_id) ->
            diag = Diagnostic.new(:warning, :ill_formed_id, "pathway", nil)
            {pathways, [diag | diags]}

          blank_to_nil(raw_pathway_id) == nil ->
            diag = Diagnostic.new(:warning, :blank_pathway_id, "pathway", nil)
            {pathways, [diag | diags]}

          true ->
            load_valid_pathway(row, blank_to_nil(raw_pathway_id), stops, pathways, diags)
        end
      end)

    {Enum.reverse(reversed_pathways), Enum.reverse(reversed_diags)}
  end

  defp load_valid_pathway(row, pathway_id, stops, pathways, diags) do
    from_id = fetch(row, :from_stop_id)
    to_id = fetch(row, :to_stop_id)

    if invalid_endpoint?(stop_location_type(stops, from_id)) or
         invalid_endpoint?(stop_location_type(stops, to_id)) do
      diag = Diagnostic.new(:warning, :invalid_endpoint_location_type, "pathway", pathway_id)
      {pathways, [diag | diags]}
    else
      build_pathway(row, pathway_id, from_id, to_id, pathways, diags)
    end
  end

  defp build_pathway(row, pathway_id, from_id, to_id, pathways, diags) do
    {mode, mode_diags} = normalize_mode(fetch(row, :pathway_mode), pathway_id)

    pw = %Pathway{
      pathway_id: pathway_id,
      mode: mode,
      from_stop_id: from_id,
      to_stop_id: to_id,
      signposted_as: blank_to_nil(fetch(row, :signposted_as)),
      reversed_signposted_as: blank_to_nil(fetch(row, :reversed_signposted_as)),
      bidirectional?: normalize_bidirectional(fetch(row, :is_bidirectional)),
      traversal_time: to_integer(fetch(row, :traversal_time)) || 0,
      length: to_float(fetch(row, :length)) || 0.0,
      stair_count: to_integer(fetch(row, :stair_count)) || 0,
      max_slope: to_float(fetch(row, :max_slope)) || 0.0
    }

    {[pw | pathways], Enum.reverse(mode_diags, diags)}
  end

  defp load_levels(rows, stops) do
    {valid_rows, reversed_diags} =
      Enum.reduce(rows, {[], []}, fn row, {valid_rows, diags} ->
        if ill_formed_id?(fetch(row, :level_id)) do
          diag = Diagnostic.new(:warning, :ill_formed_id, "level", nil)
          {valid_rows, [diag | diags]}
        else
          {[row | valid_rows], diags}
        end
      end)

    referenced_ids =
      stops
      |> Map.values()
      |> Enum.map(& &1.level_id)
      |> Enum.reject(&is_nil/1)
      |> MapSet.new()

    levels =
      valid_rows
      |> Enum.reverse()
      |> Enum.filter(fn row -> MapSet.member?(referenced_ids, fetch(row, :level_id)) end)
      |> Enum.map(fn row ->
        level = %Level{
          level_id: fetch(row, :level_id),
          index: to_float(fetch(row, :level_index)) || 0.0,
          name: blank_to_nil(fetch(row, :level_name))
        }

        {level.level_id, level}
      end)
      |> Map.new()

    {levels, Enum.reverse(reversed_diags)}
  end

  defp ill_formed_id?(value) when is_binary(value), do: not String.valid?(value)
  defp ill_formed_id?(nil), do: false
  defp ill_formed_id?(_value), do: true

  defp fetch(row, key) when is_map(row) do
    case fetch_value(row, key) do
      {:ok, val} -> val
      :error -> nil
    end
  end

  defp fetch_first(_row, []), do: nil

  defp fetch_first(row, [key | keys]) do
    case fetch_value(row, key) do
      {:ok, val} -> val
      :error -> fetch_first(row, keys)
    end
  end

  defp fetch_value(row, key) do
    case Map.fetch(row, key) do
      {:ok, val} -> {:ok, val}
      :error -> Map.fetch(row, Atom.to_string(key))
    end
  end

  defp blank_to_nil(nil), do: nil

  defp blank_to_nil(val) when is_binary(val) do
    case String.trim(val) do
      "" -> nil
      trimmed -> trimmed
    end
  end

  defp blank_to_nil(val), do: val

  defp to_optional_float(nil), do: nil
  defp to_optional_float(val), do: to_float(val)

  defp to_float(nil), do: nil
  defp to_float(val) when is_float(val), do: val
  defp to_float(val) when is_integer(val), do: val * 1.0
  defp to_float(%Decimal{} = d), do: Decimal.to_float(d)

  defp to_float(val) when is_binary(val) do
    case Float.parse(String.trim(val)) do
      {f, ""} -> f
      _ -> nil
    end
  end

  defp to_float(_), do: nil

  defp to_integer(nil), do: nil
  defp to_integer(val) when is_integer(val), do: val

  defp to_integer(val) when is_float(val) do
    if val == Float.round(val), do: trunc(val), else: nil
  end

  defp to_integer(%Decimal{} = d) do
    if Decimal.integer?(d), do: Decimal.to_integer(d), else: nil
  end

  defp to_integer(val) when is_binary(val) do
    trimmed = String.trim(val)

    case Integer.parse(trimmed) do
      {i, ""} -> i
      _ -> nil
    end
  end

  defp to_integer(_), do: nil

  @mode_map %{
    1 => :walkway,
    2 => :stairs,
    3 => :moving_sidewalk,
    4 => :escalator,
    5 => :elevator,
    6 => :fare_gate,
    7 => :exit_gate
  }

  defp normalize_mode(raw, pathway_id) do
    case Map.fetch(@mode_map, to_integer(raw)) do
      {:ok, mode} ->
        {mode, []}

      :error ->
        {:unknown,
         [
           Diagnostic.new(:warning, :unknown_pathway_mode, "pathway", pathway_id, %{raw_mode: raw})
         ]}
    end
  end

  defp normalize_bidirectional(true), do: true

  defp normalize_bidirectional(val) do
    to_integer(val) == 1
  end

  defp normalize_wheelchair(raw, stop_id) do
    case blank_to_nil(raw) do
      nil ->
        {:no_information, []}

      value ->
        case to_integer(value) do
          0 ->
            {:no_information, []}

          1 ->
            {:possible, []}

          2 ->
            {:not_possible, []}

          _ ->
            {:no_information,
             [
               Diagnostic.new(:warning, :invalid_wheelchair_boarding, "stop", stop_id, %{
                 raw_value: raw
               })
             ]}
        end
    end
  end

  defp invalid_endpoint?(nil), do: false
  defp invalid_endpoint?(1), do: true
  defp invalid_endpoint?(loc) when loc >= 5, do: true
  defp invalid_endpoint?(_), do: false

  defp stop_location_type(stops, stop_id) do
    case Map.get(stops, stop_id) do
      nil -> nil
      stop -> stop.location_type
    end
  end

  defp resolve_coordinates(stop, stop_map) do
    if stop.lat != nil and stop.lon != nil do
      {stop.lat, stop.lon}
    else
      case stop.parent_station && Map.get(stop_map, stop.parent_station) do
        nil -> {stop.lat, stop.lon}
        parent -> {stop.lat || parent.lat, stop.lon || parent.lon}
      end
    end
  end

  defp default_name(3, nil), do: "Pathway node"
  defp default_name(4, nil), do: "Boarding area"
  defp default_name(_, name), do: name
end
