defmodule PathwaysRouter.Feed.Pathway do
  @moduledoc false

  @type t :: %__MODULE__{
          pathway_id: String.t(),
          mode: atom(),
          from_stop_id: String.t(),
          to_stop_id: String.t(),
          signposted_as: String.t() | nil,
          reversed_signposted_as: String.t() | nil,
          bidirectional?: boolean(),
          traversal_time: integer(),
          length: float(),
          stair_count: integer(),
          max_slope: float()
        }

  defstruct [
    :pathway_id,
    :mode,
    :from_stop_id,
    :to_stop_id,
    :signposted_as,
    :reversed_signposted_as,
    :bidirectional?,
    :traversal_time,
    :length,
    :stair_count,
    :max_slope
  ]
end
