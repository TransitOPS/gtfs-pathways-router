defmodule PathwaysRouter.Graph.BuilderTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Feed
  alias PathwaysRouter.Feed.{Level, Pathway, Stop}
  alias PathwaysRouter.Graph.Builder
  alias PathwaysRouter.Graph.Edge

  alias PathwaysRouter.Graph.Edge.{
    ElevatorAlightEdge,
    ElevatorBoardEdge,
    ElevatorHopEdge,
    PathwayEdge
  }

  alias PathwaysRouter.Graph.Vertex

  defp build_feed(opts) do
    %Feed{
      stops: Keyword.get(opts, :stops, %{}),
      pathways: Keyword.get(opts, :pathways, []),
      levels: Keyword.get(opts, :levels, %{})
    }
  end

  defp stop(id, overrides \\ []) do
    defaults = %Stop{
      id: id,
      name: "Stop #{id}",
      code: nil,
      desc: nil,
      lat: 40.0,
      lon: -75.0,
      location_type: 0,
      wheelchair_boarding: :no_information,
      level_id: nil,
      parent_station: nil
    }

    struct(defaults, overrides)
  end

  defp pathway(id, from, to, overrides \\ []) do
    defaults = %Pathway{
      pathway_id: id,
      mode: :walkway,
      from_stop_id: from,
      to_stop_id: to,
      signposted_as: nil,
      reversed_signposted_as: nil,
      bidirectional?: false,
      traversal_time: 30,
      length: 0.0,
      stair_count: 0,
      max_slope: 0.0
    }

    struct(defaults, overrides)
  end

  describe "vertices" do
    @tag contract: ["C21"]
    test "creates one vertex per station element with resolved coordinate" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1"),
            "s2" => stop("s2", lat: 40.1, lon: -75.1)
          }
        )

      {graph, _diags} = Builder.build(feed)

      assert Map.has_key?(graph.vertices, {:stop, "s1"})
      assert Map.has_key?(graph.vertices, {:stop, "s2"})
    end

    test "excludes elements without resolved coordinates" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1"),
            "s2" => stop("s2", lat: nil, lon: nil)
          }
        )

      {graph, _diags} = Builder.build(feed)

      assert Map.has_key?(graph.vertices, {:stop, "s1"})
      refute Map.has_key?(graph.vertices, {:stop, "s2"})
    end

    @tag contract: ["C21", "C22"]
    test "creates vertices for entrances, pathway nodes, and boarding areas" do
      feed =
        build_feed(
          stops: %{
            "e1" => stop("e1", location_type: 2),
            "n1" => stop("n1", location_type: 3),
            "b1" => stop("b1", location_type: 4, parent_station: "s1"),
            "s1" => stop("s1", location_type: 1)
          }
        )

      {graph, _diags} = Builder.build(feed)

      assert Map.has_key?(graph.vertices, {:entrance, "e1"})
      assert Map.has_key?(graph.vertices, {:pathway_node, "n1"})
      assert Map.has_key?(graph.vertices, {:boarding_area, "b1"})
      assert Map.has_key?(graph.vertices, {:stop, "s1"})
    end
  end

  describe "ordinary pathway edges (C29, C33)" do
    @tag contract: ["C29"]
    test "uses length when length > 0" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("pw1", "s1", "s2", length: 25.5)]
        )

      {graph, _diags} = Builder.build(feed)
      [edge] = graph.out_edges[{:stop, "s1"}]

      assert %PathwayEdge{} = edge
      assert edge.distance == 25.5
    end

    @tag contract: ["C29", "C32"]
    test "computes geometry distance when length is zero" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1", lat: 40.0, lon: -75.0),
            "s2" => stop("s2", lat: 40.001, lon: -75.0)
          },
          pathways: [pathway("pw1", "s1", "s2", length: 0.0)]
        )

      {graph, _diags} = Builder.build(feed)
      [edge] = graph.out_edges[{:stop, "s1"}]

      expected = PathwaysRouter.Geometry.distance(40.0, -75.0, 40.001, -75.0)
      assert_in_delta edge.distance, expected, 0.001
      assert edge.distance > 0.0
    end

    @tag contract: ["C33"]
    test "forward and reverse edges share the same distance (C33)" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1", lat: 40.0, lon: -75.0),
            "s2" => stop("s2", lat: 40.001, lon: -75.0)
          },
          pathways: [pathway("pw1", "s1", "s2", bidirectional?: true, length: 0.0)]
        )

      {graph, _diags} = Builder.build(feed)
      [fwd] = graph.out_edges[{:stop, "s1"}]
      [rev] = graph.out_edges[{:stop, "s2"}]

      assert fwd.distance == rev.distance
    end

    @tag contract: ["C34", "C36"]
    test "only elevator mode is decomposed into specialized edges" do
      ordinary_modes = [
        :walkway,
        :stairs,
        :moving_sidewalk,
        :escalator,
        :fare_gate,
        :exit_gate,
        :unknown
      ]

      for mode <- ordinary_modes do
        feed =
          build_feed(
            stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
            pathways: [pathway("pw-#{mode}", "s1", "s2", mode: mode)]
          )

        {graph, _diags} = Builder.build(feed)
        assert [%PathwayEdge{}] = graph.out_edges[{:stop, "s1"}]
      end

      elevator_feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("pw-elevator", "s1", "s2", mode: :elevator)]
        )

      {elevator_graph, _diags} = Builder.build(elevator_feed)
      assert [%ElevatorBoardEdge{}] = elevator_graph.out_edges[{:stop, "s1"}]
    end
  end

  describe "reverse edge four-way diff (C37, C38)" do
    @tag contract: ["C37"]
    test "reverse differs in exactly four fields" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [
            pathway("pw1", "s1", "s2",
              bidirectional?: true,
              signposted_as: "North Exit",
              reversed_signposted_as: "South Exit",
              stair_count: 5,
              max_slope: 0.08,
              traversal_time: 45,
              length: 20.0
            )
          ]
        )

      {graph, _diags} = Builder.build(feed)
      [fwd] = graph.out_edges[{:stop, "s1"}]
      [rev] = graph.out_edges[{:stop, "s2"}]

      assert fwd.from == {:stop, "s1"}
      assert fwd.to == {:stop, "s2"}
      assert rev.from == {:stop, "s2"}
      assert rev.to == {:stop, "s1"}

      assert fwd.signposted_as == "North Exit"
      assert rev.signposted_as == "South Exit"

      assert fwd.steps == 5
      assert rev.steps == -5

      assert fwd.slope == 0.08
      assert rev.slope == -0.08

      assert fwd.traversal_time == rev.traversal_time
      assert fwd.distance == rev.distance
      assert fwd.wheelchair_accessible == rev.wheelchair_accessible
      assert fwd.pathway_id == rev.pathway_id
    end

    @tag contract: ["C38"]
    test "absent signposts stay nil (C38)" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("pw1", "s1", "s2", bidirectional?: true)]
        )

      {graph, _diags} = Builder.build(feed)
      [fwd] = graph.out_edges[{:stop, "s1"}]
      [rev] = graph.out_edges[{:stop, "s2"}]

      assert fwd.signposted_as == nil
      assert rev.signposted_as == nil
    end
  end

  describe "wheelchair accessibility (C18)" do
    @tag contract: ["C18"]
    test "walkway is accessible" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("pw1", "s1", "s2", mode: :walkway)]
        )

      {graph, _diags} = Builder.build(feed)
      [edge] = graph.out_edges[{:stop, "s1"}]
      assert edge.wheelchair_accessible == true
    end

    @tag contract: ["C18"]
    test "stairs are not accessible" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("pw1", "s1", "s2", mode: :stairs)]
        )

      {graph, _diags} = Builder.build(feed)
      [edge] = graph.out_edges[{:stop, "s1"}]
      assert edge.wheelchair_accessible == false
    end

    @tag contract: ["C18"]
    test "escalator is not accessible" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("pw1", "s1", "s2", mode: :escalator)]
        )

      {graph, _diags} = Builder.build(feed)
      [edge] = graph.out_edges[{:stop, "s1"}]
      assert edge.wheelchair_accessible == false
    end

    @tag contract: ["C18"]
    test "unknown mode counts as accessible" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("pw1", "s1", "s2", mode: :unknown)]
        )

      {graph, _diags} = Builder.build(feed)
      [edge] = graph.out_edges[{:stop, "s1"}]
      assert edge.wheelchair_accessible == true
    end
  end

  describe "boarding area edges (C26, C27)" do
    @tag contract: ["C26"]
    test "produces two zero-cost bidirectional edges" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1", location_type: 1),
            "b1" =>
              stop("b1", location_type: 4, parent_station: "s1", wheelchair_boarding: :possible)
          }
        )

      {graph, _diags} = Builder.build(feed)

      out_from_stop = graph.out_edges[{:stop, "s1"}]
      out_from_ba = graph.out_edges[{:boarding_area, "b1"}]

      assert length(out_from_stop) == 1
      assert length(out_from_ba) == 1

      [to_ba] = out_from_stop
      [to_stop] = out_from_ba

      assert to_ba.distance == 0.0
      assert to_stop.distance == 0.0
      assert to_ba.from == {:stop, "s1"}
      assert to_ba.to == {:boarding_area, "b1"}
      assert to_stop.from == {:boarding_area, "b1"}
      assert to_stop.to == {:stop, "s1"}
    end

    @tag contract: ["C27"]
    test "accessible iff wheelchair_boarding is exactly :possible (C27)" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1", location_type: 1),
            "b1" =>
              stop("b1", location_type: 4, parent_station: "s1", wheelchair_boarding: :possible),
            "b2" =>
              stop("b2",
                location_type: 4,
                parent_station: "s1",
                wheelchair_boarding: :no_information
              ),
            "b3" =>
              stop("b3",
                location_type: 4,
                parent_station: "s1",
                wheelchair_boarding: :not_possible
              )
          }
        )

      {graph, _diags} = Builder.build(feed)

      [edge_b1] = graph.out_edges[{:boarding_area, "b1"}]
      [edge_b2] = graph.out_edges[{:boarding_area, "b2"}]
      [edge_b3] = graph.out_edges[{:boarding_area, "b3"}]

      assert edge_b1.wheelchair_accessible == true
      assert edge_b2.wheelchair_accessible == false
      assert edge_b3.wheelchair_accessible == false
    end
  end

  describe "elevator decomposition (C39)" do
    @tag contract: ["C39", "C41", "C43"]
    test "bidirectional elevator yields 2 hop vertices and 6 edges" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("elev1", "s1", "s2", mode: :elevator, bidirectional?: true)]
        )

      {graph, _diags} = Builder.build(feed)

      hop_vertices =
        graph.vertices
        |> Map.keys()
        |> Enum.filter(fn
          {:elevator_hop, _, _} -> true
          _ -> false
        end)

      assert length(hop_vertices) == 2

      hop_a = Vertex.elevator_hop_key({:stop, "s1"}, "elev1")
      hop_b = Vertex.elevator_hop_key({:stop, "s2"}, "elev1")

      assert {:elevator_hop, {:stop, "s1"}, "elev1"} in hop_vertices
      assert {:elevator_hop, {:stop, "s2"}, "elev1"} in hop_vertices

      all_edges =
        graph.out_edges
        |> Map.values()
        |> List.flatten()

      elevator_edges =
        Enum.filter(all_edges, fn
          %ElevatorBoardEdge{} -> true
          %ElevatorHopEdge{} -> true
          %ElevatorAlightEdge{} -> true
          _ -> false
        end)

      assert length(elevator_edges) == 6

      s1_out = graph.out_edges[{:stop, "s1"}]

      assert Enum.any?(s1_out, fn
               %ElevatorBoardEdge{to: ^hop_a} -> true
               _ -> false
             end)

      hop_a_out = graph.out_edges[hop_a]

      assert Enum.any?(hop_a_out, fn
               %ElevatorHopEdge{to: ^hop_b} -> true
               _ -> false
             end)

      hop_b_out = graph.out_edges[hop_b]

      assert Enum.any?(hop_b_out, fn
               %ElevatorAlightEdge{to: {:stop, "s2"}} -> true
               _ -> false
             end)

      s2_out = graph.out_edges[{:stop, "s2"}]

      assert Enum.any?(s2_out, fn
               %ElevatorBoardEdge{to: ^hop_b} -> true
               _ -> false
             end)

      hop_b_out_rev = graph.out_edges[hop_b]

      assert Enum.any?(hop_b_out_rev, fn
               %ElevatorHopEdge{to: ^hop_a} -> true
               _ -> false
             end)

      hop_a_out_rev = graph.out_edges[hop_a]

      assert Enum.any?(hop_a_out_rev, fn
               %ElevatorAlightEdge{to: {:stop, "s1"}} -> true
               _ -> false
             end)
    end

    test "unidirectional elevator yields 2 hop vertices and 3 edges" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("elev1", "s1", "s2", mode: :elevator, bidirectional?: false)]
        )

      {graph, _diags} = Builder.build(feed)

      all_edges =
        graph.out_edges
        |> Map.values()
        |> List.flatten()

      elevator_edges =
        Enum.filter(all_edges, fn
          %ElevatorBoardEdge{} -> true
          %ElevatorHopEdge{} -> true
          %ElevatorAlightEdge{} -> true
          _ -> false
        end)

      assert length(elevator_edges) == 3
    end
  end

  describe "elevator levels (C44, D4)" do
    @tag contract: ["C44", "C46"]
    test "equal level indexes give levels == 1" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1", level_id: "L0"),
            "s2" => stop("s2", level_id: "L0")
          },
          pathways: [pathway("elev1", "s1", "s2", mode: :elevator)],
          levels: %{"L0" => %Level{level_id: "L0", index: 0.0, name: nil}}
        )

      {graph, _diags} = Builder.build(feed)

      hop_edge =
        graph.out_edges
        |> Map.values()
        |> List.flatten()
        |> Enum.find(fn
          %ElevatorHopEdge{} -> true
          _ -> false
        end)

      assert hop_edge.levels == 1
    end

    @tag contract: ["C44", "C47", "C48"]
    test "different level indexes give abs difference" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1", level_id: "L0"),
            "s2" => stop("s2", level_id: "L2")
          },
          pathways: [pathway("elev1", "s1", "s2", mode: :elevator)],
          levels: %{
            "L0" => %Level{level_id: "L0", index: 0.0, name: nil},
            "L2" => %Level{level_id: "L2", index: 2.0, name: nil}
          }
        )

      {graph, _diags} = Builder.build(feed)

      hop_edge =
        graph.out_edges
        |> Map.values()
        |> List.flatten()
        |> Enum.find(fn
          %ElevatorHopEdge{} -> true
          _ -> false
        end)

      assert hop_edge.levels == 2
    end

    test "fractional level differences are carried as the raw index difference" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1", level_id: "L0"),
            "s2" => stop("s2", level_id: "L0.5")
          },
          pathways: [pathway("elev1", "s1", "s2", mode: :elevator)],
          levels: %{
            "L0" => %Level{level_id: "L0", index: 0.0, name: nil},
            "L0.5" => %Level{level_id: "L0.5", index: 0.5, name: nil}
          }
        )

      {graph, []} = Builder.build(feed)

      hop_edge =
        graph.out_edges
        |> Map.values()
        |> List.flatten()
        |> Enum.find(&match?(%ElevatorHopEdge{}, &1))

      # C44 keeps `levels` as the raw difference of two doubles (C17) and C80 puts the
      # truncation on the `hopTime × levels` product. Rounding here would truncate twice.
      # Confirmed against the pinned OTP jar: this feed returns 100 s / 216, i.e.
      # 90 + trunc(20 × 0.5); levels == 1 would have produced 110 s.
      assert hop_edge.levels == 0.5
    end

    test "D4: resolves levels from entrance with level_id" do
      feed =
        build_feed(
          stops: %{
            "e1" => stop("e1", location_type: 2, level_id: "L1"),
            "s2" => stop("s2", level_id: "L3")
          },
          pathways: [pathway("elev1", "e1", "s2", mode: :elevator)],
          levels: %{
            "L1" => %Level{level_id: "L1", index: 1.0, name: nil},
            "L3" => %Level{level_id: "L3", index: 3.0, name: nil}
          }
        )

      {graph, diags} = Builder.build(feed)

      refute Enum.any?(diags, fn d -> d.code == :unresolvable_level end)

      hop_edge =
        graph.out_edges
        |> Map.values()
        |> List.flatten()
        |> Enum.find(fn
          %ElevatorHopEdge{} -> true
          _ -> false
        end)

      assert hop_edge.levels == 2
    end

    test "emits :unresolvable_level when an end has no level_id" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1", level_id: nil),
            "s2" => stop("s2", level_id: "L2")
          },
          pathways: [pathway("elev1", "s1", "s2", mode: :elevator)],
          levels: %{"L2" => %Level{level_id: "L2", index: 2.0, name: nil}}
        )

      {graph, diags} = Builder.build(feed)

      assert Enum.any?(diags, fn d -> d.code == :unresolvable_level end)

      hop_edge =
        graph.out_edges
        |> Map.values()
        |> List.flatten()
        |> Enum.find(fn
          %ElevatorHopEdge{} -> true
          _ -> false
        end)

      assert hop_edge.levels == 1
    end
  end

  describe "diagnostics" do
    test ":missing_endpoint when pathway references a vertex-less stop" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1"),
            "s2" => stop("s2", lat: nil, lon: nil)
          },
          pathways: [pathway("pw1", "s1", "s2")]
        )

      {graph, diags} = Builder.build(feed)

      assert Enum.any?(diags, fn d ->
               d.code == :missing_endpoint and d.entity_id == "pw1"
             end)

      assert graph.out_edges[{:stop, "s1"}] == [] or
               not Map.has_key?(graph.out_edges, {:stop, "s1"})
    end

    test ":missing_endpoint when pathway references a nonexistent stop" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1")},
          pathways: [pathway("pw1", "s1", "ghost")]
        )

      {_graph, diags} = Builder.build(feed)

      assert Enum.any?(diags, fn d ->
               d.code == :missing_endpoint and d.entity_id == "pw1"
             end)
    end

    test ":orphan_boarding_area when boarding area has no resolvable parent" do
      feed =
        build_feed(
          stops: %{
            "b1" => stop("b1", location_type: 4, parent_station: nil)
          }
        )

      {_graph, diags} = Builder.build(feed)

      assert Enum.any?(diags, fn d ->
               d.code == :orphan_boarding_area and d.entity_id == "b1"
             end)
    end

    @tag contract: ["C28"]
    test ":orphan_boarding_area when parent does not exist" do
      feed =
        build_feed(
          stops: %{
            "b1" => stop("b1", location_type: 4, parent_station: "ghost")
          }
        )

      {_graph, diags} = Builder.build(feed)

      assert Enum.any?(diags, fn d ->
               d.code == :orphan_boarding_area and d.entity_id == "b1"
             end)
    end

    test "rest of graph builds despite diagnostics" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1"),
            "s2" => stop("s2"),
            "s3" => stop("s3", lat: nil, lon: nil),
            "b1" => stop("b1", location_type: 4, parent_station: nil)
          },
          pathways: [
            pathway("pw1", "s1", "s2"),
            pathway("pw2", "s1", "s3")
          ]
        )

      {graph, diags} = Builder.build(feed)

      assert Enum.any?(diags, fn d -> d.code == :missing_endpoint end)
      assert Enum.any?(diags, fn d -> d.code == :orphan_boarding_area end)

      [edge] = graph.out_edges[{:stop, "s1"}]
      assert edge.to == {:stop, "s2"}
    end
  end

  describe "adjacency and determinism (INV-004)" do
    test "public build caches every vertex's unique ordering bytes" do
      nul_id = "nul" <> <<0>> <> "id"

      feed =
        build_feed(
          stops: %{
            "A" => stop("A"),
            "A1" => stop("A1"),
            "A:B" => stop("A:B"),
            nul_id => stop(nul_id)
          },
          pathways: [
            pathway("walk:A", "A", "A1"),
            pathway("elevator" <> <<0>> <> "hop", "A:B", nul_id,
              mode: :elevator,
              bidirectional?: true
            )
          ]
        )

      assert {:ok, graph, _diags} = PathwaysRouter.build(feed)

      assert Map.keys(graph.sort_bytes) |> MapSet.new() ==
               Map.keys(graph.vertices) |> MapSet.new()

      assert Enum.all?(graph.sort_bytes, fn {vertex, bytes} ->
               bytes == Vertex.sort_bytes(vertex)
             end)

      assert graph.sort_bytes |> Map.values() |> MapSet.new() |> MapSet.size() ==
               map_size(graph.vertices)
    end

    test "out_edges are sorted by Edge.sort_bytes" do
      feed =
        build_feed(
          stops: %{
            "s1" => stop("s1"),
            "s2" => stop("s2"),
            "s3" => stop("s3")
          },
          pathways: [
            pathway("pw-b", "s1", "s3"),
            pathway("pw-a", "s1", "s2")
          ]
        )

      {graph, _diags} = Builder.build(feed)

      edges = graph.out_edges[{:stop, "s1"}]
      keys = Enum.map(edges, &Edge.sort_bytes/1)
      assert keys == Enum.sort(keys)
    end

    test "outgoing and incoming adjacency order ignores pathway row insertion order" do
      stops = %{
        "source" => stop("source"),
        "left" => stop("left"),
        "right" => stop("right"),
        "sink" => stop("sink")
      }

      pathways = [
        pathway("z-path", "source", "right"),
        pathway("a-path", "source", "left"),
        pathway("z-in", "right", "sink"),
        pathway("a-in", "left", "sink")
      ]

      {forward, _diags} = Builder.build(build_feed(stops: stops, pathways: pathways))

      {reverse, _diags} =
        Builder.build(build_feed(stops: stops, pathways: Enum.reverse(pathways)))

      for graph <- [forward, reverse], {vertex, edges} <- graph.out_edges do
        assert Enum.map(edges, &Edge.sort_bytes/1) ==
                 Enum.sort(Enum.map(edges, &Edge.sort_bytes/1)),
               "outgoing adjacency for #{inspect(vertex)} is not byte ordered"
      end

      for graph <- [forward, reverse], {vertex, edges} <- graph.in_edges do
        assert Enum.map(edges, &Edge.sort_bytes/1) ==
                 Enum.sort(Enum.map(edges, &Edge.sort_bytes/1)),
               "incoming adjacency for #{inspect(vertex)} is not byte ordered"
      end

      assert edge_bytes(forward.out_edges[{:stop, "source"}]) ==
               edge_bytes(reverse.out_edges[{:stop, "source"}])

      assert edge_bytes(forward.in_edges[{:stop, "sink"}]) ==
               edge_bytes(reverse.in_edges[{:stop, "sink"}])
    end

    test "in_edges are populated" do
      feed =
        build_feed(
          stops: %{"s1" => stop("s1"), "s2" => stop("s2")},
          pathways: [pathway("pw1", "s1", "s2")]
        )

      {graph, _diags} = Builder.build(feed)

      [in_edge] = graph.in_edges[{:stop, "s2"}]
      assert in_edge.from == {:stop, "s1"}
    end
  end

  defp edge_bytes(edges), do: Enum.map(edges, &Edge.sort_bytes/1)
end
