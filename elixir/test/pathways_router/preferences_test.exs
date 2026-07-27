defmodule PathwaysRouter.PreferencesTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Preferences

  describe "default/0" do
    @tag contract: ["C95", "C97", "C98", "C99", "C100"]
    test "returns exact unrounded OTP defaults" do
      prefs = Preferences.default()

      assert prefs.walk === %{
               speed: 1.33,
               reluctance: 2.0,
               board_cost: 600,
               stairs_reluctance: 2.0,
               stairs_time_factor: 3.0,
               safety_factor: 1.0
             }

      assert prefs.wheelchair === %{
               trip: %{
                 only_consider_accessible?: true,
                 unknown_cost: 9_999_999,
                 inaccessible_cost: 9_999_999
               },
               stop: %{
                 only_consider_accessible?: true,
                 unknown_cost: 9_999_999,
                 inaccessible_cost: 9_999_999
               },
               elevator: %{
                 only_consider_accessible?: false,
                 unknown_cost: 20,
                 inaccessible_cost: 3600
               },
               inaccessible_street_reluctance: 25.0,
               max_slope: 0.083,
               slope_exceeded_reluctance: 1.0,
               stairs_reluctance: 100.0
             }

      assert prefs.elevator === %{board_cost: 15, board_slack: 90, hop_time: 20, reluctance: 2.0}

      assert prefs.street === %{
               turn_reluctance: 1.0,
               max_direct_duration: 14_400,
               routing_timeout: 5
             }

      refute Map.has_key?(prefs.street, :dominance)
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

    test "accepts integer caller overrides" do
      prefs =
        Preferences.new(
          walk: %{speed: 5, reluctance: 1},
          wheelchair: %{max_slope: 1},
          elevator: %{reluctance: 2}
        )

      assert prefs.walk.speed === 5.0
      assert prefs.walk.reluctance === 1.0
      assert prefs.wheelchair.max_slope === 1.0
      assert prefs.elevator.reluctance === 2.0
    end

    test "non-overridden fields retain defaults" do
      prefs = Preferences.new(walk: %{speed: 1.5})
      assert prefs.walk.reluctance === 2.0
      assert prefs.wheelchair === Preferences.default().wheelchair
    end
  end
end
