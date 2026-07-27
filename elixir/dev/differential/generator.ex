defmodule PathwaysRouter.Dev.Differential.Generator do
  @moduledoc false

  @location_types [0, 0, 0, 2, 2, 3, 4]
  @modes [1, 1, 1, 2, 3, 4, 5, 6, 7]
  @wheelchair_values [0, 1, 1, 2]

  @spec random_feed(integer(), keyword()) :: {[map()], [map()], [map()]}
  def random_feed(seed, opts \\ []) do
    min_elements = Keyword.get(opts, :min_elements, 3)
    max_elements = Keyword.get(opts, :max_elements, 10)

    rng = :rand.seed_s(:exsplus, {seed, seed * 7 + 13, seed * 3 + 97})

    {count, rng} = uniform_range(rng, min_elements, max_elements)
    {stops, rng} = generate_stops(rng, count)
    {pathways, rng} = generate_pathways(rng, stops)
    {levels, _rng} = generate_levels(rng, stops)

    {stops, pathways, levels}
  end

  defp generate_stops(rng, count) do
    Enum.map_reduce(1..count, rng, fn i, rng ->
      {random_loc_type, rng} = pick(rng, @location_types)
      loc_type = if i <= 2, do: 0, else: random_loc_type
      {lat, rng} = uniform_float(rng, 39.999, 40.001)
      {lon, rng} = uniform_float(rng, -75.001, -74.999)
      {wb, rng} = pick(rng, @wheelchair_values)
      {has_name, rng} = uniform_int(rng, 2)
      {has_code, rng} = uniform_int(rng, 2)
      {has_level, rng} = uniform_int(rng, 3)

      stop = %{
        id: "S#{i}",
        name: if(has_name == 1, do: "Stop #{i}", else: nil),
        code: if(has_code == 1, do: "C#{i}", else: nil),
        lat: Float.round(lat, 6),
        lon: Float.round(lon, 6),
        location_type: loc_type,
        wheelchair_boarding: wb,
        level_id: if(has_level == 1, do: "L#{rem(i, 3)}", else: nil),
        parent_station: nil
      }

      {stop, rng}
    end)
  end

  defp generate_pathways(rng, stops) do
    endpoint_stops = Enum.filter(stops, fn s -> s.location_type != 1 and s.location_type < 5 end)
    ids = Enum.map(endpoint_stops, & &1.id)
    pair_count = max(length(ids) - 1, 1)

    {pairs, rng} =
      Enum.map_reduce(1..pair_count, rng, fn i, rng ->
        {from_idx, rng} = uniform_int(rng, length(ids))
        {to_idx, rng} = uniform_int(rng, length(ids))
        to_idx = if to_idx == from_idx, do: rem(from_idx + 1, length(ids)), else: to_idx

        {{Enum.at(ids, from_idx), Enum.at(ids, to_idx)}, rng}
        |> then(fn {pair, r} -> {{pair, i}, r} end)
      end)

    Enum.map_reduce(pairs, rng, fn {{from_id, to_id}, i}, rng ->
      {mode, rng} = pick(rng, @modes)
      {bidir, rng} = uniform_int(rng, 2)
      {time, rng} = uniform_range(rng, 10, 120)
      {length_val, rng} = uniform_float(rng, 10.0, 200.0)
      {has_time, rng} = uniform_int(rng, 3)
      {has_length, rng} = uniform_int(rng, 3)
      {has_signpost, rng} = uniform_int(rng, 3)
      {stair_count, rng} = uniform_range(rng, 0, 30)
      {max_slope, rng} = uniform_float(rng, 0.0, 0.15)

      pathway = %{
        pathway_id: "PW#{i}",
        pathway_mode: mode,
        from_stop_id: from_id,
        to_stop_id: to_id,
        is_bidirectional: bidir,
        traversal_time: if(has_time == 1, do: time, else: nil),
        length: if(has_length == 1, do: Float.round(length_val, 2), else: nil),
        stair_count: if(mode == 2, do: stair_count, else: 0),
        max_slope: Float.round(max_slope, 4),
        signposted_as: if(has_signpost == 1, do: "Sign #{i}", else: nil),
        reversed_signposted_as: nil
      }

      {pathway, rng}
    end)
  end

  defp generate_levels(rng, stops) do
    level_ids =
      stops
      |> Enum.map(& &1.level_id)
      |> Enum.reject(&is_nil/1)
      |> Enum.uniq()

    Enum.map_reduce(level_ids, rng, fn level_id, rng ->
      {index, rng} = uniform_float(rng, -2.0, 5.0)

      level = %{
        level_id: level_id,
        level_index: Float.round(index, 1),
        level_name: "Level #{level_id}"
      }

      {level, rng}
    end)
  end

  defp pick(rng, list) do
    {idx, rng} = uniform_int(rng, length(list))
    {Enum.at(list, idx), rng}
  end

  defp uniform_int(rng, n) do
    {val, rng} = :rand.uniform_s(n, rng)
    {val - 1, rng}
  end

  defp uniform_range(rng, min, max) do
    {val, rng} = :rand.uniform_s(max - min + 1, rng)
    {min + val - 1, rng}
  end

  defp uniform_float(rng, min, max) do
    {val, rng} = :rand.uniform_s(rng)
    {min + val * (max - min), rng}
  end
end
