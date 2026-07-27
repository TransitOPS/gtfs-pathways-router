defmodule PathwaysRouter.State do
  @moduledoc false

  alias PathwaysRouter.Graph.Edge

  @type t :: %__MODULE__{
          vertex: term(),
          elapsed_ms: integer(),
          weight: float(),
          back_edge: Edge.t() | nil,
          back_state: t() | nil
        }

  defstruct [:vertex, :elapsed_ms, :weight, :back_edge, :back_state]
end
