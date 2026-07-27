defmodule PathwaysRouter.Graph.Edge do
  @moduledoc false

  alias PathwaysRouter.Graph.Vertex
  alias PathwaysRouter.Ordering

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
  Produces canonical ordering-v1 bytes for deterministic edge traversal.

  Edges from the same vertex are visited in this order during search.
  """
  @spec sort_bytes(t()) :: binary()
  def sort_bytes(%PathwayEdge{from: from, to: to, pathway_id: pathway_id}),
    do: Ordering.encode_edge({:pathway, from, to, pathway_id})

  def sort_bytes(%ElevatorBoardEdge{from: from, to: to}),
    do: Ordering.encode_edge({:elevator_board, from, to})

  def sort_bytes(%ElevatorHopEdge{from: from, to: to}),
    do: Ordering.encode_edge({:elevator_hop, from, to})

  def sort_bytes(%ElevatorAlightEdge{from: from, to: to}),
    do: Ordering.encode_edge({:elevator_alight, from, to})
end
