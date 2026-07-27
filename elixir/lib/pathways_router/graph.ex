defmodule PathwaysRouter.Graph do
  @moduledoc """
  The routable station graph produced by `PathwaysRouter.build/1`.

  Passed to `PathwaysRouter.plan/2` for trip planning. Build once per feed
  version and plan many times against the result.
  """

  alias PathwaysRouter.Graph.{Edge, Vertex}

  @type t :: %__MODULE__{
          vertices: %{Vertex.key() => Vertex.key()},
          out_edges: %{Vertex.key() => [Edge.t()]},
          in_edges: %{Vertex.key() => [Edge.t()]}
        }

  defstruct vertices: %{}, out_edges: %{}, in_edges: %{}
end
