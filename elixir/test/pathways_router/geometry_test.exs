defmodule PathwaysRouter.GeometryTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Geometry

  describe "distance/4" do
    @tag contract: ["C32"]
    test "identical coordinates return exactly 0.0" do
      assert Geometry.distance(40.7128, -74.0060, 40.7128, -74.0060) === 0.0
    end

    @tag contract: ["C30", "C31", "C76"]
    test "known station-scale pair returns the exact expected double" do
      result = Geometry.distance(40.7128, -74.0060, 40.7138, -74.0050)
      assert result === 139.52828221762067
    end
  end

  describe "radius identity" do
    test "6371.01 * 1000 === 6_371_010.0" do
      assert 6371.01 * 1000 === 6_371_010.0
    end
  end

  describe "direction_angle/4" do
    test "matches OTP's north-clockwise azimuth convention" do
      assert Geometry.direction_angle(40.0, -75.0, 40.001, -75.0) === 0.0

      assert_in_delta Geometry.direction_angle(40.0, -75.0, 40.0, -74.999),
                      :math.pi() / 2,
                      1.0e-15

      assert Geometry.direction_angle(40.0, -75.0, 40.0, -75.0) === :math.pi()
    end
  end
end
