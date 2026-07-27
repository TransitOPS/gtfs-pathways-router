defmodule PathwaysRouter.Feed.Level do
  @moduledoc false

  @type t :: %__MODULE__{
          level_id: String.t(),
          index: float(),
          name: String.t() | nil
        }

  defstruct [:level_id, :index, :name]
end
