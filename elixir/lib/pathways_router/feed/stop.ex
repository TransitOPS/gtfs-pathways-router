defmodule PathwaysRouter.Feed.Stop do
  @moduledoc false

  @type t :: %__MODULE__{
          id: String.t(),
          name: String.t() | nil,
          code: String.t() | nil,
          desc: String.t() | nil,
          lat: float() | nil,
          lon: float() | nil,
          location_type: integer(),
          wheelchair_boarding: atom(),
          level_id: String.t() | nil,
          parent_station: String.t() | nil
        }

  defstruct [
    :id,
    :name,
    :code,
    :desc,
    :lat,
    :lon,
    :location_type,
    :wheelchair_boarding,
    :level_id,
    :parent_station
  ]
end
