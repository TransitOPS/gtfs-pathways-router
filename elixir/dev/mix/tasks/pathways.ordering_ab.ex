defmodule Mix.Tasks.Pathways.OrderingAb do
  @moduledoc false

  use Mix.Task

  alias PathwaysRouter.Dev.Differential.OrderingAB

  @shortdoc "Compares legacy and ordering-v1 route ordering over generated feeds"

  @impl Mix.Task
  def run(args) do
    {opts, remaining, invalid} =
      OptionParser.parse(args, strict: [seed: :integer, feeds: :integer])

    # Falling back to defaults on a typo would silently report a different measurement
    # than the one asked for.
    unless invalid == [] and remaining == [] do
      Mix.raise(
        "unsupported arguments: #{inspect(Enum.map(invalid, &elem(&1, 0)) ++ remaining)}"
      )
    end

    report =
      OrderingAB.run(seed: Keyword.get(opts, :seed, 1), feeds: Keyword.get(opts, :feeds, 100))

    Mix.shell().info(OrderingAB.format_report(report))
    OrderingAB.ensure_classified!(report)
  end
end
