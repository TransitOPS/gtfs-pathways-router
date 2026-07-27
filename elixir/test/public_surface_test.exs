defmodule PathwaysRouter.PublicSurfaceTest do
  use ExUnit.Case, async: true

  @public_modules [
    PathwaysRouter,
    PathwaysRouter.Feed,
    PathwaysRouter.Graph,
    PathwaysRouter.Itinerary,
    PathwaysRouter.Diagnostic,
    PathwaysRouter.Preferences
  ]

  test "exactly the six public modules have documentation" do
    {:ok, modules} = :application.get_key(:pathways_router, :modules)

    documented =
      modules
      |> Enum.filter(fn mod -> pathways_module?(mod) and has_moduledoc?(mod) end)
      |> Enum.sort()

    assert documented == Enum.sort(@public_modules)
  end

  test "each public module has a non-empty moduledoc" do
    for mod <- @public_modules do
      {:docs_v1, _, _, _, %{"en" => doc}, _, _} = Code.fetch_docs(mod)
      assert String.trim(doc) != "", "#{inspect(mod)} has an empty @moduledoc"
    end
  end

  defp pathways_module?(mod) do
    name = Atom.to_string(mod)
    String.starts_with?(name, "Elixir.PathwaysRouter")
  end

  defp has_moduledoc?(mod) do
    case Code.fetch_docs(mod) do
      {:docs_v1, _, _, _, %{"en" => doc}, _, _} -> String.trim(doc) != ""
      _ -> false
    end
  end
end
