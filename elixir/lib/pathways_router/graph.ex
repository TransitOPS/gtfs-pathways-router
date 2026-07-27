defmodule PathwaysRouter.Graph do
  @moduledoc false

  alias PathwaysRouter.Graph.{Edge, Vertex}

  @type t :: %__MODULE__{
          vertices: %{Vertex.key() => Vertex.key()},
          out_edges: %{Vertex.key() => [Edge.t()]},
          in_edges: %{Vertex.key() => [Edge.t()]}
        }

  defstruct vertices: %{}, out_edges: %{}, in_edges: %{}
end
