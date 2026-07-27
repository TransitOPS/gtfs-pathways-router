defmodule PathwaysRouter.Preferences do
  @moduledoc """
  Routing preferences for walk, wheelchair, and elevator traversal.

  `default/0` returns raw OTP literals without normalization.
  `new/1` applies `Preferences.Units` normalization to caller overrides only.
  """

  alias PathwaysRouter.Preferences.Units

  @enforce_keys [:walk, :wheelchair, :elevator]
  defstruct [:walk, :wheelchair, :elevator]

  @type t :: %__MODULE__{
          walk: map(),
          wheelchair: map(),
          elevator: map()
        }

  @doc """
  Returns exact OTP default preferences with no rounding applied.
  """
  @spec default() :: t()
  def default do
    %__MODULE__{
      walk: %{speed: 1.33, reluctance: 2.0, stairs_reluctance: 2.0},
      wheelchair: %{
        inaccessible_street_reluctance: 25.0,
        max_slope: 0.083,
        slope_exceeded_reluctance: 1.0,
        stairs_reluctance: 100.0
      },
      elevator: %{board_cost: 15, board_slack: 90, hop_time: 20, reluctance: 2.0}
    }
  end

  @doc """
  Builds preferences from caller overrides, normalizing numeric values through Units.

  Non-overridden fields retain their exact defaults.
  """
  @spec new(keyword()) :: t()
  def new(overrides \\ []) do
    base = default()

    Enum.reduce(overrides, base, fn {category, fields}, acc ->
      normalized = normalize_category(category, fields)
      Map.put(acc, category, Map.merge(Map.get(base, category), normalized))
    end)
  end

  defp normalize_category(:walk, fields) do
    fields
    |> normalize_field(:speed, &Units.speed/1)
    |> normalize_field(:reluctance, &Units.reluctance/1)
    |> normalize_field(:stairs_reluctance, &Units.reluctance/1)
  end

  defp normalize_category(:wheelchair, fields) do
    fields
    |> normalize_field(:inaccessible_street_reluctance, &Units.reluctance/1)
    |> normalize_field(:max_slope, &Units.ratio/1)
    |> normalize_field(:slope_exceeded_reluctance, &Units.reluctance/1)
    |> normalize_field(:stairs_reluctance, &Units.reluctance/1)
  end

  defp normalize_category(:elevator, fields) do
    fields
    |> normalize_field(:reluctance, &Units.reluctance/1)
  end

  defp normalize_field(fields, key, fun) do
    case Map.fetch(fields, key) do
      {:ok, v} -> Map.put(fields, key, fun.(v))
      :error -> fields
    end
  end
end
