defmodule PathwaysRouter.Itinerary.Steps do
  @moduledoc false

  alias PathwaysRouter.Graph.Edge.{
    ElevatorAlightEdge,
    ElevatorBoardEdge,
    ElevatorHopEdge,
    PathwayEdge
  }

  @spec from_states([PathwaysRouter.State.t()]) :: [map()]
  def from_states(states) do
    states
    |> Enum.drop(1)
    |> Enum.map(&raw_step/1)
    |> Enum.reject(&is_nil/1)
    |> merge_generics([])
    |> assign_directions(false)
  end

  defp raw_step(%{back_edge: %ElevatorAlightEdge{}}) do
    {:elevator, "elevator", 0.0, false}
  end

  defp raw_step(%{back_edge: %ElevatorBoardEdge{}}), do: nil
  defp raw_step(%{back_edge: %ElevatorHopEdge{}}), do: nil

  defp raw_step(%{back_edge: %PathwayEdge{signposted_as: sign, distance: dist}})
       when is_binary(sign) do
    {:signposted, sign, dist, false}
  end

  defp raw_step(%{back_edge: %PathwayEdge{distance: dist}}) do
    {:generic, "pathway", dist, true}
  end

  defp raw_step(_), do: nil

  defp merge_generics([], acc), do: Enum.reverse(acc)

  defp merge_generics([{:generic, name, dist, derived?} | rest], [
         {:generic, name, acc_dist, derived?} | acc_rest
       ]) do
    merge_generics(rest, [{:generic, name, acc_dist + dist, derived?} | acc_rest])
  end

  defp merge_generics([step | rest], acc) do
    merge_generics(rest, [step | acc])
  end

  defp assign_directions([], _seen_generic?), do: []

  defp assign_directions([{:elevator, name, dist, derived?} | rest], seen?) do
    [
      %{
        relative_direction: :elevator,
        street_name: name,
        distance_meters: dist,
        name_derived?: derived?
      }
      | assign_directions(rest, seen?)
    ]
  end

  defp assign_directions([{:signposted, name, dist, derived?} | rest], seen?) do
    [
      %{
        relative_direction: :follow_signs,
        street_name: name,
        distance_meters: dist,
        name_derived?: derived?
      }
      | assign_directions(rest, seen?)
    ]
  end

  defp assign_directions([{:generic, name, dist, derived?} | rest], false) do
    [
      %{
        relative_direction: :depart,
        street_name: name,
        distance_meters: dist,
        name_derived?: derived?
      }
      | assign_directions(rest, true)
    ]
  end

  defp assign_directions([{:generic, name, dist, derived?} | rest], true) do
    [
      %{
        relative_direction: :continue,
        street_name: name,
        distance_meters: dist,
        name_derived?: derived?
      }
      | assign_directions(rest, true)
    ]
  end
end
