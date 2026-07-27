defmodule PathwaysRouter.Integration.RowOrderTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.FeedBuilder

  defp diamond_feed do
    stops = [
      FeedBuilder.stop(id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 2),
      FeedBuilder.stop(id: "B", name: "B", lat: 40.0001, lon: -75.0001, location_type: 0),
      FeedBuilder.stop(id: "C", name: "C", lat: 40.0001, lon: -74.9999, location_type: 0),
      FeedBuilder.stop(id: "D", name: "D", lat: 40.0002, lon: -75.0, location_type: 0)
    ]

    pathways = [
      FeedBuilder.pathway(
        pathway_id: "PW-AB",
        from_stop_id: "A",
        to_stop_id: "B",
        is_bidirectional: 1,
        traversal_time: 30,
        length: 40.0
      ),
      FeedBuilder.pathway(
        pathway_id: "PW-AC",
        from_stop_id: "A",
        to_stop_id: "C",
        is_bidirectional: 1,
        traversal_time: 30,
        length: 40.0
      ),
      FeedBuilder.pathway(
        pathway_id: "PW-BD",
        from_stop_id: "B",
        to_stop_id: "D",
        is_bidirectional: 1,
        traversal_time: 30,
        length: 40.0
      ),
      FeedBuilder.pathway(
        pathway_id: "PW-CD",
        from_stop_id: "C",
        to_stop_id: "D",
        is_bidirectional: 1,
        traversal_time: 30,
        length: 40.0
      )
    ]

    {stops, pathways}
  end

  test "shuffled row order produces identical itineraries" do
    {stops, pathways} = diamond_feed()

    {:ok, ref, _} =
      PathwaysRouter.plan(
        [stops: stops, pathways: pathways, levels: []],
        from: "A",
        to: "D"
      )

    for seed <- 1..10 do
      shuffled_stops = shuffle_with_seed(stops, seed)
      shuffled_pathways = shuffle_with_seed(pathways, seed + 100)

      {:ok, result, _} =
        PathwaysRouter.plan(
          [stops: shuffled_stops, pathways: shuffled_pathways, levels: []],
          from: "A",
          to: "D"
        )

      assert result.duration_seconds == ref.duration_seconds,
             "seed #{seed}: duration mismatch"

      assert result.distance_meters == ref.distance_meters,
             "seed #{seed}: distance mismatch"

      assert result.generalized_cost == ref.generalized_cost,
             "seed #{seed}: generalized_cost mismatch"

      assert result.steps == ref.steps,
             "seed #{seed}: step sequence mismatch"
    end
  end

  test "reversed pathway order produces identical itinerary" do
    {stops, pathways} = diamond_feed()

    {:ok, ref, _} =
      PathwaysRouter.plan(
        [stops: stops, pathways: pathways, levels: []],
        from: "A",
        to: "D"
      )

    {:ok, reversed, _} =
      PathwaysRouter.plan(
        [stops: Enum.reverse(stops), pathways: Enum.reverse(pathways), levels: []],
        from: "A",
        to: "D"
      )

    assert reversed.duration_seconds == ref.duration_seconds
    assert reversed.distance_meters == ref.distance_meters
    assert reversed.generalized_cost == ref.generalized_cost
    assert reversed.steps == ref.steps
  end

  defp shuffle_with_seed(list, seed) do
    :rand.seed_s(:exsss, {seed, seed * 7, seed * 13})
    |> then(fn state -> shuffle_state(list, state) end)
  end

  defp shuffle_state([], _state), do: []

  defp shuffle_state(list, state) do
    {idx, new_state} = :rand.uniform_s(length(list), state)
    {elem, rest} = List.pop_at(list, idx - 1)
    [elem | shuffle_state(rest, new_state)]
  end
end
