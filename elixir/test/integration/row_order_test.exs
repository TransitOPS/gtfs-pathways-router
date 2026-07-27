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

  test "legacy edge-key collisions produce byte-identical itineraries across reversed rows" do
    stops = stops_for(["A", "B", "B:C", "D"])

    pathways = [
      pathway("PW-COLLISION-1", "A", "B:C"),
      pathway("C:PW-COLLISION-1", "A", "B"),
      pathway("PW-B-D", "B", "D"),
      pathway("PW-B-C-D", "B:C", "D")
    ]

    assert_same_itinerary(stops, pathways, Enum.reverse(stops), Enum.reverse(pathways))
  end

  test "prefix-related and colon-bearing IDs produce byte-identical itineraries across shuffles" do
    stops = stops_for(["A", "B", "B-E", "C:D", "D"])

    pathways = [
      pathway("PW-A-B", "A", "B"),
      pathway("PW-A-B-E", "A", "B-E"),
      pathway("PW-B-C:D", "B", "C:D"),
      pathway("PW-B-E-C:D", "B-E", "C:D"),
      pathway("PW-C:D-D", "C:D", "D")
    ]

    for seed <- 1..10 do
      assert_same_itinerary(
        stops,
        pathways,
        shuffle_with_seed(stops, seed),
        shuffle_with_seed(pathways, seed + 100)
      )
    end
  end

  defp stops_for(ids) do
    Enum.map(ids, fn id ->
      FeedBuilder.stop(id: id, name: id, lat: 40.0, lon: -75.0, location_type: 0)
    end)
  end

  defp pathway(pathway_id, from_stop_id, to_stop_id) do
    FeedBuilder.pathway(
      pathway_id: pathway_id,
      from_stop_id: from_stop_id,
      to_stop_id: to_stop_id,
      is_bidirectional: 0,
      traversal_time: 30,
      length: 40.0
    )
  end

  defp assert_same_itinerary(stops, pathways, reordered_stops, reordered_pathways) do
    {:ok, reference, _} =
      PathwaysRouter.plan([stops: stops, pathways: pathways, levels: []], from: "A", to: "D")

    {:ok, reordered, _} =
      PathwaysRouter.plan(
        [stops: reordered_stops, pathways: reordered_pathways, levels: []],
        from: "A",
        to: "D"
      )

    assert :erlang.term_to_binary(reordered) == :erlang.term_to_binary(reference)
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
