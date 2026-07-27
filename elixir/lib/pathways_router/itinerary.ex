defmodule PathwaysRouter.Itinerary do
  @moduledoc """
  The result of a successful `PathwaysRouter.plan/2` call.

  Contains duration, distance, generalized cost, and turn-by-turn signage
  steps through the station.
  """

  alias PathwaysRouter.Graph.Edge.PathwayEdge
  alias PathwaysRouter.Itinerary.Steps

  @type step :: %{
          relative_direction: :depart | :follow_signs | :elevator | :continue,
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
    first = hd(states)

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
      generalized_cost: trunc(last.weight - first.weight),
      steps: Steps.from_states(states)
    }
  end
end
