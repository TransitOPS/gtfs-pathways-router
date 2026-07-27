defmodule PathwaysRouter.Search do
  @moduledoc false

  alias PathwaysRouter.Graph
  alias PathwaysRouter.Graph.Vertex
  alias PathwaysRouter.Ordering
  alias PathwaysRouter.Preferences
  alias PathwaysRouter.State
  alias PathwaysRouter.Traversal

  @spec shortest_path(Graph.t(), Vertex.key(), Vertex.key(), Preferences.t(), boolean()) ::
          {:ok, [State.t()]} | {:error, :no_path}
  def shortest_path(graph, from_key, to_key, preferences, wheelchair?) do
    case shortest_path_with_ties(graph, from_key, to_key, preferences, wheelchair?) do
      {:ok, states, _tie_count} -> {:ok, states}
      {:error, :no_path} -> {:error, :no_path}
    end
  end

  @spec shortest_path_with_ties(Graph.t(), Vertex.key(), Vertex.key(), Preferences.t(), boolean()) ::
          {:ok, [State.t()], non_neg_integer()} | {:error, :no_path}
  def shortest_path_with_ties(graph, from_key, to_key, preferences, wheelchair?) do
    if from_key == to_key do
      state = %State{
        vertex: from_key,
        elapsed_ms: 0,
        weight: 0.0,
        back_edge: nil,
        back_state: nil
      }

      {:ok, [state], 0}
    else
      initial = %State{
        vertex: from_key,
        elapsed_ms: 0,
        weight: 0.0,
        back_edge: nil,
        back_state: nil
      }

      queue_key = Ordering.queue_key(0.0, Map.fetch!(graph.sort_bytes, from_key))
      queue = :gb_sets.singleton({queue_key, from_key})
      known = %{from_key => initial}

      run(graph, to_key, preferences, wheelchair?, queue, known, %{}, %{})
    end
  end

  defp run(graph, to_key, prefs, wheelchair?, queue, known, settled, tied) do
    if :gb_sets.is_empty(queue) do
      {:error, :no_path}
    else
      {{queue_key, vertex}, rest} = :gb_sets.take_smallest(queue)
      known_state = Map.fetch!(known, vertex)

      cond do
        Map.has_key?(settled, vertex) ->
          run(graph, to_key, prefs, wheelchair?, rest, known, settled, tied)

        queue_key != Ordering.queue_key(known_state.weight, Map.fetch!(graph.sort_bytes, vertex)) ->
          run(graph, to_key, prefs, wheelchair?, rest, known, settled, tied)

        vertex == to_key ->
          states = reconstruct(known_state)
          {:ok, states, map_size(tied)}

        true ->
          settled = Map.put(settled, vertex, true)
          edges = Map.get(graph.out_edges, vertex, [])

          {queue, known, tied} =
            relax_edges(edges, known_state, prefs, wheelchair?, graph, rest, known, tied)

          run(graph, to_key, prefs, wheelchair?, queue, known, settled, tied)
      end
    end
  end

  defp relax_edges([], _state, _prefs, _wheelchair?, _graph, queue, known, tied) do
    {queue, known, tied}
  end

  defp relax_edges([edge | rest_edges], state, prefs, wheelchair?, graph, queue, known, tied) do
    {queue, known, tied} =
      case Traversal.traverse(edge, state, prefs, wheelchair?) do
        {:ok, new_state} -> maybe_update(new_state, graph, queue, known, tied)
        :blocked -> {queue, known, tied}
      end

    relax_edges(rest_edges, state, prefs, wheelchair?, graph, queue, known, tied)
  end

  # Both insertion sites build the entry here so the queue can never hold mixed shapes.
  defp queue_entry(new_state, graph) do
    {Ordering.queue_key(new_state.weight, Map.fetch!(graph.sort_bytes, new_state.vertex)),
     new_state.vertex}
  end

  defp maybe_update(new_state, graph, queue, known, tied) do
    vertex = new_state.vertex

    case Map.fetch(known, vertex) do
      :error ->
        known = Map.put(known, vertex, new_state)

        {:gb_sets.add(queue_entry(new_state, graph), queue), known, tied}

      {:ok, existing} ->
        cond do
          new_state.weight < existing.weight ->
            known = Map.put(known, vertex, new_state)
            tied = Map.delete(tied, vertex)

            {:gb_sets.add(queue_entry(new_state, graph), queue), known, tied}

          new_state.weight == existing.weight ->
            {queue, known, Map.put(tied, vertex, true)}

          true ->
            {queue, known, tied}
        end
    end
  end

  defp reconstruct(state), do: do_reconstruct(state, [])

  defp do_reconstruct(nil, acc), do: acc

  defp do_reconstruct(state, acc) do
    do_reconstruct(state.back_state, [state | acc])
  end
end
