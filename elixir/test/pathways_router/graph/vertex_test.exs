defmodule PathwaysRouter.Graph.VertexTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Graph.Vertex

  describe "elevator_hop_key/2" do
    @tag contract: ["C40"]
    test "two elevator pathways touching the same element produce distinct hop-vertex keys (C40)" do
      element = Vertex.element_key(:stop, "platform-1")

      hop_a = Vertex.elevator_hop_key(element, "elevator-pathway-A")
      hop_b = Vertex.elevator_hop_key(element, "elevator-pathway-B")

      assert hop_a != hop_b
      assert hop_a == {:elevator_hop, {:stop, "platform-1"}, "elevator-pathway-A"}
      assert hop_b == {:elevator_hop, {:stop, "platform-1"}, "elevator-pathway-B"}
    end

    test "same element and pathway produce the same key" do
      element = Vertex.element_key(:entrance, "ent-1")

      assert Vertex.elevator_hop_key(element, "pw-1") ==
               Vertex.elevator_hop_key(element, "pw-1")
    end
  end

  describe "sort_key/1" do
    test "vertex keys sort deterministically" do
      keys = [
        Vertex.element_key(:stop, "s2"),
        Vertex.element_key(:entrance, "e1"),
        Vertex.element_key(:stop, "s1"),
        Vertex.element_key(:boarding_area, "b1"),
        Vertex.element_key(:pathway_node, "n1")
      ]

      sorted = Enum.sort_by(keys, &Vertex.sort_key/1)

      assert sorted == [
               {:boarding_area, "b1"},
               {:entrance, "e1"},
               {:pathway_node, "n1"},
               {:stop, "s1"},
               {:stop, "s2"}
             ]
    end

    test "elevator hop keys produce a distinct canonical string" do
      element = Vertex.element_key(:stop, "s1")
      hop = Vertex.elevator_hop_key(element, "pw-1")

      assert Vertex.sort_key(hop) == "elevator_hop:stop:s1:pw-1"
      assert Vertex.sort_key(hop) != Vertex.sort_key(element)
    end

    test "sort_key is stable across calls" do
      key = Vertex.element_key(:stop, "s1")
      assert Vertex.sort_key(key) == Vertex.sort_key(key)
    end

    test "elevator hop keys with different pathways sort distinctly" do
      element = Vertex.element_key(:stop, "s1")
      hop_a = Vertex.elevator_hop_key(element, "pw-a")
      hop_b = Vertex.elevator_hop_key(element, "pw-b")

      assert Vertex.sort_key(hop_a) < Vertex.sort_key(hop_b)
    end
  end

  describe "element_key/2" do
    test "builds keys for each element kind" do
      assert Vertex.element_key(:stop, "s1") == {:stop, "s1"}
      assert Vertex.element_key(:entrance, "e1") == {:entrance, "e1"}
      assert Vertex.element_key(:pathway_node, "n1") == {:pathway_node, "n1"}
      assert Vertex.element_key(:boarding_area, "b1") == {:boarding_area, "b1"}
    end
  end
end
