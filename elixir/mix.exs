defmodule PathwaysRouter.MixProject do
  use Mix.Project

  @source_url "https://github.com/transitops/gtfs-pathways-router/tree/main/elixir"

  def project do
    [
      app: :pathways_router,
      version: "0.1.0",
      elixir: "~> 1.19",
      elixirc_paths: elixirc_paths(Mix.env()),
      start_permanent: Mix.env() == :prod,
      deps: deps(),
      aliases: aliases(),
      package: package(),
      docs: docs(),
      dialyzer: [
        plt_local_path: "priv/plts"
      ]
    ]
  end

  def application do
    [
      extra_applications: [:logger]
    ]
  end

  defp aliases do
    [
      check: [
        "compile --warnings-as-errors",
        "format --check-formatted",
        "credo --strict",
        "dialyzer",
        "test"
      ]
    ]
  end

  defp elixirc_paths(:test), do: ["lib", "test/support", "dev"]
  defp elixirc_paths(:dev), do: ["lib", "dev"]
  defp elixirc_paths(_), do: ["lib"]

  defp deps do
    [
      {:decimal, "~> 2.0"},
      {:nimble_csv, "~> 1.2", optional: true},
      {:jason, "~> 1.4", only: [:dev, :test]},
      {:credo, "~> 1.7", only: [:dev, :test]},
      {:ex_doc, "~> 0.38", only: [:dev, :test]},
      {:dialyxir, "~> 1.4", only: [:dev, :test], runtime: false}
    ]
  end

  defp package do
    [
      description:
        "In-station GTFS Pathways trip planner. CONTRACT.md and PORTING.md live one directory up in the repository and are not packaged.",
      files: ["lib", "mix.exs", "README.md", "LICENSE"],
      licenses: ["MIT"],
      links: %{"GitHub" => "https://github.com/transitops/gtfs-pathways-router"}
    ]
  end

  defp docs do
    [
      main: "PathwaysRouter",
      source_url: @source_url,
      groups_for_modules: [
        "Public API": [
          PathwaysRouter,
          PathwaysRouter.Feed,
          PathwaysRouter.Graph,
          PathwaysRouter.Itinerary,
          PathwaysRouter.Diagnostic,
          PathwaysRouter.Preferences
        ]
      ]
    ]
  end
end
