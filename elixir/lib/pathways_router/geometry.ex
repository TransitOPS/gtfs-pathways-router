defmodule PathwaysRouter.Geometry do
  @moduledoc false

  @doc """
  Returns the great-circle distance in meters between two WGS84 coordinates.

  Reproduces OTP's accurate formula (C30) with its literal constants and
  evaluation order. Parameters are named lat/lon because OTP's Coordinate.y
  is latitude (C31).
  """
  @spec distance(float(), float(), float(), float()) :: float()
  def distance(lat1, lon1, lat2, lon2) do
    rlat1 = to_radians(lat1)
    rlon1 = to_radians(lon1)
    rlat2 = to_radians(lat2)
    rlon2 = to_radians(lon2)

    delta_lon = rlon2 - rlon1

    y =
      :math.sqrt(
        p2(:math.cos(rlat2) * :math.sin(delta_lon)) +
          p2(
            :math.cos(rlat1) * :math.sin(rlat2) -
              :math.sin(rlat1) * :math.cos(rlat2) * :math.cos(delta_lon)
          )
      )

    x =
      :math.sin(rlat1) * :math.sin(rlat2) +
        :math.cos(rlat1) * :math.cos(rlat2) * :math.cos(delta_lon)

    6371.01 * 1000 * :math.atan2(y, x)
  end

  @doc false
  @spec direction_angle(float(), float(), float(), float()) :: float()
  def direction_angle(lat1, lon1, lat2, lon2) do
    cos_lat = :math.cos(to_radians((lat1 + lat2) / 2.0))
    delta_y = lat2 - lat1
    delta_x = (lon2 - lon1) * cos_lat

    if abs(delta_x) < 1.0e-10 and abs(delta_y) < 1.0e-10 do
      :math.pi()
    else
      azimuth_degrees = :math.atan2(delta_x, delta_y) * 180.0 / :math.pi()
      azimuth_degrees * :math.pi() / 180.0
    end
  end

  defp to_radians(d), do: d * :math.pi() / 180.0

  defp p2(a), do: a * a
end
