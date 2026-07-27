defmodule PathwaysRouter.CorpusLoaderTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.CorpusLoader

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
end
