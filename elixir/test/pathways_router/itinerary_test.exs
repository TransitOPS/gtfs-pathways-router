defmodule PathwaysRouter.ItineraryTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Graph.Edge.{
    ElevatorAlightEdge,
    ElevatorBoardEdge,
    ElevatorHopEdge,
    PathwayEdge
  }

  alias PathwaysRouter.Itinerary
  alias PathwaysRouter.State

  describe "from_states/1 aggregation" do
    @tag contract: ["C137", "C138"]
    test "entrance→elevator→platform reports non-zero duration and cost with zero distance (C137)" do
      board = %ElevatorBoardEdge{from: :entrance, to: :e1}
      hop = %ElevatorHopEdge{from: :e1, to: :e2, travel_time: 5, levels: 1}
      alight = %ElevatorAlightEdge{from: :e2, to: :platform}

      s0 = %State{vertex: :entrance, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :e1, elapsed_ms: 2000, weight: 4.0, back_edge: board, back_state: s0}
      s2 = %State{vertex: :e2, elapsed_ms: 7000, weight: 14.0, back_edge: hop, back_state: s1}

      s3 = %State{
        vertex: :platform,
        elapsed_ms: 7000,
        weight: 15.0,
        back_edge: alight,
        back_state: s2
      }

      itinerary = Itinerary.from_states([s0, s1, s2, s3])

      assert itinerary.distance_meters == 0.0
      assert itinerary.duration_seconds > 0
      assert itinerary.generalized_cost > 0
    end

    @tag contract: ["C89", "C139"]
    test "duration uses integer ceiling (C89)" do
      edge = %PathwayEdge{
        from: :a,
        to: :b,
        traversal_time: 10,
        distance: 5.0,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-1"
      }

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 1001, weight: 2.0, back_edge: edge, back_state: s0}

      itinerary = Itinerary.from_states([s0, s1])

      assert itinerary.duration_seconds == 2
    end

    test "duration of exactly 1000ms is 1 second" do
      edge = %PathwayEdge{
        from: :a,
        to: :b,
        traversal_time: 1,
        distance: 5.0,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-1"
      }

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 1000, weight: 2.0, back_edge: edge, back_state: s0}

      itinerary = Itinerary.from_states([s0, s1])

      assert itinerary.duration_seconds == 1
    end

    @tag contract: ["C108"]
    test "direct-itinerary generalized cost uses OTP Cost rounding (C108)" do
      edge = %PathwayEdge{
        from: :a,
        to: :b,
        traversal_time: 10,
        distance: 5.0,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-1"
      }

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}

      for {weight, expected} <- [{0.494, 0}, {0.495, 1}, {7.494, 7}, {7.495, 8}] do
        s1 = %State{
          vertex: :b,
          elapsed_ms: 10_000,
          weight: weight,
          back_edge: edge,
          back_state: s0
        }

        assert Itinerary.from_states([s0, s1]).generalized_cost == expected
      end
    end

    @tag contract: ["C74", "C75", "C136"]
    test "distance sums only PathwayEdge distances" do
      e1 = %PathwayEdge{
        from: :a,
        to: :b,
        traversal_time: 10,
        distance: 15.5,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-1"
      }

      e2 = %PathwayEdge{
        from: :b,
        to: :c,
        traversal_time: 10,
        distance: 24.5,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-2"
      }

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 10_000, weight: 20.0, back_edge: e1, back_state: s0}
      s2 = %State{vertex: :c, elapsed_ms: 20_000, weight: 40.0, back_edge: e2, back_state: s1}

      itinerary = Itinerary.from_states([s0, s1, s2])

      assert itinerary.distance_meters == 40.0
    end

    test "includes steps from Steps.from_states" do
      edge = %PathwayEdge{
        from: :a,
        to: :b,
        traversal_time: 10,
        distance: 5.0,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: "Exit B",
        pathway_id: "pw-1"
      }

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 10_000, weight: 20.0, back_edge: edge, back_state: s0}

      itinerary = Itinerary.from_states([s0, s1])

      assert length(itinerary.steps) == 1
      assert hd(itinerary.steps).street_name == "Exit B"
    end
  end
end
