defmodule PathwaysRouter.Itinerary.Steps do
  @moduledoc false

  alias PathwaysRouter.Graph.Edge.{
    ElevatorAlightEdge,
    ElevatorBoardEdge,
    ElevatorHopEdge,
    PathwayEdge
  }

  @two_pi 2.0 * :math.pi()

  @spec from_states([PathwaysRouter.State.t()]) :: [map()]
  def from_states(states) do
    states
    |> Enum.drop(1)
    |> Enum.reduce({[], nil, nil}, &process_state/2)
    |> elem(0)
    |> Enum.reverse()
  end

  defp process_state(%{back_edge: %ElevatorHopEdge{}}, acc), do: acc

  defp process_state(%{back_edge: %ElevatorAlightEdge{}}, {steps, _current, last_angle}) do
    step = step(:elevator, "elevator", 0.0, false)
    {[step | steps], :elevator, last_angle}
  end

  defp process_state(%{back_edge: %ElevatorBoardEdge{angle: angle}}, acc) do
    generic_step(acc, "ElevatorBoardEdge", 0.0, true, angle)
  end

  defp process_state(
         %{back_edge: %PathwayEdge{signposted_as: sign, distance: distance, angle: angle}},
         {steps, _current, _last_angle}
       )
       when is_binary(sign) do
    step = step(:follow_signs, sign, distance, false)
    {[step | steps], :signposted, angle}
  end

  defp process_state(
         %{back_edge: %PathwayEdge{distance: distance, angle: angle}},
         acc
       ) do
    generic_step(acc, "pathway", distance, true, angle)
  end

  defp process_state(_state, acc), do: acc

  defp generic_step(
         {[last | rest], {:generic, name}, _last_angle},
         name,
         distance,
         _derived?,
         angle
       ) do
    merged = %{last | distance_meters: last.distance_meters + distance}
    {[merged | rest], {:generic, name}, angle}
  end

  defp generic_step({steps, _current, last_angle}, name, distance, derived?, angle) do
    direction =
      if is_nil(last_angle) do
        :depart
      else
        relative_direction(last_angle, angle)
      end

    new_step = step(direction, name, distance, derived?)
    {[new_step | steps], {:generic, name}, angle}
  end

  defp relative_direction(last_angle, this_angle) do
    clockwise = normalize_angle(this_angle - last_angle)
    counterclockwise = @two_pi - clockwise

    cond do
      clockwise < 0.3 or counterclockwise < 0.3 -> :continue
      clockwise < 0.7 -> :slightly_right
      counterclockwise < 0.7 -> :slightly_left
      clockwise < 2.0 -> :right
      counterclockwise < 2.0 -> :left
      clockwise < :math.pi() -> :hard_right
      true -> :hard_left
    end
  end

  defp normalize_angle(angle) when angle < 0, do: angle + @two_pi
  defp normalize_angle(angle), do: angle

  defp step(direction, name, distance, derived?) do
    %{
      relative_direction: direction,
      street_name: name,
      distance_meters: distance,
      name_derived?: derived?
    }
  end
end
