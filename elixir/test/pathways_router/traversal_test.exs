defmodule PathwaysRouter.TraversalTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Graph.Edge.{
    ElevatorAlightEdge,
    ElevatorBoardEdge,
    ElevatorHopEdge,
    PathwayEdge
  }

  alias PathwaysRouter.Graph.Vertex
  alias PathwaysRouter.Preferences
  alias PathwaysRouter.State
  alias PathwaysRouter.Traversal

  @from Vertex.element_key(:stop, "s1")
  @to Vertex.element_key(:stop, "s2")

  defp fresh_state(vertex \\ @from) do
    %State{vertex: vertex, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
  end

  defp pathway_edge(overrides) do
    defaults = [
      from: @from,
      to: @to,
      traversal_time: 0,
      distance: 0.0,
      steps: 0,
      slope: 0.0,
      wheelchair_accessible: true,
      signposted_as: nil,
      pathway_id: "pw-1"
    ]

    struct(PathwayEdge, Keyword.merge(defaults, overrides))
  end

  defp otp_test_prefs do
    Preferences.new(
      walk: %{speed: 10.0},
      wheelchair: %{
        inaccessible_street_reluctance: 25.0,
        max_slope: 0.08,
        slope_exceeded_reluctance: 1.0,
        stairs_reluctance: 25.0
      }
    )
  end

  describe "PathwayEdgeTest reference table (§5.1)" do
    @tag contract: ["C57", "C62"]
    test "traversalTime: 60s time, weight 120" do
      edge = pathway_edge(traversal_time: 60)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), otp_test_prefs(), false)

      assert state.elapsed_ms == 60_000
      assert state.weight == 120.0
    end

    test "traversalTime overrides distance: 60s time, weight 120" do
      edge = pathway_edge(traversal_time: 60, distance: 1000.0)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), otp_test_prefs(), false)

      assert state.elapsed_ms == 60_000
      assert state.weight == 120.0
    end

    test "distance: 60m at speed 10 gives 6s, weight 12" do
      edge = pathway_edge(distance: 60.0)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), otp_test_prefs(), false)

      assert state.elapsed_ms == 6_000
      assert state.weight == 12.0
    end

    @tag contract: ["C64", "C65"]
    test "wheelchair inaccessible: 60m at speed 10 gives 6s, weight 300" do
      edge = pathway_edge(distance: 60.0, wheelchair_accessible: false)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), otp_test_prefs(), true)

      assert state.elapsed_ms == 6_000
      assert state.weight == 300.0
    end
  end

  describe "C106 slope penalty table" do
    setup do
      {:ok, prefs: otp_test_prefs()}
    end

    test "slope 0.07 → weight 120", %{prefs: prefs} do
      edge = pathway_edge(traversal_time: 60, distance: 100.0, slope: 0.07)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, true)

      assert state.elapsed_ms == 60_000
      assert trunc(state.weight) == 120
    end

    test "slope 0.08 → weight 120", %{prefs: prefs} do
      edge = pathway_edge(traversal_time: 60, distance: 100.0, slope: 0.08)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, true)

      assert state.elapsed_ms == 60_000
      assert trunc(state.weight) == 120
    end

    @tag contract: ["C64", "C106", "C107"]
    test "slope 0.09 → weight 239", %{prefs: prefs} do
      edge = pathway_edge(traversal_time: 60, distance: 100.0, slope: 0.09)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, true)

      assert state.elapsed_ms == 60_000
      assert trunc(state.weight) == 239
    end

    test "slope 0.091 → weight 251", %{prefs: prefs} do
      edge = pathway_edge(traversal_time: 60, distance: 100.0, slope: 0.091)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, true)

      assert state.elapsed_ms == 60_000
      assert trunc(state.weight) == 251
    end

    test "slope 0.0915 → weight 257", %{prefs: prefs} do
      edge = pathway_edge(traversal_time: 60, distance: 100.0, slope: 0.0915)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, true)

      assert state.elapsed_ms == 60_000
      assert trunc(state.weight) == 257
    end

    test "slope 0.11 → weight 480", %{prefs: prefs} do
      edge = pathway_edge(traversal_time: 60, distance: 100.0, slope: 0.11)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, true)

      assert state.elapsed_ms == 60_000
      assert trunc(state.weight) == 480
    end
  end

  describe "ElevatorHopEdgeTest reference table (§5.2)" do
    @tag contract: ["C79", "C80"]
    test "POSSIBLE, levels=1, travelTime unset, hopTime=20, reluctance=2.0, wheelchair → cost 40, time 20" do
      edge = %ElevatorHopEdge{from: @from, to: @to, travel_time: 0, levels: 1}
      prefs = Preferences.new(elevator: %{hop_time: 20, reluctance: 2.0})
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, true)

      assert state.weight == 40.0
      assert state.elapsed_ms == 20_000
    end

    test "POSSIBLE, levels=1, travelTime unset, hopTime=20, reluctance=2.0, no wheelchair → cost 40, time 20" do
      edge = %ElevatorHopEdge{from: @from, to: @to, travel_time: 0, levels: 1}
      prefs = Preferences.new(elevator: %{hop_time: 20, reluctance: 2.0})
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.weight == 40.0
      assert state.elapsed_ms == 20_000
    end

    test "POSSIBLE, levels=5, travelTime unset, hopTime=30, reluctance=1.0 → cost 150, time 150" do
      edge = %ElevatorHopEdge{from: @from, to: @to, travel_time: 0, levels: 5}
      prefs = Preferences.new(elevator: %{hop_time: 30, reluctance: 1.0})
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.weight == 150.0
      assert state.elapsed_ms == 150_000
    end

    @tag contract: ["C79"]
    test "POSSIBLE, levels=5, travelTime=25, hopTime=20, reluctance=3.0 → cost 75, time 25" do
      edge = %ElevatorHopEdge{from: @from, to: @to, travel_time: 25, levels: 5}
      prefs = Preferences.new(elevator: %{hop_time: 20, reluctance: 3.0})
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.weight == 75.0
      assert state.elapsed_ms == 25_000
    end

    @tag contract: ["C81"]
    test "travelTime=62 gives 62000ms elapsed" do
      edge = %ElevatorHopEdge{from: @from, to: @to, travel_time: 62, levels: 2}
      prefs = Preferences.default()
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.elapsed_ms == 62_000
    end

    @tag contract: ["C81"]
    test "travelTime 0 and -1 both fall back to hop time" do
      prefs = Preferences.new(elevator: %{hop_time: 20, reluctance: 2.0})

      for travel_time <- [0, -1] do
        edge = %ElevatorHopEdge{
          from: @from,
          to: @to,
          travel_time: travel_time,
          levels: 2
        }

        assert {:ok, %State{elapsed_ms: 40_000, weight: 80.0}} =
                 Traversal.traverse(edge, fresh_state(), prefs, false)
      end
    end

    @tag contract: ["C82", "C87", "C93"]
    test "wheelchair accessibility policies add costs or block an elevator hop" do
      prefs = Preferences.default()

      no_information = %ElevatorHopEdge{
        from: @from,
        to: @to,
        travel_time: 0,
        levels: 1,
        accessibility: :no_information
      }

      not_possible = %{no_information | accessibility: :not_possible}

      assert {:ok, %State{weight: 60.0}} =
               Traversal.traverse(no_information, fresh_state(), prefs, true)

      assert {:ok, %State{weight: 3640.0}} =
               Traversal.traverse(not_possible, fresh_state(), prefs, true)

      only_accessible =
        put_in(prefs.wheelchair.elevator.only_consider_accessible?, true)

      assert :blocked = Traversal.traverse(no_information, fresh_state(), only_accessible, true)
      assert :blocked = Traversal.traverse(not_possible, fresh_state(), only_accessible, true)
    end
  end

  describe "C86 default one-level elevator totals" do
    @tag contract: ["C43", "C86", "C87"]
    test "board + hop + alight = 110s, weight 236" do
      prefs = Preferences.default()
      hop_from = Vertex.elevator_hop_key(@from, "pw-1")
      hop_to = Vertex.elevator_hop_key(@to, "pw-1")

      board = %ElevatorBoardEdge{from: @from, to: hop_from}
      hop = %ElevatorHopEdge{from: hop_from, to: hop_to, travel_time: 0, levels: 1}
      alight = %ElevatorAlightEdge{from: hop_to, to: @to}

      {:ok, s1} = Traversal.traverse(board, fresh_state(), prefs, false)
      {:ok, s2} = Traversal.traverse(hop, s1, prefs, false)
      {:ok, s3} = Traversal.traverse(alight, s2, prefs, false)

      assert s1.elapsed_ms == 90_000
      assert s1.weight == 195.0

      assert s2.elapsed_ms == 110_000
      assert s2.weight == 235.0

      assert s3.elapsed_ms == 110_000
      assert s3.weight == 236.0
    end
  end

  describe "C57 branch isolation" do
    @tag contract: ["C57"]
    test "branch 1: traversal_time != 0 takes precedence" do
      edge = pathway_edge(traversal_time: 30, distance: 100.0, steps: 5)
      prefs = Preferences.default()
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.elapsed_ms == 30_000
    end

    @tag contract: ["C57", "C60"]
    test "branch 2: distance > 0 when traversal_time is 0" do
      edge = pathway_edge(traversal_time: 0, distance: 13.3, steps: 5)
      prefs = Preferences.default()
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.elapsed_ms == trunc(1000.0 * 13.3 / 1.33)
    end

    test "branch 3: steps > 0 when traversal_time and distance are 0" do
      edge = pathway_edge(traversal_time: 0, distance: 0.0, steps: 10)
      prefs = Preferences.default()
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.elapsed_ms == trunc(1000.0 * 0.4 * 10 / 1.33)
    end

    test "branch 4: no time adds weight 1, zero elapsed" do
      edge = pathway_edge(traversal_time: 0, distance: 0.0, steps: 0)
      prefs = Preferences.default()
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.elapsed_ms == 0
      assert state.weight == 1.0
    end
  end

  describe "C58 negative steps truncation" do
    @tag contract: ["C58"]
    test "negative steps does not trigger stairs branch — falls to zero-time" do
      edge = pathway_edge(traversal_time: 0, distance: 0.0, steps: -7)
      prefs = Preferences.default()
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.elapsed_ms == 0
      assert state.weight == 1.0
    end

    @tag contract: ["C58", "C59", "C63"]
    test "positive steps computes time via trunc (C58)" do
      edge = pathway_edge(traversal_time: 0, distance: 0.0, steps: 7)
      prefs = Preferences.default()
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.elapsed_ms == trunc(1000.0 * 0.4 * 7 / 1.33)
      assert state.elapsed_ms == 2_105
    end

    @tag contract: ["C59", "C72"]
    test "negative steps is not stairs — no stairs reluctance (C59/C72)" do
      edge = pathway_edge(traversal_time: 60, steps: -3)
      prefs = Preferences.default()
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.weight == 60.0 * 2.0
    end
  end

  describe "C61 empty pathway" do
    @tag contract: ["C61", "C71"]
    test "adds weight 1 and zero time" do
      edge = pathway_edge(traversal_time: 0, distance: 0.0, steps: 0, slope: 0.0)
      prefs = Preferences.default()
      s0 = fresh_state()
      {:ok, state} = Traversal.traverse(edge, s0, prefs, false)

      assert state.elapsed_ms == 0
      assert state.weight == s0.weight + 1.0
    end
  end

  describe "C68 stairs time factor exclusion" do
    @tag contract: ["C68"]
    test "stairs and walkway edges with the same traversal time add the same elapsed time" do
      prefs = Preferences.default()
      walkway = pathway_edge(traversal_time: 30, steps: 0)
      stairs = pathway_edge(traversal_time: 30, steps: 12)

      {:ok, walkway_state} = Traversal.traverse(walkway, fresh_state(), prefs, false)
      {:ok, stairs_state} = Traversal.traverse(stairs, fresh_state(), prefs, false)

      assert walkway_state.elapsed_ms == 30_000
      assert stairs_state.elapsed_ms == 30_000
    end
  end

  describe "C66 reverse slope symmetry" do
    @tag contract: ["C66"]
    test "negated slope is penalised identically" do
      prefs = otp_test_prefs()

      fwd = pathway_edge(traversal_time: 60, distance: 100.0, slope: 0.09)
      rev = pathway_edge(traversal_time: 60, distance: 100.0, slope: -0.09)

      {:ok, s_fwd} = Traversal.traverse(fwd, fresh_state(), prefs, true)
      {:ok, s_rev} = Traversal.traverse(rev, fresh_state(), prefs, true)

      assert s_fwd.weight == s_rev.weight
    end
  end

  describe "C67 slope_exceeded_reluctance == 0 disables slope term" do
    @tag contract: ["C67"]
    test "no slope penalty when reluctance is zero" do
      prefs =
        Preferences.new(
          walk: %{speed: 10.0},
          wheelchair: %{
            inaccessible_street_reluctance: 25.0,
            max_slope: 0.08,
            slope_exceeded_reluctance: 0.0,
            stairs_reluctance: 25.0
          }
        )

      edge = pathway_edge(traversal_time: 60, distance: 100.0, slope: 0.11)
      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, true)

      assert trunc(state.weight) == 120
    end
  end

  describe "C69 inaccessible pathway is never blocked" do
    @tag contract: ["C69"]
    test "wheelchair user on inaccessible pathway gets a state, not :blocked" do
      edge = pathway_edge(distance: 60.0, wheelchair_accessible: false)
      prefs = otp_test_prefs()
      result = Traversal.traverse(edge, fresh_state(), prefs, true)

      assert {:ok, %State{}} = result
    end
  end

  describe "state back-references" do
    @tag contract: ["C88", "C94"]
    test "traverse sets back_edge and back_state" do
      edge = pathway_edge(traversal_time: 60)
      prefs = Preferences.default()
      s0 = fresh_state()
      {:ok, s1} = Traversal.traverse(edge, s0, prefs, false)

      assert s1.vertex == @to
      assert s1.back_edge == edge
      assert s1.back_state == s0
    end
  end

  describe "elevator board edge" do
    @tag contract: ["C78"]
    test "board uses board_slack time and board_cost + reluctance * time weight" do
      prefs = Preferences.default()
      hop_v = Vertex.elevator_hop_key(@from, "pw-1")
      edge = %ElevatorBoardEdge{from: @from, to: hop_v}

      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.elapsed_ms == 90_000
      assert state.weight == 15.0 + 2.0 * 90.0
    end
  end

  describe "elevator alight edge" do
    @tag contract: ["C85"]
    test "alight adds weight 1, no time" do
      prefs = Preferences.default()
      edge = %ElevatorAlightEdge{from: @from, to: @to}

      {:ok, state} = Traversal.traverse(edge, fresh_state(), prefs, false)

      assert state.elapsed_ms == 0
      assert state.weight == 1.0
    end
  end

  describe "weight accumulation" do
    @tag contract: ["C92"]
    test "weight accumulates from prior state" do
      edge = pathway_edge(traversal_time: 60)
      prefs = Preferences.default()
      s0 = %State{vertex: @from, elapsed_ms: 5_000, weight: 10.0, back_edge: nil, back_state: nil}
      {:ok, s1} = Traversal.traverse(edge, s0, prefs, false)

      assert s1.elapsed_ms == 65_000
      assert s1.weight == 10.0 + 120.0
    end
  end
end
