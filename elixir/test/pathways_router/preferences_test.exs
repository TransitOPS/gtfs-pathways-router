defmodule PathwaysRouter.PreferencesTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Preferences

  describe "default/0" do
    test "returns exact unrounded OTP defaults" do
      prefs = Preferences.default()

      assert prefs.walk === %{speed: 1.33, reluctance: 2.0, stairs_reluctance: 2.0}

      assert prefs.wheelchair === %{
               inaccessible_street_reluctance: 25.0,
               max_slope: 0.083,
               slope_exceeded_reluctance: 1.0,
               stairs_reluctance: 100.0
             }

      assert prefs.elevator === %{board_cost: 15, board_slack: 90, hop_time: 20, reluctance: 2.0}
    end

    test "default values are not rounded through Units" do
      prefs = Preferences.default()
      assert prefs.walk.speed === 1.33
      assert prefs.wheelchair.max_slope === 0.083
    end
  end

  describe "new/1" do
    test "applies Units normalization to caller overrides" do
      prefs = Preferences.new(walk: %{speed: 1.335})
      assert prefs.walk.speed === 1.34
    end

    test "non-overridden fields retain defaults" do
      prefs = Preferences.new(walk: %{speed: 1.5})
      assert prefs.walk.reluctance === 2.0
      assert prefs.wheelchair === Preferences.default().wheelchair
    end
  end
end
