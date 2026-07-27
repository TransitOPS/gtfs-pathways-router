defmodule PathwaysRouter.FeedBuilderTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.FeedBuilder

  describe "stop/1" do
    test "returns a row map with required keys" do
      row = FeedBuilder.stop()

      assert Map.has_key?(row, :id)
      assert Map.has_key?(row, :lat)
      assert Map.has_key?(row, :lon)
      assert Map.has_key?(row, :location_type)
    end

    test "overrides win over defaults" do
      row = FeedBuilder.stop(id: "X", lat: 51.5)

      assert row.id == "X"
      assert row.lat == 51.5
      assert row.location_type == 0
    end
  end

  describe "pathway/1" do
    test "returns a row map with required keys" do
      row = FeedBuilder.pathway()

      assert Map.has_key?(row, :pathway_id)
      assert Map.has_key?(row, :from_stop_id)
      assert Map.has_key?(row, :to_stop_id)
      assert Map.has_key?(row, :pathway_mode)
    end

    test "overrides win over defaults" do
      row = FeedBuilder.pathway(pathway_id: "pw-99", is_bidirectional: 1)

      assert row.pathway_id == "pw-99"
      assert row.is_bidirectional == 1
      assert row.pathway_mode == 1
    end
  end

  describe "level/1" do
    test "returns a row map with required keys" do
      row = FeedBuilder.level()

      assert Map.has_key?(row, :level_id)
      assert Map.has_key?(row, :level_index)
    end

    test "overrides win over defaults" do
      row = FeedBuilder.level(level_id: "L2", level_index: 2.0)

      assert row.level_id == "L2"
      assert row.level_index == 2.0
    end
  end

  describe "station/1" do
    test "returns a row map with location_type 1" do
      row = FeedBuilder.station()

      assert row.location_type == 1
      assert Map.has_key?(row, :id)
    end

    test "overrides win over defaults" do
      row = FeedBuilder.station(id: "ST-1", name: "Central")

      assert row.id == "ST-1"
      assert row.name == "Central"
      assert row.location_type == 1
    end
  end
end
