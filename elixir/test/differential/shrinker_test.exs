defmodule PathwaysRouter.Dev.Differential.ShrinkerTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Dev.Differential.Runner
  alias PathwaysRouter.Dev.Differential.Shrinker

  setup do
    tmp = Path.join(System.tmp_dir!(), "shrinker_test_#{System.unique_integer([:positive])}")
    File.mkdir_p!(tmp)
    on_exit(fn -> File.rm_rf!(tmp) end)
    {:ok, tmp: tmp}
  end

  describe "shrinking to minimal mismatch" do
    test "reduces to a feed containing the sole mismatch-causing pathway" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "C", name: "C", lat: 40.0, lon: -75.0001, location_type: 0, wheelchair_boarding: 1}
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        },
        %{
          pathway_id: "PW2",
          pathway_mode: 1,
          from_stop_id: "B",
          to_stop_id: "C",
          is_bidirectional: 1,
          traversal_time: 30,
          length: 40.0
        },
        %{
          pathway_id: "PW3",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "C",
          is_bidirectional: 1,
          traversal_time: 120,
          length: 160.0
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      stub_oracle = fn _feed, _from, _to ->
        {:ok, %{duration_seconds: 999, distance_meters: 999.0, generalized_cost: 999, steps: []}}
      end

      query = %{from: "A", to: "C"}

      result = Shrinker.shrink(feed, query, stub_oracle)

      assert result.mismatch?
      assert length(result.feed.pathways) < length(pathways)

      pathway_ids = Enum.map(result.feed.pathways, & &1.pathway_id)
      assert "PW3" in pathway_ids
    end

    test "terminates on a feed where every reduction removes the mismatch" do
      stops = [
        %{id: "X", name: "X", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "Y", name: "Y", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1}
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "X",
          to_stop_id: "Y",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      stub_oracle = fn _feed, _from, _to ->
        {:ok, %{duration_seconds: 999, distance_meters: 999.0, generalized_cost: 999, steps: []}}
      end

      query = %{from: "X", to: "Y"}

      result = Shrinker.shrink(feed, query, stub_oracle)

      assert result.mismatch?
      assert length(result.feed.pathways) == 1
      assert length(result.feed.stops) == 2
    end
  end

  describe "corpus case emission" do
    test "emitted corpus case is loadable by the corpus runner", %{tmp: tmp} do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1}
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      stub_oracle = fn _feed, _from, _to ->
        {:ok, %{duration_seconds: 999, distance_meters: 999.0, generalized_cost: 999, steps: []}}
      end

      query = %{
        from: "A",
        to: "B",
        wheelchair: true,
        preferences: PathwaysRouter.Preferences.new(wheelchair: %{max_slope: 0.08})
      }

      result = Shrinker.shrink(feed, query, stub_oracle)
      assert result.mismatch?

      case_dir = Shrinker.write_corpus_case(result, tmp, seed: 42, divergence: :duration)

      assert File.dir?(case_dir)
      assert File.exists?(Path.join(case_dir, "meta.json"))
      assert File.dir?(Path.join(case_dir, "feed"))
      assert File.dir?(Path.join(case_dir, "queries"))

      meta = Jason.decode!(File.read!(Path.join(case_dir, "meta.json")))
      assert meta["provenance"]["source"] == "generated"
      assert meta["provenance"]["seed"] == 42
      assert meta["divergence"] == "duration"

      feed_dir = Path.join(case_dir, "feed")
      assert File.exists?(Path.join(feed_dir, "stops.txt"))
      assert File.exists?(Path.join(feed_dir, "pathways.txt"))

      {:ok, loaded_feed, _diags} = PathwaysRouter.load_files(feed_dir)
      {:ok, graph, _diags} = PathwaysRouter.build(loaded_feed)
      assert {:ok, _itin} = PathwaysRouter.plan(graph, from: "A", to: "B")

      query_files = Path.wildcard(Path.join(case_dir, "queries/*.json"))
      assert length(query_files) == 1

      {:ok, corpus_query} =
        PathwaysRouter.CorpusLoader.load_query_file(hd(query_files))

      assert corpus_query["id"] != nil
      assert corpus_query["contract_items"] != nil
      assert corpus_query["expected"] != nil
      assert corpus_query["request"]["wheelchair"]

      assert corpus_query["request"]["preferences"]["wheelchair"]["max_slope"] == 0.08

      assert Path.wildcard(Path.join([tmp, "cases", "synthetic", ".tmp-*"])) == []
    end

    test "removes the staging directory when corpus serialization fails", %{tmp: tmp} do
      result = %Shrinker{
        mismatch?: true,
        query: %{from: "A", to: "B"},
        feed: %{
          stops: [
            %{
              id: "A",
              name: "A",
              lat: %{},
              lon: -75.0,
              location_type: 0,
              wheelchair_boarding: 1
            },
            %{
              id: "B",
              name: "B",
              lat: 40.0,
              lon: -75.0,
              location_type: 0,
              wheelchair_boarding: 1
            }
          ],
          pathways: [],
          levels: []
        }
      }

      assert_raise Protocol.UndefinedError, fn ->
        Shrinker.write_corpus_case(result, tmp, seed: 99, divergence: :duration)
      end

      assert Path.wildcard(Path.join([tmp, "cases", "synthetic", ".tmp-*"])) == []
      assert Path.wildcard(Path.join([tmp, "cases", "synthetic", "gen-99-*"])) == []
    end
  end

  describe "runner comparison" do
    test "detects duration mismatch" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1}
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      oracle_result = %{
        duration_seconds: 999,
        distance_meters: 999.0,
        generalized_cost: 999,
        steps: []
      }

      comparison =
        Runner.compare(feed, %{from: "A", to: "B"}, fn _, _, _ -> {:ok, oracle_result} end)

      assert comparison.mismatch?
      assert :duration in comparison.categories
    end

    test "detects cost mismatch" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1}
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      {:ok, feed_struct, _diags} =
        PathwaysRouter.load(stops: stops, pathways: pathways, levels: [])

      {:ok, graph, _diags} = PathwaysRouter.build(feed_struct)
      {:ok, itin} = PathwaysRouter.plan(graph, from: "A", to: "B")

      oracle_result = %{
        duration_seconds: itin.duration_seconds,
        distance_meters: itin.distance_meters,
        generalized_cost: itin.generalized_cost + 100,
        steps: []
      }

      comparison =
        Runner.compare(feed, %{from: "A", to: "B"}, fn _, _, _ -> {:ok, oracle_result} end)

      assert comparison.mismatch?
      assert :generalized_cost in comparison.categories
    end

    test "detects step count mismatch (OTP fewer steps)" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "C", name: "C", lat: 40.0002, lon: -75.0, location_type: 0, wheelchair_boarding: 1}
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0,
          signposted_as: "To B"
        },
        %{
          pathway_id: "PW2",
          pathway_mode: 1,
          from_stop_id: "B",
          to_stop_id: "C",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0,
          signposted_as: "To C"
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      oracle_result = %{
        duration_seconds: 120,
        distance_meters: 160.0,
        generalized_cost: 200,
        steps: []
      }

      comparison =
        Runner.compare(feed, %{from: "A", to: "C"}, fn _, _, _ -> {:ok, oracle_result} end)

      assert comparison.mismatch?
      assert :steps in comparison.categories
      assert comparison.otp_fewer_steps?
    end

    test "reports match when oracle agrees" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1}
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      {:ok, feed_struct, _diags} =
        PathwaysRouter.load(stops: stops, pathways: pathways, levels: [])

      {:ok, graph, _diags} = PathwaysRouter.build(feed_struct)
      {:ok, itin} = PathwaysRouter.plan(graph, from: "A", to: "B")

      oracle_result = %{
        duration_seconds: itin.duration_seconds,
        distance_meters: itin.distance_meters,
        generalized_cost: itin.generalized_cost,
        steps:
          Enum.map(itin.steps, fn s ->
            %{
              relative_direction: Atom.to_string(s.relative_direction),
              street_name: s.street_name,
              distance_meters: s.distance_meters
            }
          end)
      }

      comparison =
        Runner.compare(feed, %{from: "A", to: "B"}, fn _, _, _ -> {:ok, oracle_result} end)

      refute comparison.mismatch?
    end

    test "detects a step-distance mismatch" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{
          id: "B",
          name: "B",
          lat: 40.0001,
          lon: -75.0,
          location_type: 0,
          wheelchair_boarding: 1
        }
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      {:ok, feed_struct, _diags} =
        PathwaysRouter.load(stops: stops, pathways: pathways, levels: [])

      {:ok, graph, _diags} = PathwaysRouter.build(feed_struct)
      {:ok, itinerary} = PathwaysRouter.plan(graph, from: "A", to: "B")

      oracle_result = %{
        duration_seconds: itinerary.duration_seconds,
        distance_meters: itinerary.distance_meters,
        generalized_cost: itinerary.generalized_cost,
        steps: [
          %{
            relative_direction: "depart",
            street_name: "pathway",
            distance_meters: 81.0
          }
        ]
      }

      comparison =
        Runner.compare(feed, %{from: "A", to: "B"}, fn _, _, _ -> {:ok, oracle_result} end)

      assert comparison.mismatch?
      assert :steps in comparison.categories
    end

    test "treats library no_path as a mismatch when the oracle found a route" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1}
      ]

      feed = %{stops: stops, pathways: [], levels: []}

      parent = self()

      stub_oracle = fn _, _, _ ->
        send(parent, :oracle_called)
        {:ok, %{duration_seconds: 60, distance_meters: 80.0, generalized_cost: 100, steps: []}}
      end

      comparison = Runner.compare(feed, %{from: "A", to: "B"}, stub_oracle)

      assert comparison.mismatch?
      assert comparison.categories == [:availability]
      refute comparison.skipped?
      assert_received :oracle_called
    end

    test "skips when both implementations report no route" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1}
      ]

      feed = %{stops: stops, pathways: [], levels: []}

      comparison =
        Runner.compare(feed, %{from: "A", to: "B"}, fn _, _, _ -> {:error, "no_route"} end)

      assert comparison.skipped?
      assert comparison.skip_reason =~ "both unavailable"
      refute comparison.mismatch?
    end

    test "skips OTP unavailability only for a documented D1 endpoint" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{
          id: "N",
          name: "Node",
          lat: 40.0001,
          lon: -75.0,
          location_type: 3,
          wheelchair_boarding: 1
        }
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "N",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      comparison =
        Runner.compare(feed, %{from: "A", to: "N"}, fn _, _, _ -> {:error, "no_route"} end)

      assert comparison.skipped?
      assert comparison.skip_reason =~ "(D1)"
      refute comparison.mismatch?
    end

    test "treats oracle unavailability at addressable stops as a mismatch" do
      stops = [
        %{id: "A", name: "A", lat: 40.0, lon: -75.0, location_type: 0, wheelchair_boarding: 1},
        %{id: "B", name: "B", lat: 40.0001, lon: -75.0, location_type: 0, wheelchair_boarding: 1}
      ]

      pathways = [
        %{
          pathway_id: "PW1",
          pathway_mode: 1,
          from_stop_id: "A",
          to_stop_id: "B",
          is_bidirectional: 1,
          traversal_time: 60,
          length: 80.0
        }
      ]

      feed = %{stops: stops, pathways: pathways, levels: []}

      comparison =
        Runner.compare(feed, %{from: "A", to: "B"}, fn _, _, _ -> {:error, "no_route"} end)

      assert comparison.mismatch?
      assert comparison.categories == [:availability]
      refute comparison.skipped?
    end
  end
end
