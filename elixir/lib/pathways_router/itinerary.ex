defmodule PathwaysRouter.Itinerary do
  @moduledoc """
  The result of a successful `PathwaysRouter.plan/2` call.

  Contains duration, distance, generalized cost, and turn-by-turn signage
  steps through the station.
  """

  alias PathwaysRouter.Graph.Edge.PathwayEdge
  alias PathwaysRouter.Itinerary.Steps

  @type step :: %{
          relative_direction:
            :depart
            | :hard_left
            | :left
            | :slightly_left
            | :continue
            | :slightly_right
            | :right
            | :hard_right
            | :follow_signs
            | :elevator,
          street_name: String.t(),
          distance_meters: float(),
          name_derived?: boolean()
        }

  @type t :: %__MODULE__{
          duration_seconds: integer(),
          distance_meters: float(),
          generalized_cost: integer(),
          steps: [step()]
        }

  defstruct [:duration_seconds, :distance_meters, :generalized_cost, :steps]

  @doc false
  @spec from_states([PathwaysRouter.State.t()]) :: t()
  def from_states(states) do
    last = List.last(states)

    distance =
      states
      |> Enum.drop(1)
      |> Enum.reduce(0.0, fn state, acc ->
        case state.back_edge do
          %PathwayEdge{distance: d} -> acc + d
          _ -> acc
        end
      end)

    %__MODULE__{
      duration_seconds: div(last.elapsed_ms + 999, 1000),
      distance_meters: distance,
      generalized_cost: otp_direct_itinerary_cost(last.weight),
      steps: Steps.from_states(states)
    }
  end

  # GraphPathToItineraryMapper wraps the final direct-path weight in Cost,
  # whose double constructor rounds to centiseconds and whose public
  # `toSeconds` value rounds those centiseconds to the nearest second.
  defp otp_direct_itinerary_cost(weight) do
    centiseconds = round(weight * 100)
    div(centiseconds + 50, 100)
  end
end
