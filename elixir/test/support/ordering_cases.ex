defmodule PathwaysRouter.OrderingCases do
  @moduledoc false

  @standard_kinds [:stop, :entrance, :pathway_node, :boarding_area]

  @spec identities() :: [{tuple(), [String.t()]}]
  def identities do
    for kind <- @standard_kinds,
        id <- ["", "plain", "A:B", "a\0b", "é", "🚇"] do
      {{kind, id}, ["v", Atom.to_string(kind), id]}
    end ++
      for kind <- @standard_kinds,
          id <- ["A", "A1", "🚇"],
          pathway_id <- ["pw-a", "pw:b"] do
        element = {kind, id}

        {{:elevator_hop, element, pathway_id},
         ["v", "elevator_hop", Atom.to_string(kind), id, pathway_id]}
      end
  end
end
