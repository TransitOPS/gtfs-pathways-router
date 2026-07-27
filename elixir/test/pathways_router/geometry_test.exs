defmodule PathwaysRouter.GeometryTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Geometry

  describe "distance/4" do
    test "identical coordinates return exactly 0.0" do
      assert Geometry.distance(40.7128, -74.0060, 40.7128, -74.0060) === 0.0
    end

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
end
