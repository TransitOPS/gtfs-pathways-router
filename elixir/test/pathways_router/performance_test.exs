defmodule PathwaysRouter.PerformanceTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Dev.Differential.Generator
  alias PathwaysRouter.Feed.Loader
  alias PathwaysRouter.Graph.Builder

  @tag :performance
  test "build/1 completes in under 250 ms for a 1000-pathway feed" do
    {stops, pathways, levels} = Generator.random_feed(99, min_elements: 1001, max_elements: 1001)

    assert length(pathways) == 1000

    {feed, _diags} = Loader.load(stops: stops, pathways: pathways, levels: levels)

    {elapsed_us, _result} = :timer.tc(fn -> Builder.build(feed) end)
    elapsed_ms = elapsed_us / 1000

    assert elapsed_ms < 250, "build/1 took #{Float.round(elapsed_ms, 1)} ms (budget: 250 ms)"
  end
end
