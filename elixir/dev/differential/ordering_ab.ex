defmodule PathwaysRouter.Dev.Differential.OrderingAB do
  @moduledoc false

  alias PathwaysRouter.Dev.Differential.Generator
  alias PathwaysRouter.Feed.Loader
  alias PathwaysRouter.Graph.{Builder, Edge, Vertex}
  alias PathwaysRouter.Itinerary
  alias PathwaysRouter.Ordering
  alias PathwaysRouter.Preferences
  alias PathwaysRouter.State
  alias PathwaysRouter.Traversal

  @type report :: %{
          total: non_neg_integer(),
          identical: non_neg_integer(),
          collision: non_neg_integer(),
          divergence: non_neg_integer(),
          unclassified: non_neg_integer()
        }

  @spec run(keyword()) :: report()
  def run(opts \\ []) do
    seed = Keyword.get(opts, :seed, 1)
    feeds = Keyword.get(opts, :feeds, 100)

    unless is_integer(seed) and is_integer(feeds) and feeds > 0 do
      raise ArgumentError, "seed must be an integer and feeds must be positive"
    end

    Enum.reduce(0..(feeds - 1), empty_report(), fn offset, report ->
      {stops, pathways, levels} = Generator.random_feed(seed + offset)
      accumulate_feed([stops: stops, pathways: pathways, levels: levels], report)
    end)
  end

  @doc """
  Classifies every reachable query in one explicitly supplied feed.

  The seeded corpus reports whatever the generator happens to produce; this entry point
  lets a caller hand the harness a feed built to reach a specific classification, so a
  class can be covered deliberately rather than waited for.
  """
  @spec measure_feed(keyword()) :: report()
  def measure_feed(feed_opts), do: accumulate_feed(feed_opts, empty_report())

  defp accumulate_feed(feed_opts, report) do
    {feed, _diagnostics} = Loader.load(feed_opts)
    {graph, _diagnostics} = Builder.build(feed)

    graph
    |> reachable_queries()
    |> Enum.reduce(report, fn {from, to}, acc ->
      classify_query(graph, from, to, Preferences.default(), false)
      |> increment(acc)
    end)
  end

  @doc false
  @spec measure(keyword()) :: report()
  def measure(opts \\ []), do: run(opts)

  @doc false
  @spec public_parity(keyword()) :: [boolean()]
  def public_parity(feed_opts) do
    {feed, _diagnostics} = Loader.load(feed_opts)
    {graph, _diagnostics} = Builder.build(feed)

    ids = feed.stops |> Map.keys() |> Enum.sort()

    for from <- ids, to <- ids, from != to do
      route_opts = [from: from, to: to, preferences: Preferences.default()]

      case PathwaysRouter.plan(graph, route_opts) do
        {:ok, public} ->
          case run_strategy(graph, element_key(graph, from), element_key(graph, to), :new) do
            {:ok, states} -> public == Itinerary.from_states(states)
            {:error, _reason} -> false
          end

        {:error, _reason} ->
          true
      end
    end
  end

  @doc false
  @spec ensure_classified!(report()) :: :ok
  def ensure_classified!(%{unclassified: 0}), do: :ok

  def ensure_classified!(%{unclassified: count}) do
    raise Mix.Error, "ordering differential has #{count} unclassified difference(s)"
  end

  @doc false
  @spec format_report(report()) :: String.t()
  def format_report(report) do
    [
      "Ordering A/B Report",
      "====================",
      "",
      "Reachable queries:    #{report.total}",
      "Identical:            #{report.identical}",
      "Legacy collisions:    #{report.collision}",
      "Prefix divergences:   #{report.divergence}",
      "Unclassified:         #{report.unclassified}"
    ]
    |> Enum.join("\n")
  end

  # These are the pre-migration functions, deliberately retained only in this dev harness.
  @spec legacy_vertex_key(Vertex.key()) :: String.t()
  def legacy_vertex_key({:stop, id}), do: "stop:" <> id
  def legacy_vertex_key({:entrance, id}), do: "entrance:" <> id
  def legacy_vertex_key({:pathway_node, id}), do: "pathway_node:" <> id
  def legacy_vertex_key({:boarding_area, id}), do: "boarding_area:" <> id

  def legacy_vertex_key({:elevator_hop, element_key, pathway_id}) do
    "elevator_hop:" <> legacy_vertex_key(element_key) <> ":" <> pathway_id
  end

  @spec legacy_edge_key(Edge.t()) :: String.t()
  def legacy_edge_key(%Edge.PathwayEdge{to: to, pathway_id: pid}),
    do: "pathway:" <> legacy_vertex_key(to) <> ":" <> pid

  def legacy_edge_key(%Edge.ElevatorBoardEdge{to: to}),
    do: "elevator_board:" <> legacy_vertex_key(to)

  def legacy_edge_key(%Edge.ElevatorHopEdge{to: to}),
    do: "elevator_hop:" <> legacy_vertex_key(to)

  def legacy_edge_key(%Edge.ElevatorAlightEdge{to: to}),
    do: "elevator_alight:" <> legacy_vertex_key(to)

  @doc """
  Classifies a route difference.

  `legacy_keys` are the legacy key strings of the entities involved, checked for
  collisions. `identity_pairs` are `{new, old}` pairs of structured vertex or edge
  identities — not legacy strings, which cannot decide the divergence question.
  """
  @spec classify_keys([String.t()], [{term(), term()}]) ::
          :collision | :divergence | :unclassified
  def classify_keys(legacy_keys, identity_pairs) do
    cond do
      length(legacy_keys) != length(Enum.uniq(legacy_keys)) ->
        :collision

      Enum.any?(identity_pairs, fn {left, right} -> divergent_order?(left, right) end) ->
        :divergence

      true ->
        :unclassified
    end
  end

  defp classify_query(graph, from, to, prefs, wheelchair?) do
    with {:ok, new_states} <- run_strategy(graph, from, to, :new, prefs, wheelchair?),
         {:ok, old_states} <- run_strategy(graph, from, to, :legacy, prefs, wheelchair?) do
      if Itinerary.from_states(new_states) == Itinerary.from_states(old_states) do
        :identical
      else
        classify_keys(
          compared_legacy_keys(new_states, old_states),
          differing_identity_pairs(new_states, old_states)
        )
      end
    else
      # A query is reachable exactly when the new production-equivalent strategy reaches it.
      {:error, :no_path} -> :identical
    end
  end

  defp reachable_queries(graph) do
    vertices = graph.vertices |> Map.keys() |> Enum.sort_by(&Map.fetch!(graph.sort_bytes, &1))

    for from <- vertices,
        to <- vertices,
        from != to,
        match?({:ok, _}, run_strategy(graph, from, to, :new)) do
      {from, to}
    end
  end

  defp increment(category, report),
    do: Map.update!(report, category, &(&1 + 1)) |> Map.update!(:total, &(&1 + 1))

  defp empty_report, do: %{total: 0, identical: 0, collision: 0, divergence: 0, unclassified: 0}

  # Mirrors PathwaysRouter.resolve_element/2: kinds are tried in this fixed order so a
  # reused id resolves to the same vertex the public planner would pick. Map.keys/1 has
  # no defined order and would make the parity comparison depend on map internals.
  defp element_key(graph, id) do
    Enum.find_value([:stop, :entrance, :pathway_node, :boarding_area], fn kind ->
      key = Vertex.element_key(kind, id)
      if Map.has_key?(graph.vertices, key), do: key
    end)
  end

  defp run_strategy(
         graph,
         from,
         to,
         strategy,
         prefs \\ Preferences.default(),
         wheelchair? \\ false
       )

  defp run_strategy(_graph, nil, _to, _strategy, _prefs, _wheelchair?), do: {:error, :no_path}
  defp run_strategy(_graph, _from, nil, _strategy, _prefs, _wheelchair?), do: {:error, :no_path}

  defp run_strategy(graph, from, to, strategy, prefs, wheelchair?) do
    graph = strategy_graph(graph, strategy)
    initial = %State{vertex: from, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
    queue = :gb_sets.singleton({queue_key(strategy, graph, initial), from})
    run_loop(strategy, graph, to, prefs, wheelchair?, queue, %{from => initial}, %{})
  end

  defp run_loop(strategy, graph, to, prefs, wheelchair?, queue, known, settled) do
    if :gb_sets.is_empty(queue) do
      {:error, :no_path}
    else
      {{key, vertex}, queue} = :gb_sets.take_smallest(queue)
      state = Map.fetch!(known, vertex)

      cond do
        Map.has_key?(settled, vertex) ->
          run_loop(strategy, graph, to, prefs, wheelchair?, queue, known, settled)

        key != queue_key(strategy, graph, state) ->
          run_loop(strategy, graph, to, prefs, wheelchair?, queue, known, settled)

        vertex == to ->
          {:ok, reconstruct(state)}

        true ->
          {queue, known} =
            graph
            |> then(&edges_for(strategy, &1, vertex))
            |> Enum.reduce({queue, known}, fn edge, {q, states} ->
              case Traversal.traverse(edge, state, prefs, wheelchair?) do
                {:ok, new_state} -> update_known(strategy, graph, new_state, q, states)
                :blocked -> {q, states}
              end
            end)

          run_loop(
            strategy,
            graph,
            to,
            prefs,
            wheelchair?,
            queue,
            known,
            Map.put(settled, vertex, true)
          )
      end
    end
  end

  defp update_known(strategy, graph, state, queue, known) do
    case Map.fetch(known, state.vertex) do
      :error ->
        {add_queue(strategy, graph, state, queue), Map.put(known, state.vertex, state)}

      {:ok, existing} when state.weight < existing.weight ->
        {add_queue(strategy, graph, state, queue), Map.put(known, state.vertex, state)}

      _ ->
        {queue, known}
    end
  end

  defp add_queue(strategy, graph, state, queue),
    do: :gb_sets.add({queue_key(strategy, graph, state), state.vertex}, queue)

  defp edges_for(_strategy, graph, vertex), do: Map.get(graph.out_edges, vertex, [])

  # The legacy run recreates both historical adjacency orders. Search consumes out_edges,
  # while retaining the in_edges sort makes this a faithful old-order graph snapshot.
  defp strategy_graph(graph, :new), do: graph

  defp strategy_graph(graph, :legacy) do
    %{
      graph
      | out_edges: sort_legacy_adjacency(graph.out_edges),
        in_edges: sort_legacy_adjacency(graph.in_edges)
    }
  end

  defp sort_legacy_adjacency(adjacency) do
    Map.new(adjacency, fn {vertex, edges} -> {vertex, Enum.sort_by(edges, &legacy_edge_key/1)} end)
  end

  defp queue_key(:new, graph, state),
    do: Ordering.queue_key(state.weight, Map.fetch!(graph.sort_bytes, state.vertex))

  defp queue_key(:legacy, _graph, state), do: {state.weight, legacy_vertex_key(state.vertex)}

  defp reconstruct(state), do: reconstruct(state, [])
  defp reconstruct(nil, states), do: states
  defp reconstruct(state, states), do: reconstruct(state.back_state, [state | states])

  # Only entities on the two compared paths can have decided this difference. Scanning
  # every key in the graph would let a collision somewhere unrelated relabel the cause.
  # Distinct entities are deduplicated first, so a vertex shared by both paths does not
  # read as a collision with itself.
  defp compared_legacy_keys(new_states, old_states) do
    states = new_states ++ old_states

    vertex_keys =
      states |> Enum.map(& &1.vertex) |> Enum.uniq() |> Enum.map(&legacy_vertex_key/1)

    edge_keys =
      states
      |> Enum.map(& &1.back_edge)
      |> Enum.reject(&is_nil/1)
      |> Enum.uniq()
      |> Enum.map(&legacy_edge_key/1)

    vertex_keys ++ edge_keys
  end

  # Structured identities, not legacy strings: the divergence test needs both encodings.
  # A difference driven by adjacency order leaves the vertex sequences identical, so the
  # deciding comparison is only visible in the traversed edges.
  defp differing_identity_pairs(new_states, old_states) do
    Enum.zip(new_states, old_states)
    |> Enum.flat_map(fn {new_state, old_state} ->
      [{new_state.vertex, old_state.vertex}] ++
        edge_pair(new_state.back_edge, old_state.back_edge)
    end)
  end

  defp edge_pair(nil, _old_edge), do: []
  defp edge_pair(_new_edge, nil), do: []
  defp edge_pair(new_edge, old_edge), do: [{new_edge, old_edge}]

  # §4.3, decided definitionally: the pair diverges exactly when the two schemes rank it
  # differently. No predicate over the legacy strings alone can be correct, because a
  # legacy key cannot tell a separator from a colon inside a field. Both of these produce
  # the same first differing bytes ("x" vs "B") yet only the first flips:
  #
  #   {:elevator_hop, {:stop, "A"}, "x"} vs {:elevator_hop, {:stop, "A:B"}, "a"}  -> flips
  #   {:elevator_hop, {:stop, "A"}, "x"} vs {:elevator_hop, {:stop, "A"}, "B"}    -> agrees
  #
  # Comparing both orders over the structured identities also covers the 0x3A equality
  # case, where the legacy comparison is unresolved at the boundary and continues.
  defp divergent_order?(left, right) do
    legacy_first? = legacy_identity_key(left) <= legacy_identity_key(right)
    bytes_first? = identity_bytes(left) <= identity_bytes(right)

    legacy_first? != bytes_first?
  end

  defp legacy_identity_key(%_{} = edge), do: legacy_edge_key(edge)
  defp legacy_identity_key(vertex), do: legacy_vertex_key(vertex)

  defp identity_bytes(%_{} = edge), do: Edge.sort_bytes(edge)
  defp identity_bytes(vertex), do: Ordering.encode_vertex(vertex)

end
