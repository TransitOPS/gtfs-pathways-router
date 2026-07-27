defmodule PathwaysRouter.Feed do
  @moduledoc """
  The result of loading GTFS stops, pathways, and levels rows.

  Passed to `PathwaysRouter.build/1` to construct the routable graph.
  """

  alias PathwaysRouter.Feed.{Level, Pathway, Stop}

  @type t :: %__MODULE__{
          stops: %{String.t() => Stop.t()},
          pathways: [Pathway.t()],
          levels: %{String.t() => Level.t()}
        }

  defstruct stops: %{}, pathways: [], levels: %{}
end
