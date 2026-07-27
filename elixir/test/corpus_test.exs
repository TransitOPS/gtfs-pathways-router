defmodule PathwaysRouter.CorpusTest do
  use ExUnit.Case, async: false

  alias PathwaysRouter.CorpusLoader

  @corpus_root Path.expand("../../corpus", __DIR__)
  @otp_pin Path.join(@corpus_root, "otp-pin.json")

  if File.dir?(@corpus_root) do
    @external_resource @otp_pin
    case CorpusLoader.load_otp_pin(@otp_pin) do
      {:ok, _pin} -> :ok
      {:error, reason} -> raise "corpus/otp-pin.json is unusable: #{reason}"
    end

    @query_files CorpusLoader.discover_queries(@corpus_root)

    for path <- @query_files do
      @external_resource path
    end

    for path <- @query_files do
      if CorpusLoader.classify_tier(path) == :synthetic do
        feed_dir = CorpusLoader.case_feed_dir(path)

        for file <- Path.wildcard(Path.join(feed_dir, "*")) do
          @external_resource file
        end
      end
    end

    for path <- @query_files do
      {:ok, query} = CorpusLoader.load_query_file(path)
      id = query["id"]
      tier = CorpusLoader.classify_tier(path)
      execution = CorpusLoader.classify_execution(query)
      contract_items = query["contract_items"]

      request = query["request"]
      expected = query["expected"]

      @tag contract: contract_items
      if tier == :external do
        @tag :external
      end

      if execution == :reference_only do
        @tag :skip
        test "#{id} (reference-only, excluded from contract coverage)" do
          assert true
        end
      else
        test id do
          feed_dir = CorpusLoader.case_feed_dir(unquote(path))
          {:ok, feed, _diags} = PathwaysRouter.load_files(feed_dir)
          {:ok, graph, _diags} = PathwaysRouter.build(feed)

          assert MapSet.new(Map.keys(graph.sort_bytes)) == MapSet.new(Map.keys(graph.vertices))

          assert map_size(graph.sort_bytes) ==
                   MapSet.size(MapSet.new(Map.values(graph.sort_bytes)))

          from = unquote(request["from"])
          to = unquote(request["to"])
          wheelchair? = unquote(request["wheelchair"] || false)

          preferences =
            CorpusLoader.build_preferences(unquote(Macro.escape(request["preferences"] || %{})))

          opts = [from: from, to: to, wheelchair: wheelchair?, preferences: preferences]

          expected_itinerary = unquote(Macro.escape(expected["itinerary"]))
          expected_error = unquote(Macro.escape(expected["error"]))
          tolerance = unquote(expected["distance_tolerance_meters"] || 0.0)

          if expected_error != nil do
            assert {:error, _reason} = PathwaysRouter.plan(graph, opts)
          else
            assert {:ok, itin} = PathwaysRouter.plan(graph, opts)

            assert itin.duration_seconds == expected_itinerary["duration_seconds"]
            assert itin.generalized_cost == expected_itinerary["generalized_cost"]

            assert_in_delta itin.distance_meters,
                            expected_itinerary["distance_meters"],
                            tolerance

            expected_steps = expected_itinerary["steps"] || []

            assert length(itin.steps) == length(expected_steps)

            for {actual_step, expected_step} <- Enum.zip(itin.steps, expected_steps) do
              assert Atom.to_string(actual_step.relative_direction) ==
                       expected_step["relative_direction"]

              assert actual_step.street_name == expected_step["street_name"]

              assert_in_delta actual_step.distance_meters,
                              expected_step["distance_meters"],
                              tolerance
            end
          end
        end
      end
    end
  else
    @tag :skip
    test "corpus not present — vendored elixir/ or Hex package without corpus" do
      assert true
    end
  end
end
