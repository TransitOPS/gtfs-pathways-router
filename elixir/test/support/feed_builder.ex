defmodule PathwaysRouter.FeedBuilder do
  @moduledoc false

  def stop(overrides \\ []) do
    defaults = [
      id: "stop-1",
      name: "Test Stop",
      code: nil,
      desc: nil,
      lat: 40.0,
      lon: -75.0,
      location_type: 0,
      wheelchair_boarding: 0,
      level_id: nil,
      parent_station: nil
    ]

    defaults
    |> Keyword.merge(overrides)
    |> Map.new()
  end

  def pathway(overrides \\ []) do
    defaults = [
      pathway_id: "pw-1",
      pathway_mode: 1,
      from_stop_id: "stop-1",
      to_stop_id: "stop-2",
      is_bidirectional: 0,
      traversal_time: nil,
      length: nil,
      stair_count: nil,
      max_slope: nil,
      signposted_as: nil,
      reversed_signposted_as: nil
    ]

    defaults
    |> Keyword.merge(overrides)
    |> Map.new()
  end

  def level(overrides \\ []) do
    defaults = [
      level_id: "L0",
      level_index: 0.0,
      level_name: nil
    ]

    defaults
    |> Keyword.merge(overrides)
    |> Map.new()
  end

  def station(overrides \\ []) do
    defaults = [
      id: "station-1",
      name: "Test Station",
      code: nil,
      desc: nil,
      lat: 40.0,
      lon: -75.0,
      location_type: 1,
      wheelchair_boarding: 0,
      level_id: nil,
      parent_station: nil
    ]

    defaults
    |> Keyword.merge(overrides)
    |> Map.new()
  end
end
