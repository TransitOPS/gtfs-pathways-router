defmodule PathwaysRouter.DiagnosticTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.Diagnostic

  describe "new/4" do
    test "populates every field" do
      d = Diagnostic.new(:warning, :blank_pathway_id, "pathway", "pw-1")

      assert d.severity == :warning
      assert d.code == :blank_pathway_id
      assert d.entity_type == "pathway"
      assert d.entity_id == "pw-1"
      assert d.message == "Pathway has a blank or missing pathway_id"
      assert d.detail == nil
    end

    test "derives a stable message for each code" do
      messages = %{
        blank_pathway_id: "Pathway has a blank or missing pathway_id",
        invalid_endpoint_location_type: "Pathway endpoint has an invalid location_type",
        missing_endpoint: "Pathway references a missing endpoint",
        unknown_pathway_mode: "Pathway has an unrecognized pathway_mode",
        invalid_wheelchair_boarding: "Stop has an unrecognized wheelchair_boarding value",
        missing_coordinate: "Stop has no resolvable coordinate",
        unresolvable_level: "Stop references an unresolvable level",
        orphan_boarding_area: "Boarding area has no resolvable parent station"
      }

      for {code, expected_message} <- messages do
        d = Diagnostic.new(:error, code, "stop", "s1")
        assert d.message == expected_message
      end
    end
  end

  describe "new/5" do
    test "carries the detail payload" do
      d = Diagnostic.new(:error, :unknown_pathway_mode, "pathway", "pw-9", %{raw_mode: 99})

      assert d.detail == %{raw_mode: 99}
      assert d.code == :unknown_pathway_mode
    end
  end

  describe "closed-set validation" do
    test "rejects an unrecognised code" do
      assert_raise FunctionClauseError, fn ->
        Diagnostic.new(:warning, :not_a_real_code, "pathway", "pw-1")
      end
    end

    test "rejects an unrecognised severity" do
      assert_raise FunctionClauseError, fn ->
        Diagnostic.new(:critical, :blank_pathway_id, "pathway", "pw-1")
      end
    end
  end
end
