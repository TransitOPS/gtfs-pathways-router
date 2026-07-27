defmodule PathwaysRouter.Graph.Vertex do
  @moduledoc false

  alias PathwaysRouter.Ordering

  @type key ::
          {:stop, String.t()}
          | {:entrance, String.t()}
          | {:pathway_node, String.t()}
          | {:boarding_area, String.t()}
          | {:elevator_hop, tuple(), String.t()}

  @type kind :: :stop | :entrance | :pathway_node | :boarding_area | :elevator_hop

  @doc """
  Builds a vertex key for a standard station element.
  """
  @spec element_key(kind(), String.t()) :: key()
  def element_key(kind, id)
      when kind in [:stop, :entrance, :pathway_node, :boarding_area] and is_binary(id) do
    {kind, id}
  end

  @doc """
  Builds an elevator hop vertex key scoped to a specific element and pathway.

  Two elevator pathways touching the same element produce distinct hop vertices,
  encoding C39's per-(element, pathway) labelling and making C40 true.
  """
  @spec elevator_hop_key(key(), String.t()) :: key()
  def elevator_hop_key(element_key, pathway_id) when is_binary(pathway_id) do
    {:elevator_hop, element_key, pathway_id}
  end

  @doc """
  Serializes a vertex key to canonical ordering-v1 bytes for deterministic ordering.

  The priority queue orders by the single packed byte key
  `Ordering.queue_key(weight, sort_bytes(vertex))`, not by a `{weight, bytes}` tuple;
  outgoing edges use this for tie-breaking.
  """
  @spec sort_bytes(key()) :: binary()
  def sort_bytes(key), do: Ordering.encode_vertex(key)
end
