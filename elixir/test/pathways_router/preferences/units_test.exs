defmodule PathwaysRouter.Preferences.UnitsTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Preferences.Units

  describe "ratio/1" do
    test "accepts integer inputs" do
      assert Units.ratio(0) === 0.0
      assert Units.ratio(1) === 1.0
    end

    @tag contract: ["C103"]
    test "0.083 rounds to 3 dp and stays 0.083" do
      assert Units.ratio(0.083) === 0.083
    end

    test "values within [0.0, 1.0] are accepted" do
      assert Units.ratio(0.0) === 0.0
      assert Units.ratio(1.0) === 1.0
      assert Units.ratio(0.5) === 0.5
    end

    test "raises for values outside [0.0, 1.0]" do
      assert_raise ArgumentError, fn -> Units.ratio(1.5) end
      assert_raise ArgumentError, fn -> Units.ratio(-0.1) end
    end
  end

  describe "reluctance/1" do
    test "accepts integer inputs" do
      assert Units.reluctance(1) === 1.0
      assert Units.reluctance(5) === 5.0
      assert Units.reluctance(10) === 10.0
    end

    @tag contract: ["C101", "C104"]
    test "|v| < 2 rounds to 2 dp" do
      assert Units.reluctance(1.335) === 1.34
      assert Units.reluctance(1.999) === 2.0
      assert Units.reluctance(0.125) === 0.13
    end

    test "|v| < 10 rounds to 1 dp" do
      assert Units.reluctance(2.05) === 2.1
      assert Units.reluctance(9.94) === 9.9
      assert Units.reluctance(5.55) === 5.6
    end

    test "|v| >= 10 rounds to 0 dp" do
      assert Units.reluctance(10.5) === 11.0
      assert Units.reluctance(25.4) === 25.0
      assert Units.reluctance(100.0) === 100.0
    end
  end

  describe "speed/1" do
    test "accepts integer inputs" do
      assert Units.speed(0) === 0.1
      assert Units.speed(5) === 5.0
      assert Units.speed(340) === 340.0
    end

    @tag contract: ["C102"]
    test "clamps [0, 0.1) up to 0.1" do
      assert Units.speed(0.05) === 0.1
      assert Units.speed(0.0) === 0.1
    end

    test "2 dp in [0.1, 2)" do
      assert Units.speed(1.335) === 1.34
      assert Units.speed(0.1) === 0.1
    end

    test "1 dp in [2, 10)" do
      assert Units.speed(2.05) === 2.1
      assert Units.speed(9.94) === 9.9
    end

    test "0 dp in [10, 340]" do
      assert Units.speed(10.5) === 11.0
      assert Units.speed(340.0) === 340.0
    end

    test "raises below 0" do
      assert_raise ArgumentError, fn -> Units.speed(-1.0) end
    end

    test "raises above 340" do
      assert_raise ArgumentError, fn -> Units.speed(341.0) end
    end
  end
end
