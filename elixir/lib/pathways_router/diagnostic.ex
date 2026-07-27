defmodule PathwaysRouter.Diagnostic do
  @moduledoc """
  A structured data-quality diagnostic emitted during feed loading and graph
  construction.
  """

  @type severity :: :warning | :error

  @type code ::
          :blank_pathway_id
          | :ill_formed_id
          | :invalid_endpoint_location_type
          | :missing_endpoint
          | :unknown_pathway_mode
          | :invalid_wheelchair_boarding
          | :missing_coordinate
          | :unresolvable_level
          | :orphan_boarding_area

  @type t :: %__MODULE__{
          severity: severity(),
          code: code(),
          entity_type: String.t(),
          entity_id: String.t() | nil,
          message: String.t(),
          detail: term()
        }

  defstruct [:severity, :code, :entity_type, :entity_id, :message, :detail]

  @valid_severities [:warning, :error]

  @valid_codes [
    :blank_pathway_id,
    :ill_formed_id,
    :invalid_endpoint_location_type,
    :missing_endpoint,
    :unknown_pathway_mode,
    :invalid_wheelchair_boarding,
    :missing_coordinate,
    :unresolvable_level,
    :orphan_boarding_area
  ]

  @doc """
  Creates a diagnostic, deriving the human-readable message from the code.
  """
  @spec new(severity(), code(), String.t(), String.t() | nil) :: t()
  def new(severity, code, entity_type, entity_id) do
    new(severity, code, entity_type, entity_id, nil)
  end

  @doc """
  Creates a diagnostic with an optional detail payload.
  """
  @spec new(severity(), code(), String.t(), String.t() | nil, term()) :: t()
  def new(severity, code, entity_type, entity_id, detail)
      when severity in @valid_severities and code in @valid_codes do
    %__MODULE__{
      severity: severity,
      code: code,
      entity_type: entity_type,
      entity_id: entity_id,
      message: message_for_code(code),
      detail: detail
    }
  end

  defp message_for_code(:blank_pathway_id), do: "Pathway has a blank or missing pathway_id"
  defp message_for_code(:ill_formed_id), do: "Entity has an ill-formed identifier"

  defp message_for_code(:invalid_endpoint_location_type),
    do: "Pathway endpoint has an invalid location_type"

  defp message_for_code(:missing_endpoint), do: "Pathway references a missing endpoint"
  defp message_for_code(:unknown_pathway_mode), do: "Pathway has an unrecognized pathway_mode"

  defp message_for_code(:invalid_wheelchair_boarding),
    do: "Stop has an unrecognized wheelchair_boarding value"

  defp message_for_code(:missing_coordinate), do: "Stop has no resolvable coordinate"
  defp message_for_code(:unresolvable_level), do: "Stop references an unresolvable level"

  defp message_for_code(:orphan_boarding_area),
    do: "Boarding area has no resolvable parent station"
end
