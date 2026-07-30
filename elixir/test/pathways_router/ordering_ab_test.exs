defmodule PathwaysRouter.Dev.Differential.OrderingABTest do
  use ExUnit.Case, async: true

  alias Mix.Tasks.Pathways.OrderingAb
  alias PathwaysRouter.Dev.Differential.Generator
  alias PathwaysRouter.Dev.Differential.OrderingAB
  alias PathwaysRouter.Ordering

  test "new strategy matches the public planner for every sampled query" do
    {stops, pathways, levels} = Generator.random_feed(17)

    assert %{unclassified: 0, total: total, identical: identical} =
             OrderingAB.run(seed: 17, feeds: 1)

    assert total > 0
    assert identical >= 0

    assert Enum.all?(
             OrderingAB.public_parity(stops: stops, pathways: pathways, levels: levels),
             & &1
           )
  end

  test "a seeded run accounts deterministically for every reachable query" do
    first = OrderingAB.run(seed: 1, feeds: 10)
    second = OrderingAB.run(seed: 1, feeds: 10)

    assert first == second

    assert first.total ==
             first.identical + first.collision + first.divergence + first.unclassified

    assert first.unclassified == 0
  end

  test "classifies legacy collisions and non-final prefix divergences" do
    assert :collision == OrderingAB.classify_keys(["same", "same"], [])

    assert :divergence ==
             OrderingAB.classify_keys([], [
               {{:elevator_hop, {:stop, "A"}, "x"}, {:elevator_hop, {:stop, "A1"}, "a"}}
             ])
  end

  test "classifies divergence at the 0x3A boundary and preserves non-diverging pairs" do
    # The longer element id continues with ":" (0x3A) itself. The legacy comparison is
    # unresolved at that boundary and reads on into the next field, so it can still
    # disagree -- the case a strict "below 0x3A" test misses.
    assert :divergence ==
             OrderingAB.classify_keys([], [
               {{:elevator_hop, {:stop, "A"}, "x"}, {:elevator_hop, {:stop, "A:B"}, "a"}}
             ])

    # A non-colon byte below 0x3A.
    assert :divergence ==
             OrderingAB.classify_keys([], [
               {{:elevator_hop, {:stop, "A"}, "x"}, {:elevator_hop, {:stop, "A-B"}, "a"}}
             ])

    # Same first differing legacy bytes as the first case ("x" vs "B"), but the schemes
    # agree here. No function of the legacy strings alone can separate the two, which is
    # why the classifier compares structured identities under both encodings.
    assert :unclassified ==
             OrderingAB.classify_keys([], [
               {{:elevator_hop, {:stop, "A"}, "x"}, {:elevator_hop, {:stop, "A"}, "B"}}
             ])

    # A final-field proper prefix is order-preserving and must not be reported.
    assert :unclassified ==
             OrderingAB.classify_keys([], [{{:stop, "A"}, {:stop, "A:B"}}])
  end

  test "a proper-prefix elevator pair reorders hop vertices without changing any route" do
    left = {:elevator_hop, {:stop, "P1"}, "EA"}
    right = {:elevator_hop, {:stop, "P1-2"}, "EB"}

    # The pair is a genuine key-level divergence: the element id is non-final here, so the
    # legacy colon terminator and the ordering-v1 NUL terminator rank the two hops oppositely.
    assert :divergence == OrderingAB.classify_keys([], [{left, right}])

    legacy_first = OrderingAB.legacy_vertex_key(left) <= OrderingAB.legacy_vertex_key(right)
    bytes_first = Ordering.encode_vertex(left) <= Ordering.encode_vertex(right)
    refute legacy_first == bytes_first

    # Yet no reachable query changes itinerary. A hop's only successors belong to its own
    # elevator pathway, so two hops at different elements never contend for one successor;
    # the routes reconverge at {:stop, id}, where the id is the final field and both schemes
    # agree. That is why the seeded corpus reports zero, and it is the expected result.
    report = OrderingAB.measure_feed(prefix_divergence_feed())

    assert report.total > 0
    assert report.divergence == 0
    assert report.unclassified == 0
  end

  # Two equal-cost elevator routes whose hop vertices sit at "P1" and "P1-2". The element
  # id is a non-final field there, so the two schemes rank those hop vertices oppositely.
  # The routes then reconverge at {:stop, id}, where the id is the final field and both
  # schemes agree, so the chosen itinerary is unchanged. This feed therefore verifies the
  # *absence* of route-level divergence, not its presence.
  defp prefix_divergence_feed do
    stops =
      Enum.map([{"O", 40.0}, {"P1", 40.0001}, {"P1-2", 40.0001}, {"D", 40.0002}], fn {id, lat} ->
        %{
          id: id,
          name: "Stop #{id}",
          code: nil,
          lat: lat,
          lon: -75.0,
          location_type: 0,
          wheelchair_boarding: 0,
          level_id: nil,
          parent_station: nil
        }
      end)

    pathways = [
      pathway("EA", 5, "O", "P1"),
      pathway("EB", 5, "O", "P1-2"),
      pathway("WA", 1, "P1", "D"),
      pathway("WB", 1, "P1-2", "D")
    ]

    [stops: stops, pathways: pathways, levels: []]
  end

  # Signage differs per branch so the two equal-cost routes yield distinguishable
  # itineraries; it carries no cost, so the branches stay tied on weight.
  defp pathway(id, mode, from, to) do
    %{
      pathway_id: id,
      pathway_mode: mode,
      from_stop_id: from,
      to_stop_id: to,
      is_bidirectional: 0,
      traversal_time: 60,
      length: 10.0,
      stair_count: 0,
      max_slope: 0.0,
      signposted_as: "Via #{to}",
      reversed_signposted_as: nil
    }
  end

  test "mix task formats all counts and rejects unclassified results" do
    report = OrderingAB.run(seed: 1, feeds: 1)
    output = OrderingAB.format_report(report)

    assert output =~ "Identical:"
    assert output =~ "Legacy collisions:"
    assert output =~ "Prefix divergences:"
    assert output =~ "Unclassified:"

    assert :ok = OrderingAB.ensure_classified!(report)

    assert_raise Mix.Error, ~r/unclassified/, fn ->
      OrderingAB.ensure_classified!(%{report | unclassified: 1})
    end

    assert is_map(OrderingAB.measure(seed: 1, feeds: 1))
    assert function_exported?(OrderingAB, :run, 1)

    output =
      ExUnit.CaptureIO.capture_io(fn ->
        OrderingAb.run(["--seed", "1", "--feeds", "1"])
      end)

    assert output =~ "Reachable queries:"
    assert output =~ "Unclassified:         0"
  end
end
