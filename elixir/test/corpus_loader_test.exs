defmodule PathwaysRouter.CorpusLoaderTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.{CorpusLoader, Ordering}

  describe "load_otp_pin/1" do
    test "accepts a pin declaring the current ordering version" do
      path = temporary_pin!(%{"ordering_version" => Ordering.version()})

      assert {:ok, %{"ordering_version" => version}} = CorpusLoader.load_otp_pin(path)
      assert version == Ordering.version()
    end

    test "fails closed for pins with missing or unsupported ordering versions" do
      missing = temporary_pin!(%{})
      unsupported = temporary_pin!(%{"ordering_version" => "ordering-v2"})

      assert {:error, missing_reason} = CorpusLoader.load_otp_pin(missing)
      assert missing_reason =~ "ordering_version"

      assert {:error, unsupported_reason} = CorpusLoader.load_otp_pin(unsupported)
      assert unsupported_reason =~ "unsupported ordering version"
    end
  end

  describe "validate_query/1" do
    test "accepts a well-formed version-1 query" do
      query = %{
        "version" => 1,
        "id" => "test-case",
        "execution" => "library",
        "request" => %{"from" => "A", "to" => "B", "wheelchair" => false, "preferences" => %{}},
        "contract_items" => ["C57"],
        "expected" => %{
          "source" => "hand-computed",
          "distance_tolerance_meters" => 0.0,
          "itinerary" => %{
            "duration_seconds" => 60,
            "distance_meters" => 100.0,
            "generalized_cost" => 120,
            "steps" => []
          },
          "error" => nil
        }
      }

      assert {:ok, ^query} = CorpusLoader.validate_query(query)
    end

    test "rejects a query missing contract_items" do
      query = %{
        "version" => 1,
        "id" => "bad-case",
        "execution" => "library",
        "request" => %{"from" => "A", "to" => "B", "wheelchair" => false, "preferences" => %{}},
        "expected" => %{
          "source" => "hand-computed",
          "distance_tolerance_meters" => 0.0,
          "itinerary" => nil,
          "error" => nil
        }
      }

      assert {:error, reason} = CorpusLoader.validate_query(query)
      assert reason =~ "contract_items"
    end

    test "rejects a query missing version" do
      query = %{
        "id" => "bad-case",
        "contract_items" => ["C57"],
        "expected" => %{}
      }

      assert {:error, reason} = CorpusLoader.validate_query(query)
      assert reason =~ "version"
    end

    test "rejects an unsupported query version" do
      query = %{
        "version" => 2,
        "id" => "bad-case",
        "contract_items" => ["C57"],
        "expected" => %{}
      }

      assert {:error, reason} = CorpusLoader.validate_query(query)
      assert reason =~ "expected 1"
    end

    test "rejects a query missing expected" do
      query = %{
        "version" => 1,
        "id" => "bad-case",
        "execution" => "library",
        "request" => %{"from" => "A", "to" => "B", "wheelchair" => false, "preferences" => %{}},
        "contract_items" => ["C57"]
      }

      assert {:error, reason} = CorpusLoader.validate_query(query)
      assert reason =~ "expected"
    end

    test "rejects a query missing id" do
      query = %{
        "version" => 1,
        "execution" => "library",
        "request" => %{"from" => "A", "to" => "B", "wheelchair" => false, "preferences" => %{}},
        "contract_items" => ["C57"],
        "expected" => %{
          "source" => "hand-computed",
          "distance_tolerance_meters" => 0.0,
          "itinerary" => nil,
          "error" => nil
        }
      }

      assert {:error, reason} = CorpusLoader.validate_query(query)
      assert reason =~ "id"
    end

    test "rejects a query with empty contract_items" do
      query = %{
        "version" => 1,
        "id" => "bad-case",
        "execution" => "library",
        "request" => %{"from" => "A", "to" => "B", "wheelchair" => false, "preferences" => %{}},
        "contract_items" => [],
        "expected" => %{
          "source" => "hand-computed",
          "distance_tolerance_meters" => 0.0,
          "itinerary" => nil,
          "error" => nil
        }
      }

      assert {:error, reason} = CorpusLoader.validate_query(query)
      assert reason =~ "contract_items"
    end
  end

  describe "classify_tier/1" do
    test "classifies synthetic paths as :synthetic" do
      assert CorpusLoader.classify_tier("corpus/cases/synthetic/foo/queries/bar.json") ==
               :synthetic
    end

    test "classifies external paths as :external" do
      assert CorpusLoader.classify_tier("corpus/cases/external/foo/queries/bar.json") == :external
    end
  end

  describe "classify_execution/1" do
    test "classifies library execution" do
      assert CorpusLoader.classify_execution(%{"execution" => "library"}) == :library
    end

    test "classifies reference-only execution" do
      assert CorpusLoader.classify_execution(%{"execution" => "reference-only"}) ==
               :reference_only
    end

    test "defaults to library when execution is absent" do
      assert CorpusLoader.classify_execution(%{}) == :library
    end
  end

  describe "build_preferences/1" do
    test "maps the closed corpus preference vocabulary to existing atoms" do
      preferences =
        CorpusLoader.build_preferences(%{
          "wheelchair" => %{
            "max_slope" => 0.08,
            "elevator" => %{"only_consider_accessible?" => true}
          }
        })

      assert preferences.wheelchair.max_slope == 0.08
      assert preferences.wheelchair.elevator.only_consider_accessible?
    end

    test "rejects unknown categories and fields" do
      assert_raise ArgumentError, ~r/unknown corpus preference category/, fn ->
        CorpusLoader.build_preferences(%{"invented" => %{}})
      end

      assert_raise ArgumentError, ~r/unknown corpus preference field/, fn ->
        CorpusLoader.build_preferences(%{"walk" => %{"invented" => 1}})
      end
    end
  end

  defp temporary_pin!(pin) do
    path = Path.join(System.tmp_dir!(), "corpus-pin-#{System.unique_integer([:positive])}.json")
    File.write!(path, Jason.encode!(pin))
    on_exit(fn -> File.rm(path) end)
    path
  end
end
