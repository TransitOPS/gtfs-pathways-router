defmodule PathwaysRouter.Traversal do
  @moduledoc false

  alias PathwaysRouter.Graph.Edge.{
    ElevatorAlightEdge,
    ElevatorBoardEdge,
    ElevatorHopEdge,
    PathwayEdge
  }

  alias PathwaysRouter.Preferences
  alias PathwaysRouter.State

  @spec traverse(PathwaysRouter.Graph.Edge.t(), State.t(), Preferences.t(), boolean()) ::
          {:ok, State.t()} | :blocked
  def traverse(edge, state, preferences, wheelchair?)

  def traverse(%PathwayEdge{} = edge, state, prefs, wheelchair?) do
    time_ms = pathway_time_ms(edge, prefs)

    if time_ms > 0 do
      reluctance = pathway_reluctance(edge, prefs, wheelchair?)
      weight = time_ms / 1000.0 * reluctance

      {:ok,
       %State{
         vertex: edge.to,
         elapsed_ms: state.elapsed_ms + time_ms,
         weight: state.weight + weight,
         back_edge: edge,
         back_state: state
       }}
    else
      {:ok,
       %State{
         vertex: edge.to,
         elapsed_ms: state.elapsed_ms,
         weight: state.weight + 1.0,
         back_edge: edge,
         back_state: state
       }}
    end
  end

  def traverse(%ElevatorBoardEdge{} = edge, state, prefs, _wheelchair?) do
    time = prefs.elevator.board_slack
    weight = prefs.elevator.board_cost + prefs.elevator.reluctance * time

    {:ok,
     %State{
       vertex: edge.to,
       elapsed_ms: state.elapsed_ms + time * 1000,
       weight: state.weight + weight,
       back_edge: edge,
       back_state: state
     }}
  end

  def traverse(%ElevatorHopEdge{} = edge, state, prefs, wheelchair?) do
    time =
      if edge.travel_time > 0 do
        edge.travel_time
      else
        trunc(prefs.elevator.hop_time * edge.levels)
      end

    with {:ok, accessibility_cost} <- elevator_accessibility_cost(edge, prefs, wheelchair?) do
      weight = prefs.elevator.reluctance * time + accessibility_cost

      {:ok,
       %State{
         vertex: edge.to,
         elapsed_ms: state.elapsed_ms + time * 1000,
         weight: state.weight + weight,
         back_edge: edge,
         back_state: state
       }}
    end
  end

  def traverse(%ElevatorAlightEdge{} = edge, state, _prefs, _wheelchair?) do
    {:ok,
     %State{
       vertex: edge.to,
       elapsed_ms: state.elapsed_ms,
       weight: state.weight + 1.0,
       back_edge: edge,
       back_state: state
     }}
  end

  defp pathway_time_ms(%PathwayEdge{traversal_time: tt}, _prefs) when tt != 0 do
    1000 * tt
  end

  defp pathway_time_ms(%PathwayEdge{distance: d}, prefs) when d > 0 do
    trunc(1000.0 * d / prefs.walk.speed)
  end

  defp pathway_time_ms(%PathwayEdge{steps: s}, prefs) when s > 0 do
    trunc(1000.0 * 0.4 * abs(s) / prefs.walk.speed)
  end

  defp pathway_time_ms(%PathwayEdge{}, _prefs), do: 0

  defp pathway_reluctance(edge, prefs, false) do
    reluctance = prefs.walk.reluctance
    if stairs?(edge), do: reluctance * prefs.walk.stairs_reluctance, else: reluctance
  end

  defp pathway_reluctance(edge, prefs, true) do
    reluctance =
      if edge.wheelchair_accessible,
        do: 1.0,
        else: prefs.wheelchair.inaccessible_street_reluctance

    reluctance = reluctance * prefs.walk.reluctance

    reluctance =
      if stairs?(edge), do: reluctance * prefs.wheelchair.stairs_reluctance, else: reluctance

    slope_exceeded_by = abs(edge.slope) - prefs.wheelchair.max_slope

    if slope_exceeded_by > 0.0 and prefs.wheelchair.slope_exceeded_reluctance > 0.0 do
      reluctance * (1.0 + 100.0 * slope_exceeded_by * prefs.wheelchair.slope_exceeded_reluctance)
    else
      reluctance
    end
  end

  defp stairs?(%PathwayEdge{steps: s}), do: s > 0

  defp elevator_accessibility_cost(_edge, _prefs, false), do: {:ok, 0}

  defp elevator_accessibility_cost(%ElevatorHopEdge{accessibility: :possible}, _prefs, true),
    do: {:ok, 0}

  defp elevator_accessibility_cost(%ElevatorHopEdge{accessibility: accessibility}, prefs, true) do
    policy = prefs.wheelchair.elevator

    if policy.only_consider_accessible? do
      :blocked
    else
      case accessibility do
        :no_information -> {:ok, policy.unknown_cost}
        :not_possible -> {:ok, policy.inaccessible_cost}
      end
    end
  end
end
