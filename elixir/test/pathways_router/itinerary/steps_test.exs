defmodule PathwaysRouter.Itinerary.StepsTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Graph.Edge.{
    ElevatorAlightEdge,
    ElevatorBoardEdge,
    ElevatorHopEdge,
    PathwayEdge
  }

  alias PathwaysRouter.Itinerary.Steps
  alias PathwaysRouter.State

  defp pathway_edge(from, to, opts) do
    %PathwayEdge{
      from: from,
      to: to,
      traversal_time: Keyword.get(opts, :traversal_time, 10),
      distance: Keyword.get(opts, :distance, 5.0),
      steps: Keyword.get(opts, :steps, 0),
      slope: 0.0,
      angle: Keyword.get(opts, :angle, 0.0),
      wheelchair_accessible: true,
      signposted_as: Keyword.get(opts, :signposted_as, nil),
      pathway_id: Keyword.get(opts, :pathway_id, "pw-#{from}-#{to}")
    }
  end

  describe "ElevatorAlightEdge dispatch" do
    @tag contract: ["C85", "C140", "C145"]
    test "produces :elevator direction with street_name elevator and zero distance" do
      alight = %ElevatorAlightEdge{from: :e1, to: :platform}

      states = [
        %State{vertex: :e1, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil},
        %State{
          vertex: :platform,
          elapsed_ms: 5000,
          weight: 10.0,
          back_edge: alight,
          back_state: nil
        }
      ]

      [step] = Steps.from_states(states)

      assert step.relative_direction == :elevator
      assert step.street_name == "elevator"
      assert step.distance_meters == 0.0
      assert step.name_derived? == false
    end
  end

  describe "ElevatorBoardEdge and ElevatorHopEdge dispatch" do
    @tag contract: ["C84", "C140"]
    test "board falls through to a derived generic step while hop stays silent" do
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

      steps = Steps.from_states([s0, s1, s2, s3])

      assert Enum.map(steps, &{&1.relative_direction, &1.street_name}) == [
               {:depart, "ElevatorBoardEdge"},
               {:elevator, "elevator"}
             ]

      assert hd(steps).distance_meters == 0.0
      assert hd(steps).name_derived?
    end
  end

  describe "signposted PathwayEdge dispatch" do
    @tag contract: ["C77", "C140", "C141", "C143"]
    test "produces :follow_signs with sign text" do
      edge = pathway_edge(:a, :b, signposted_as: "Exit A")

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 10_000, weight: 20.0, back_edge: edge, back_state: s0}

      [step] = Steps.from_states([s0, s1])

      assert step.relative_direction == :follow_signs
      assert step.street_name == "Exit A"
      assert step.distance_meters == 5.0
      assert step.name_derived? == false
    end
  end

  describe "unsignposted PathwayEdge dispatch" do
    @tag contract: ["C77", "C142"]
    test "produces pathway step with name_derived? true" do
      edge = pathway_edge(:a, :b, distance: 12.5)

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 10_000, weight: 20.0, back_edge: edge, back_state: s0}

      [step] = Steps.from_states([s0, s1])

      assert step.relative_direction == :depart
      assert step.street_name == "pathway"
      assert step.distance_meters == 12.5
      assert step.name_derived? == true
    end

    @tag contract: ["C142"]
    test "three consecutive unsignposted pathways merge into one step with summed distance (C142)" do
      e1 = pathway_edge(:a, :b, distance: 10.0)
      e2 = pathway_edge(:b, :c, distance: 20.0)
      e3 = pathway_edge(:c, :d, distance: 30.0)

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 10_000, weight: 20.0, back_edge: e1, back_state: s0}
      s2 = %State{vertex: :c, elapsed_ms: 20_000, weight: 40.0, back_edge: e2, back_state: s1}
      s3 = %State{vertex: :d, elapsed_ms: 30_000, weight: 60.0, back_edge: e3, back_state: s2}

      steps = Steps.from_states([s0, s1, s2, s3])

      assert length(steps) == 1
      [step] = steps
      assert step.relative_direction == :depart
      assert step.street_name == "pathway"
      assert step.distance_meters == 60.0
      assert step.name_derived? == true
    end
  end

  describe "signposted elevator yields :elevator not :follow_signs (C146)" do
    @tag contract: ["C140", "C146"]
    test "elevator alight always produces :elevator regardless of order" do
      alight = %ElevatorAlightEdge{from: :e1, to: :platform}
      signposted = pathway_edge(:platform, :exit, signposted_as: "Follow signs")

      s0 = %State{vertex: :e1, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}

      s1 = %State{
        vertex: :platform,
        elapsed_ms: 5000,
        weight: 10.0,
        back_edge: alight,
        back_state: s0
      }

      s2 = %State{
        vertex: :exit,
        elapsed_ms: 15_000,
        weight: 30.0,
        back_edge: signposted,
        back_state: s1
      }

      steps = Steps.from_states([s0, s1, s2])

      assert length(steps) == 2
      assert Enum.at(steps, 0).relative_direction == :elevator
      assert Enum.at(steps, 1).relative_direction == :follow_signs
    end
  end

  describe "stairs pathway produces ordinary pathway step (C144)" do
    @tag contract: ["C144"]
    test "a :stairs pathway produces a pathway step, not a stairs step" do
      edge = pathway_edge(:a, :b, steps: 20, distance: 8.0)

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 10_000, weight: 20.0, back_edge: edge, back_state: s0}

      [step] = Steps.from_states([s0, s1])

      assert step.relative_direction == :depart
      assert step.street_name == "pathway"
      assert step.name_derived? == true
    end
  end

  describe "first step direction rules" do
    test "first signposted step retains :follow_signs" do
      edge = pathway_edge(:a, :b, signposted_as: "North Exit")

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 10_000, weight: 20.0, back_edge: edge, back_state: s0}

      [step] = Steps.from_states([s0, s1])

      assert step.relative_direction == :follow_signs
    end

    test "generic step after signage uses its geometric relative direction" do
      e1 = pathway_edge(:a, :b, distance: 10.0, signposted_as: "Exit", angle: 0.0)
      e2 = pathway_edge(:b, :c, distance: 15.0, angle: 2.5)

      s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}
      s1 = %State{vertex: :b, elapsed_ms: 10_000, weight: 20.0, back_edge: e1, back_state: s0}
      s2 = %State{vertex: :c, elapsed_ms: 20_000, weight: 40.0, back_edge: e2, back_state: s1}

      steps = Steps.from_states([s0, s1, s2])

      assert length(steps) == 2
      assert Enum.at(steps, 0).relative_direction == :follow_signs
      assert Enum.at(steps, 1).relative_direction == :hard_right
    end

    test "uses OTP's complete non-roundabout turn thresholds" do
      cases = [
        {0.0, :continue},
        {0.5, :slightly_right},
        {1.0, :right},
        {2.5, :hard_right},
        {3.5, :hard_left},
        {5.0, :left},
        {5.8, :slightly_left},
        {6.1, :continue}
      ]

      for {angle, expected_direction} <- cases do
        signposted = pathway_edge(:a, :b, signposted_as: "Exit", angle: 0.0)
        generic = pathway_edge(:b, :c, angle: angle)

        s0 = %State{vertex: :a, elapsed_ms: 0, weight: 0.0, back_edge: nil, back_state: nil}

        s1 = %State{
          vertex: :b,
          elapsed_ms: 10_000,
          weight: 20.0,
          back_edge: signposted,
          back_state: s0
        }

        s2 = %State{
          vertex: :c,
          elapsed_ms: 20_000,
          weight: 40.0,
          back_edge: generic,
          back_state: s1
        }

        assert List.last(Steps.from_states([s0, s1, s2])).relative_direction ==
                 expected_direction
      end
    end
  end
end
