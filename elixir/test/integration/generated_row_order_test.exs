defmodule PathwaysRouter.Integration.GeneratedRowOrderTest do
  @moduledoc """
  AC-33 across the generated corpus rather than hand-authored topologies.

  `RowOrderTest` pins row-order independence on four feeds chosen to carry known-hard
  ids. This exercises the same guarantee over the differential generator's feeds, whose
  identifier alphabet includes embedded NUL, non-ASCII, astral characters, colons, and
  the reserved proper-prefix pair — the inputs the ordering-v1 encoding exists to handle.
  """

  use ExUnit.Case, async: true

  alias PathwaysRouter.Dev.Differential.Generator
  alias PathwaysRouter.Feed.Loader
  alias PathwaysRouter.Graph.Builder
  alias PathwaysRouter.Preferences

  @seeds 1..40
  @element_kinds [:stop, :entrance, :pathway_node, :boarding_area]

  test "generated feeds plan identically under shuffled row order" do
    for seed <- @seeds do
      {stops, pathways, levels} = Generator.random_feed(seed)

      reference = build_graph(stops, pathways, levels)

      shuffled =
        build_graph(
          shuffle(stops, seed),
          shuffle(pathways, seed + 100),
          shuffle(levels, seed + 200)
        )

      ids = element_ids(reference)

      assert ids == element_ids(shuffled),
             "seed #{seed}: shuffling rows changed which elements exist"

      for from <- ids, to <- ids, from != to do
        expected = plan(reference, from, to)
        actual = plan(shuffled, from, to)

        assert :erlang.term_to_binary(actual) == :erlang.term_to_binary(expected),
               "seed #{seed}: #{inspect(from)} -> #{inspect(to)} changed with row order"
      end
    end
  end

  test "generated feeds plan identically under reversed row order" do
    for seed <- @seeds do
      {stops, pathways, levels} = Generator.random_feed(seed)

      reference = build_graph(stops, pathways, levels)

      reversed =
        build_graph(Enum.reverse(stops), Enum.reverse(pathways), Enum.reverse(levels))

      for from <- element_ids(reference), to <- element_ids(reference), from != to do
        expected = plan(reference, from, to)
        actual = plan(reversed, from, to)

        assert :erlang.term_to_binary(actual) == :erlang.term_to_binary(expected),
               "seed #{seed}: #{inspect(from)} -> #{inspect(to)} changed when rows reversed"
      end
    end
  end

  defp build_graph(stops, pathways, levels) do
    {feed, _diagnostics} = Loader.load(stops: stops, pathways: pathways, levels: levels)
    {graph, _diagnostics} = Builder.build(feed)
    graph
  end

  defp element_ids(graph) do
    graph.vertices
    |> Map.keys()
    |> Enum.filter(&match?({kind, _id} when kind in @element_kinds, &1))
    |> Enum.map(&elem(&1, 1))
    |> Enum.uniq()
    |> Enum.sort()
  end

  # Both the itinerary and the failure reason must be stable; an id that stops resolving
  # under a different row order is exactly the kind of drift this guards.
  defp plan(graph, from, to) do
    PathwaysRouter.plan(graph, from: from, to: to, preferences: Preferences.default())
  end

  defp shuffle(list, seed) do
    state = :rand.seed_s(:exsss, {seed, seed * 7, seed * 13})
    shuffle_state(list, state)
  end

  defp shuffle_state([], _state), do: []

  defp shuffle_state(list, state) do
    {index, next_state} = :rand.uniform_s(length(list), state)
    {element, rest} = List.pop_at(list, index - 1)
    [element | shuffle_state(rest, next_state)]
  end
end
