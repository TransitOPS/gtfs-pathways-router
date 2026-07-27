defmodule PathwaysRouter.SearchTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Graph
  alias PathwaysRouter.Graph.Edge
  alias PathwaysRouter.Graph.Edge.PathwayEdge
  alias PathwaysRouter.Graph.Vertex
  alias PathwaysRouter.Preferences
  alias PathwaysRouter.Search

  defp prefs, do: Preferences.default()

  defp edge(from, to, opts) do
    defaults = [
      from: from,
      to: to,
      traversal_time: Keyword.get(opts, :traversal_time, 0),
      distance: Keyword.get(opts, :distance, 0.0),
      steps: Keyword.get(opts, :steps, 0),
      slope: 0.0,
      wheelchair_accessible: true,
      signposted_as: nil,
      pathway_id: Keyword.get(opts, :pathway_id, "pw-#{inspect(from)}-#{inspect(to)}")
    ]

    struct(PathwayEdge, defaults)
  end

  defp build_graph(edges) do
    vertices =
      edges
      |> Enum.flat_map(fn e -> [e.from, e.to] end)
      |> Enum.uniq()
      |> Map.new(fn v -> {v, v} end)

    out_edges =
      edges
      |> Enum.group_by(& &1.from)
      |> Map.new(fn {k, es} -> {k, Enum.sort_by(es, &Edge.sort_bytes/1)} end)

    in_edges =
      edges
      |> Enum.group_by(& &1.to)
      |> Map.new(fn {k, es} -> {k, Enum.sort_by(es, &Edge.sort_bytes/1)} end)

    sort_bytes = Map.new(vertices, fn {vertex, _} -> {vertex, Vertex.sort_bytes(vertex)} end)

    %Graph{vertices: vertices, sort_bytes: sort_bytes, out_edges: out_edges, in_edges: in_edges}
  end

  describe "minimum-weight dominance" do
    @tag contract: ["C132", "C134"]
    test "chooses lower-weight path over fewer hops" do
      a = Vertex.element_key(:stop, "a")
      b = Vertex.element_key(:stop, "b")
      c = Vertex.element_key(:stop, "c")
      d = Vertex.element_key(:stop, "d")

      direct = edge(a, d, traversal_time: 100, pathway_id: "pw-direct")
      via_b = edge(a, b, traversal_time: 10, pathway_id: "pw-ab")
      via_c = edge(b, c, traversal_time: 10, pathway_id: "pw-bc")
      via_d = edge(c, d, traversal_time: 10, pathway_id: "pw-cd")

      graph = build_graph([direct, via_b, via_c, via_d])

      {:ok, states} = Search.shortest_path(graph, a, d, prefs(), false)

      assert length(states) == 4
      assert List.first(states).vertex == a
      assert List.last(states).vertex == d

      final = List.last(states)
      assert final.weight == 30.0 * 2.0
    end
  end

  describe "disconnected graph" do
    test "returns {:error, :no_path} when target is unreachable" do
      a = Vertex.element_key(:stop, "a")
      b = Vertex.element_key(:stop, "b")
      x = Vertex.element_key(:stop, "x")
      y = Vertex.element_key(:stop, "y")

      graph = build_graph([edge(a, b, traversal_time: 10), edge(x, y, traversal_time: 10)])

      assert {:error, :no_path} = Search.shortest_path(graph, a, y, prefs(), false)
    end

    test "returns {:error, :no_path} when from_key has no outgoing edges" do
      a = Vertex.element_key(:stop, "a")
      b = Vertex.element_key(:stop, "b")

      graph = build_graph([edge(a, b, traversal_time: 10)])

      assert {:error, :no_path} = Search.shortest_path(graph, b, a, prefs(), false)
    end
  end

  describe "deterministic tie-breaking" do
    test "two equal-cost paths return the same path across 100 runs with tie_count > 0" do
      a = Vertex.element_key(:stop, "a")
      m1 = Vertex.element_key(:stop, "m1")
      m2 = Vertex.element_key(:stop, "m2")
      z = Vertex.element_key(:stop, "z")

      e1 = edge(a, m1, traversal_time: 30, pathway_id: "pw-am1")
      e2 = edge(a, m2, traversal_time: 30, pathway_id: "pw-am2")
      e3 = edge(m1, z, traversal_time: 30, pathway_id: "pw-m1z")
      e4 = edge(m2, z, traversal_time: 30, pathway_id: "pw-m2z")

      graph = build_graph([e1, e2, e3, e4])

      results =
        for _ <- 1..100 do
          {:ok, states, tie_count} =
            Search.shortest_path_with_ties(graph, a, z, prefs(), false)

          {Enum.map(states, & &1.vertex), tie_count}
        end

      {first_path, first_ties} = hd(results)
      assert first_ties > 0

      for {path, ties} <- results do
        assert path == first_path
        assert ties == first_ties
      end
    end
  end

  describe "unidirectional pathway" do
    test "is not traversable in reverse" do
      a = Vertex.element_key(:stop, "a")
      b = Vertex.element_key(:stop, "b")

      fwd = edge(a, b, traversal_time: 10, pathway_id: "pw-oneway")
      graph = build_graph([fwd])

      assert {:ok, states} = Search.shortest_path(graph, a, b, prefs(), false)
      assert List.last(states).vertex == b

      assert {:error, :no_path} = Search.shortest_path(graph, b, a, prefs(), false)
    end
  end

  describe "shortest_path_with_ties" do
    test "requires the Builder-provided cached bytes for every queued vertex" do
      a = Vertex.element_key(:stop, "a")
      b = Vertex.element_key(:stop, "b")
      graph = build_graph([edge(a, b, traversal_time: 10)])
      graph = %{graph | sort_bytes: Map.delete(graph.sort_bytes, a)}

      assert_raise KeyError, fn ->
        Search.shortest_path(graph, a, b, prefs(), false)
      end
    end

    test "reports zero ties when there is a unique shortest path" do
      a = Vertex.element_key(:stop, "a")
      b = Vertex.element_key(:stop, "b")

      graph = build_graph([edge(a, b, traversal_time: 10)])

      {:ok, states, tie_count} = Search.shortest_path_with_ties(graph, a, b, prefs(), false)

      assert length(states) == 2
      assert tie_count == 0
    end

    test "discards ties recorded against a superseded heavier state" do
      a = Vertex.element_key(:stop, "a")
      b = Vertex.element_key(:stop, "b")
      z = Vertex.element_key(:stop, "z")

      graph =
        build_graph([
          edge(a, z, traversal_time: 10, pathway_id: "pw-az-1"),
          edge(a, z, traversal_time: 10, pathway_id: "pw-az-2"),
          edge(a, b, traversal_time: 1, pathway_id: "pw-ab"),
          edge(b, z, traversal_time: 1, pathway_id: "pw-bz")
        ])

      {:ok, states, tie_count} = Search.shortest_path_with_ties(graph, a, z, prefs(), false)

      assert Enum.map(states, & &1.vertex) == [a, b, z]
      assert tie_count == 0
    end

    test "replaces a stale packed queue entry without using the vertex payload as a tiebreaker" do
      a = Vertex.element_key(:stop, "a")
      b = Vertex.element_key(:stop, "b")
      z = Vertex.element_key(:stop, "z")

      graph =
        build_graph([
          edge(a, z, traversal_time: 10, pathway_id: "pw-az-heavy"),
          edge(a, b, traversal_time: 1, pathway_id: "pw-ab"),
          edge(b, z, traversal_time: 1, pathway_id: "pw-bz-light")
        ])

      {:ok, states} = Search.shortest_path(graph, a, z, prefs(), false)

      assert Enum.map(states, & &1.vertex) == [a, b, z]
    end
  end

  describe "path reconstruction" do
    test "returns states in order from source to target with back-references" do
      a = Vertex.element_key(:stop, "a")
      b = Vertex.element_key(:stop, "b")
      c = Vertex.element_key(:stop, "c")

      graph =
        build_graph([
          edge(a, b, traversal_time: 10, pathway_id: "pw-ab"),
          edge(b, c, traversal_time: 10, pathway_id: "pw-bc")
        ])

      {:ok, states} = Search.shortest_path(graph, a, c, prefs(), false)

      assert length(states) == 3
      assert Enum.map(states, & &1.vertex) == [a, b, c]

      [s0, s1, s2] = states
      assert s0.back_edge == nil
      assert s0.back_state == nil
      assert s1.back_state == s0
      assert s2.back_state == s1
    end
  end
end
