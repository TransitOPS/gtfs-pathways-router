defmodule PathwaysRouter.Integration.SeptaOlneyTest do
  use ExUnit.Case, async: false

  alias PathwaysRouter.CorpusLoader

  @moduletag :external

  @repo_root Path.expand("../../..", __DIR__)
  @query_dir Path.join([
               @repo_root,
               "corpus",
               "cases",
               "external",
               "olney",
               "queries"
             ])
  @otp_pin Path.join([@repo_root, "corpus", "otp-pin.json"])

  setup_all do
    case_dir =
      System.get_env("SEPTA_OLNEY_CASE_DIR") ||
        raise """
        SEPTA_OLNEY_CASE_DIR is required.
        Prepare it with:
          tmp_dir=$(mktemp -d)
          corpus/harness/prepare-septa-olney.sh "$tmp_dir"
          SEPTA_OLNEY_CASE_DIR="$tmp_dir/olney" mix test --include external
        """

    {:ok, case_dir: Path.expand(case_dir)}
  end

  test "temporary station closure is the pinned official release and contains no OSM", %{
    case_dir: case_dir
  } do
    manifest = case_dir |> Path.join("manifest.json") |> File.read!() |> Jason.decode!()

    refute within?(case_dir, @repo_root)
    assert manifest["publisher"] == "SEPTA"
    assert manifest["release_version"] == "v202606282"

    assert manifest["outer_sha256"] ==
             "c343b768a50670ebf9dab965df30fcc88aa8cf7069f3ed5aa103d21623ad8a64"

    assert manifest["member_sha256"] ==
             "7748b339f02c9f3fa78b732ed50128b70dfe9201176de04a6faadefb44f81dd9"

    assert manifest["station_closure"] == ["32095"]
    assert manifest["counts"] == %{"stops" => 87, "pathways" => 112, "levels" => 3}
    refute manifest["osm_downloaded"]

    publisher_files = Path.wildcard(Path.join(case_dir, "**/*"))

    refute Enum.any?(publisher_files, fn path ->
             String.ends_with?(path, [".osm", ".osm.gz", ".pbf"])
           end)
  end

  test "walking and wheelchair routes match pinned OTP totals and exact library steps", %{
    case_dir: case_dir
  } do
    {:ok, feed, load_diagnostics} = PathwaysRouter.load_files(Path.join(case_dir, "feed"))
    {:ok, graph, build_diagnostics} = PathwaysRouter.build(feed)
    otp_pin = otp_pin!()

    assert load_diagnostics == []
    assert build_diagnostics == []
    assert map_size(feed.stops) == 87
    assert length(feed.pathways) == 112
    assert map_size(feed.levels) == 3

    for filename <- ["walking.json", "wheelchair.json"] do
      {:ok, query} = CorpusLoader.load_query_file(Path.join(@query_dir, filename))
      request = query["request"]
      expected = query["expected"]["itinerary"]
      otp = query["otp_observation"]
      provenance = otp["provenance"]

      assert provenance["commit"] == otp_pin["commit"]
      assert provenance["serialization_version_id"] == otp_pin["serialization_version_id"]
      assert provenance["required_jdk"] == otp_pin["required_jdk"]

      assert {:ok, itinerary} =
               PathwaysRouter.plan(graph,
                 from: request["from"],
                 to: request["to"],
                 wheelchair: request["wheelchair"],
                 preferences: CorpusLoader.build_preferences(request["preferences"])
               )

      assert itinerary.duration_seconds == expected["duration_seconds"]
      assert itinerary.generalized_cost == expected["generalized_cost"]
      assert_in_delta itinerary.distance_meters, expected["distance_meters"], 0.01

      assert itinerary.duration_seconds == otp["duration_seconds"]
      assert itinerary.generalized_cost == otp["generalized_cost"]
      assert_in_delta itinerary.distance_meters, otp["distance_meters"], 0.01

      actual_steps =
        Enum.map(itinerary.steps, fn step ->
          %{
            "relative_direction" => Atom.to_string(step.relative_direction),
            "street_name" => step.street_name,
            "distance_meters" => step.distance_meters
          }
        end)

      assert_steps(actual_steps, expected["steps"], 0.01)

      actual_step_shape = Enum.map(actual_steps, &Map.drop(&1, ["distance_meters"]))
      otp_step_shape = Enum.map(otp["steps"], &Map.drop(&1, ["distance_meters"]))

      case query["step_parity"] do
        "exact" ->
          assert_steps(actual_steps, otp["steps"], 0.01)

        "diverged-d6" ->
          refute actual_step_shape == otp_step_shape
          assert length(otp["steps"]) < length(actual_steps)
      end

      assert_in_delta Enum.sum(Enum.map(actual_steps, & &1["distance_meters"])),
                      itinerary.distance_meters,
                      1.0e-9
    end
  end

  @tag contract: ["C119", "C121"]
  test "a real location_type=2 entrance routes to a platform while pinned OTP cannot address it",
       %{case_dir: case_dir} do
    {:ok, feed, load_diagnostics} = PathwaysRouter.load_files(Path.join(case_dir, "feed"))
    {:ok, graph, build_diagnostics} = PathwaysRouter.build(feed)
    otp_pin = otp_pin!()

    entrance_id = "32095_entrance_a_busway_01"
    platform_id = "32156"

    assert load_diagnostics == []
    assert build_diagnostics == []
    assert feed.stops[entrance_id].location_type == 2
    assert feed.stops[entrance_id].wheelchair_boarding == :possible
    assert feed.stops[platform_id].location_type == 0

    for filename <- ["entrance-walking.json", "entrance-wheelchair.json"] do
      {:ok, query} = CorpusLoader.load_query_file(Path.join(@query_dir, filename))
      request = query["request"]
      expected = query["expected"]

      assert request["from"] == entrance_id
      assert request["to"] == platform_id
      assert expected["source"] == "hand-computed"

      assert {:ok, itinerary} =
               PathwaysRouter.plan(graph,
                 from: request["from"],
                 to: request["to"],
                 wheelchair: request["wheelchair"],
                 preferences: CorpusLoader.build_preferences(request["preferences"])
               )

      assert itinerary.duration_seconds == expected["itinerary"]["duration_seconds"]
      assert itinerary.generalized_cost == expected["itinerary"]["generalized_cost"]

      assert_in_delta itinerary.distance_meters,
                      expected["itinerary"]["distance_meters"],
                      expected["distance_tolerance_meters"]

      actual_steps =
        Enum.map(itinerary.steps, fn step ->
          %{
            "relative_direction" => Atom.to_string(step.relative_direction),
            "street_name" => step.street_name,
            "distance_meters" => step.distance_meters
          }
        end)

      assert_steps(
        actual_steps,
        expected["itinerary"]["steps"],
        expected["distance_tolerance_meters"]
      )

      assert_in_delta Enum.sum(Enum.map(actual_steps, & &1["distance_meters"])),
                      itinerary.distance_meters,
                      1.0e-9

      elevator_steps =
        Enum.count(actual_steps, &(&1["relative_direction"] == "elevator"))

      expected_elevator_steps = if request["wheelchair"], do: 2, else: 0
      assert elevator_steps == expected_elevator_steps
    end

    {:ok, otp_failure} =
      CorpusLoader.load_query_file(Path.join(@query_dir, "entrance-id-failure.json"))

    assert otp_failure["request"]["from"] == entrance_id
    assert otp_failure["request"]["to"] == platform_id
    assert otp_failure["expected"]["source"] == "otp-capture"
    assert otp_failure["expected"]["error"] == "no_route"
    assert otp_failure["otp_provenance"]["commit"] == otp_pin["commit"]

    assert otp_failure["otp_provenance"]["serialization_version_id"] ==
             otp_pin["serialization_version_id"]

    assert otp_failure["otp_provenance"]["required_jdk"] == otp_pin["required_jdk"]
  end

  defp assert_steps(actual, expected, tolerance) do
    assert length(actual) == length(expected)

    for {actual_step, expected_step} <- Enum.zip(actual, expected) do
      assert actual_step["relative_direction"] == expected_step["relative_direction"]
      assert actual_step["street_name"] == expected_step["street_name"]

      assert_in_delta actual_step["distance_meters"],
                      expected_step["distance_meters"],
                      tolerance
    end
  end

  # Fail closed on a pin declaring an ordering version this build does not implement,
  # rather than comparing provenance against evidence produced under another contract.
  defp otp_pin! do
    case CorpusLoader.load_otp_pin(@otp_pin) do
      {:ok, pin} -> pin
      {:error, reason} -> flunk("corpus/otp-pin.json is unusable: #{reason}")
    end
  end

  defp within?(path, parent) do
    expanded_path = Path.expand(path)
    expanded_parent = Path.expand(parent)
    expanded_path == expanded_parent or String.starts_with?(expanded_path, expanded_parent <> "/")
  end
end
