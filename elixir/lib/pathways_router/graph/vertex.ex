defmodule PathwaysRouter.Graph.Vertex do
  @moduledoc false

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
  Serializes a vertex key to a canonical string for deterministic ordering.

  The priority queue orders by `{weight, sort_key(vertex)}` and outgoing edges
  use this for tie-breaking.
  """
  @spec sort_key(key()) :: String.t()
  def sort_key({:stop, id}), do: "stop:" <> id
  def sort_key({:entrance, id}), do: "entrance:" <> id
  def sort_key({:pathway_node, id}), do: "pathway_node:" <> id
  def sort_key({:boarding_area, id}), do: "boarding_area:" <> id

  def sort_key({:elevator_hop, element_key, pathway_id}) do
    "elevator_hop:" <> sort_key(element_key) <> ":" <> pathway_id
  end
end
