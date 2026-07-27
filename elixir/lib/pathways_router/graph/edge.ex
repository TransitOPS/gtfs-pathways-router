defmodule PathwaysRouter.Graph.Edge do
  @moduledoc false

  alias PathwaysRouter.Graph.Vertex

  defmodule PathwayEdge do
    @moduledoc false

    @type t :: %__MODULE__{
            from: Vertex.key(),
            to: Vertex.key(),
            traversal_time: integer(),
            distance: float(),
            steps: integer(),
            slope: float(),
            angle: float(),
            wheelchair_accessible: boolean(),
            signposted_as: String.t() | nil,
            pathway_id: String.t()
          }

    defstruct [
      :from,
      :to,
      :traversal_time,
      :distance,
      :steps,
      :slope,
      :angle,
      :wheelchair_accessible,
      :signposted_as,
      :pathway_id
    ]
  end

  defmodule ElevatorBoardEdge do
    @moduledoc false

    @type t :: %__MODULE__{
            from: Vertex.key(),
            to: Vertex.key(),
            angle: float()
          }

    defstruct [:from, :to, angle: :math.pi()]
  end

  defmodule ElevatorHopEdge do
    @moduledoc false

    @type t :: %__MODULE__{
            from: Vertex.key(),
            to: Vertex.key(),
            travel_time: integer(),
            levels: integer(),
            accessibility: :possible | :no_information | :not_possible
          }

    defstruct [:from, :to, :travel_time, :levels, accessibility: :possible]
  end

  defmodule ElevatorAlightEdge do
    @moduledoc false

    @type t :: %__MODULE__{
            from: Vertex.key(),
            to: Vertex.key()
          }

    defstruct [:from, :to]
  end

  @type t ::
          PathwayEdge.t() | ElevatorBoardEdge.t() | ElevatorHopEdge.t() | ElevatorAlightEdge.t()

  @doc """
  Produces a canonical string ordering for deterministic edge traversal.

  Edges from the same vertex are visited in this order during search.
  """
  @spec sort_key(t()) :: String.t()
  def sort_key(%PathwayEdge{to: to, pathway_id: pid}) do
    "pathway:" <> Vertex.sort_key(to) <> ":" <> pid
  end

  def sort_key(%ElevatorBoardEdge{to: to}) do
    "elevator_board:" <> Vertex.sort_key(to)
  end

  def sort_key(%ElevatorHopEdge{to: to}) do
    "elevator_hop:" <> Vertex.sort_key(to)
  end

  def sort_key(%ElevatorAlightEdge{to: to}) do
    "elevator_alight:" <> Vertex.sort_key(to)
  end
end
