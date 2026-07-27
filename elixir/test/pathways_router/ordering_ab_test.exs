defmodule PathwaysRouter.Dev.Differential.OrderingABTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Dev.Differential.OrderingAB
  alias PathwaysRouter.Dev.Differential.Generator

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
             OrderingAB.classify_keys([], [{"elevator_hop:stop:A:x", "elevator_hop:stop:A1:a"}])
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
        Mix.Tasks.Pathways.OrderingAb.run(["--seed", "1", "--feeds", "1"])
      end)

    assert output =~ "Reachable queries:"
    assert output =~ "Unclassified:         0"
  end
end
