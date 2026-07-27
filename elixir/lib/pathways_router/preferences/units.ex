defmodule PathwaysRouter.Preferences.Units do
  @moduledoc false

  import Decimal, only: [from_float: 1]

  @doc """
  Normalizes a reluctance value using HALF_UP rounding with magnitude bands.

  |v| < 2 → 2 dp, |v| < 10 → 1 dp, else → 0 dp.
  """
  @spec reluctance(number()) :: float()
  def reluctance(v) do
    abs_v = abs(v)

    dp =
      cond do
        abs_v < 2 -> 2
        abs_v < 10 -> 1
        true -> 0
      end

    round_half_up(v, dp)
  end

  @doc """
  Normalizes a speed value with clamping and range guards.

  Raises below 0, clamps [0, 0.1) to 0.1, rounds by band, raises above 340.
  """
  @spec speed(number()) :: float()
  def speed(v) when v < 0, do: raise(ArgumentError, "speed must not be negative: #{v}")
  def speed(v) when v > 340, do: raise(ArgumentError, "speed must not exceed 340: #{v}")

  def speed(v) do
    v = if v < 0.1, do: 0.1, else: v

    dp =
      cond do
        v < 2 -> 2
        v < 10 -> 1
        true -> 0
      end

    round_half_up(v, dp)
  end

  @doc """
  Normalizes a ratio to 3 dp, raising outside [0.0, 1.0].
  """
  @spec ratio(number()) :: float()
  def ratio(v) when v < 0.0 or v > 1.0,
    do: raise(ArgumentError, "ratio must be in [0.0, 1.0]: #{v}")

  def ratio(v), do: round_half_up(v, 3)

  defp round_half_up(v, dp) do
    v
    |> Kernel.*(1.0)
    |> from_float()
    |> Decimal.round(dp, :half_up)
    |> Decimal.to_float()
  end
end
