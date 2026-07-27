defmodule PathwaysRouter.Dev.Differential.RunnerTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Dev.Differential.Runner

  test "calls a batch oracle once and treats unexplained one-sided unavailability as mismatch" do
    parent = self()

    batch_oracle = fn _feed, queries ->
      send(parent, {:queried, length(queries)})
      {:ok, Enum.map(queries, fn _query -> {:error, :unavailable} end)}
    end

    report = Runner.run(seed: 1, count: 1, batch_oracle: batch_oracle)

    assert_received {:queried, query_count}
    assert query_count == report.total
    assert report.matches == 0
    assert report.mismatches > 0
    assert report.skipped > 0
    assert report.mismatches + report.skipped == report.total
    assert Enum.sum(Map.values(report.skip_reason_counts)) == report.skipped
    assert report.category_counts[:availability] == report.mismatches
  end

  test "turns a malformed batch response into protocol mismatches" do
    report = Runner.run(seed: 1, count: 1, batch_oracle: fn _feed, _queries -> {:ok, []} end)

    assert report.mismatches == report.total
    assert report.skipped == 0
    assert report.category_counts == %{oracle_protocol: report.total}
  end

  test "turns a failed oracle batch into hard mismatches" do
    report =
      Runner.run(seed: 1, count: 1, batch_oracle: fn _feed, _queries -> {:error, :crashed} end)

    assert report.mismatches == report.total
    assert report.skipped == 0
    assert report.category_counts == %{oracle_failure: report.total}
    assert length(report.mismatch_examples) == 10
  end

  test "formatted reports include skip reason frequencies" do
    report = Runner.run(seed: 1, count: 1)
    formatted = Runner.format_report(report)

    assert formatted =~ "Skip reasons:"
    assert formatted =~ "#{report.total} × no oracle configured"
  end

  test "rejects non-positive batch counts" do
    assert_raise ArgumentError, "count must be a positive integer", fn ->
      Runner.run(seed: 1, count: 0)
    end

    assert_raise ArgumentError, "count must be a positive integer", fn ->
      Runner.run(seed: 1, count: -1)
    end
  end

  test "skips a mismatch only when OTP's D4 level-resolution bug fully explains it" do
    stops = [
      %{
        id: "A",
        name: "Platform A",
        lat: 40.0,
        lon: -75.0,
        location_type: 0,
        wheelchair_boarding: 1,
        level_id: "L0"
      },
      %{
        id: "N",
        name: "Elevator node",
        lat: 40.0001,
        lon: -75.0,
        location_type: 3,
        wheelchair_boarding: 1,
        level_id: "L3"
      },
      %{
        id: "B",
        name: "Platform B",
        lat: 40.0002,
        lon: -75.0,
        location_type: 0,
        wheelchair_boarding: 1,
        level_id: "L3"
      }
    ]

    pathways = [
      %{
        pathway_id: "E1",
        pathway_mode: 5,
        from_stop_id: "A",
        to_stop_id: "N",
        is_bidirectional: 1,
        traversal_time: nil
      },
      %{
        pathway_id: "P1",
        pathway_mode: 1,
        from_stop_id: "N",
        to_stop_id: "B",
        is_bidirectional: 1,
        traversal_time: 60,
        length: 20.0
      }
    ]

    levels = [
      %{level_id: "L0", level_index: 0.0, level_name: "Ground"},
      %{level_id: "L3", level_index: 3.0, level_name: "Upper"}
    ]

    feed = %{stops: stops, pathways: pathways, levels: levels}

    otp_level_stops =
      Enum.map(stops, fn stop ->
        if stop.location_type == 0, do: stop, else: %{stop | level_id: nil}
      end)

    {:ok, otp_itinerary, _diagnostics} =
      PathwaysRouter.plan(
        [stops: otp_level_stops, pathways: pathways, levels: levels],
        from: "A",
        to: "B"
      )

    oracle_itinerary = %{
      duration_seconds: otp_itinerary.duration_seconds,
      distance_meters: otp_itinerary.distance_meters,
      generalized_cost: otp_itinerary.generalized_cost,
      steps:
        Enum.map(otp_itinerary.steps, fn step ->
          %{
            relative_direction: Atom.to_string(step.relative_direction),
            street_name: step.street_name,
            distance_meters: step.distance_meters
          }
        end)
    }

    comparison =
      Runner.compare(feed, %{from: "A", to: "B"}, fn _, _, _ -> {:ok, oracle_itinerary} end)

    assert comparison.skipped?
    assert comparison.skip_reason =~ "(D4)"
    refute comparison.mismatch?
  end
end
