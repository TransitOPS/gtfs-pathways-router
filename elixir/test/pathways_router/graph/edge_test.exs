defmodule PathwaysRouter.Graph.EdgeTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Graph.Edge

  alias PathwaysRouter.Graph.Edge.{
    ElevatorAlightEdge,
    ElevatorBoardEdge,
    ElevatorHopEdge,
    PathwayEdge
  }

  alias PathwaysRouter.Graph.Vertex

  @from Vertex.element_key(:stop, "s1")
  @to Vertex.element_key(:stop, "s2")

  describe "sort_bytes/1" do
    test "edge sort bytes are stable and comparable" do
      edge = %PathwayEdge{
        from: @from,
        to: @to,
        traversal_time: 30,
        distance: 10.0,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-1"
      }

      key = Edge.sort_bytes(edge)
      assert is_binary(key)
      assert key == Edge.sort_bytes(edge)
      assert key == <<"e", 0, "pathway", 0, "stop", 0, "s1", 0, "stop", 0, "s2", 0, "pw-1", 0>>
    end

    test "different edge types produce distinct sort keys" do
      pathway = %PathwayEdge{
        from: @from,
        to: @to,
        traversal_time: 30,
        distance: 10.0,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-1"
      }

      board = %ElevatorBoardEdge{from: @from, to: @to}
      hop = %ElevatorHopEdge{from: @from, to: @to, travel_time: 5, levels: 1}
      alight = %ElevatorAlightEdge{from: @from, to: @to}

      keys = [
        Edge.sort_bytes(pathway),
        Edge.sort_bytes(board),
        Edge.sort_bytes(hop),
        Edge.sort_bytes(alight)
      ]

      assert Enum.uniq(keys) |> length() == 4
    end

    test "edges sort deterministically by target vertex" do
      to_a = Vertex.element_key(:stop, "a")
      to_b = Vertex.element_key(:stop, "b")

      edge_a = %PathwayEdge{
        from: @from,
        to: to_a,
        traversal_time: 10,
        distance: 5.0,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-1"
      }

      edge_b = %PathwayEdge{
        from: @from,
        to: to_b,
        traversal_time: 10,
        distance: 5.0,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-2"
      }

      assert Edge.sort_bytes(edge_a) < Edge.sort_bytes(edge_b)
    end

    test "alight edge bytes include their origin discriminator" do
      first = %ElevatorAlightEdge{from: Vertex.element_key(:stop, "from-a"), to: @to}
      second = %ElevatorAlightEdge{from: Vertex.element_key(:stop, "from-b"), to: @to}

      assert Edge.sort_bytes(first) != Edge.sort_bytes(second)
    end
  end

  describe "PathwayEdge struct" do
    @tag contract: ["C35"]
    test "does not have a pathway_mode field (C35)" do
      edge = %PathwayEdge{
        from: @from,
        to: @to,
        traversal_time: 30,
        distance: 10.0,
        steps: 0,
        slope: 0.0,
        wheelchair_accessible: true,
        signposted_as: nil,
        pathway_id: "pw-1"
      }

      refute Map.has_key?(edge, :pathway_mode)
    end

    @tag contract: ["C73", "C74"]
    test "carries all required fields" do
      edge = %PathwayEdge{
        from: @from,
        to: @to,
        traversal_time: 45,
        distance: 12.5,
        steps: 3,
        slope: 0.05,
        wheelchair_accessible: false,
        signposted_as: "North Exit",
        pathway_id: "pw-99"
      }

      assert edge.from == @from
      assert edge.to == @to
      assert edge.traversal_time == 45
      assert edge.distance == 12.5
      assert edge.steps == 3
      assert edge.slope == 0.05
      assert edge.wheelchair_accessible == false
      assert edge.signposted_as == "North Exit"
      assert edge.pathway_id == "pw-99"
    end
  end

  describe "ElevatorHopEdge struct" do
    test "carries travel_time and levels" do
      hop_vertex = Vertex.elevator_hop_key(@from, "pw-1")

      edge = %ElevatorHopEdge{
        from: @from,
        to: hop_vertex,
        travel_time: 5,
        levels: 2
      }

      assert edge.travel_time == 5
      assert edge.levels == 2
    end
  end

  describe "ElevatorBoardEdge and ElevatorAlightEdge" do
    test "board carries its coincident-geometry angle and alight carries endpoints" do
      board = %ElevatorBoardEdge{from: @from, to: @to}
      alight = %ElevatorAlightEdge{from: @from, to: @to}

      assert Map.keys(board) |> Enum.sort() == [:__struct__, :angle, :from, :to]
      assert board.angle == :math.pi()
      assert Map.keys(alight) |> Enum.sort() == [:__struct__, :from, :to]
    end
  end
end
