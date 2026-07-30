defmodule PathwaysRouter.CorpusLoader do
  @moduledoc false

  alias PathwaysRouter.Ordering

  @required_fields ["version", "id", "contract_items", "expected"]
  @preference_categories %{
    "walk" => :walk,
    "wheelchair" => :wheelchair,
    "elevator" => :elevator,
    "street" => :street
  }
  @preference_fields %{
    "speed" => :speed,
    "reluctance" => :reluctance,
    "board_cost" => :board_cost,
    "stairs_reluctance" => :stairs_reluctance,
    "stairs_time_factor" => :stairs_time_factor,
    "safety_factor" => :safety_factor,
    "trip" => :trip,
    "stop" => :stop,
    "elevator" => :elevator,
    "only_consider_accessible?" => :only_consider_accessible?,
    "unknown_cost" => :unknown_cost,
    "inaccessible_cost" => :inaccessible_cost,
    "inaccessible_street_reluctance" => :inaccessible_street_reluctance,
    "max_slope" => :max_slope,
    "slope_exceeded_reluctance" => :slope_exceeded_reluctance,
    "board_slack" => :board_slack,
    "hop_time" => :hop_time,
    "turn_reluctance" => :turn_reluctance,
    "max_direct_duration" => :max_direct_duration,
    "routing_timeout" => :routing_timeout
  }

  @spec load_otp_pin(Path.t()) :: {:ok, map()} | {:error, String.t()}
  def load_otp_pin(path) do
    with {:ok, content} <- File.read(path),
         {:ok, pin} <- Jason.decode(content),
         :ok <- validate_otp_pin(pin) do
      {:ok, pin}
    else
      {:error, %Jason.DecodeError{} = error} ->
        {:error, "JSON parse error: #{Exception.message(error)}"}

      {:error, reason} when is_atom(reason) ->
        {:error, "file error: #{reason}"}

      {:error, reason} ->
        {:error, reason}
    end
  end

  defp validate_otp_pin(%{"ordering_version" => version}) when is_binary(version) do
    if version == Ordering.version() do
      :ok
    else
      {:error, "unsupported ordering version: #{inspect(version)}"}
    end
  end

  defp validate_otp_pin(%{"ordering_version" => _version}),
    do: {:error, "ordering_version must be a string"}

  defp validate_otp_pin(_), do: {:error, "missing ordering_version"}

  @spec validate_query(map()) :: {:ok, map()} | {:error, String.t()}
  def validate_query(query) when is_map(query) do
    case missing_fields(query) do
      [] -> validate_version(query)
      fields -> {:error, "missing required fields: #{Enum.join(fields, ", ")}"}
    end
  end

  defp missing_fields(query) do
    Enum.filter(@required_fields, fn field ->
      case Map.get(query, field) do
        nil -> true
        _ -> false
      end
    end)
  end

  defp validate_version(%{"version" => 1} = query), do: validate_contract_items(query)
  defp validate_version(_query), do: {:error, "unsupported query version: expected 1"}

  defp validate_contract_items(query) do
    case Map.get(query, "contract_items") do
      [] -> {:error, "contract_items must not be empty"}
      _ -> {:ok, query}
    end
  end

  @spec classify_tier(String.t()) :: :synthetic | :external
  def classify_tier(path) do
    if String.contains?(path, "/external/") do
      :external
    else
      :synthetic
    end
  end

  @spec classify_execution(map()) :: :library | :reference_only
  def classify_execution(query) do
    case Map.get(query, "execution", "library") do
      "reference-only" -> :reference_only
      _ -> :library
    end
  end

  @spec discover_queries(Path.t()) :: [String.t()]
  def discover_queries(corpus_root) do
    pattern = Path.join(corpus_root, "cases/**/queries/*.json")
    Path.wildcard(pattern) |> Enum.sort()
  end

  @spec load_query_file(String.t()) :: {:ok, map()} | {:error, String.t()}
  def load_query_file(path) do
    with {:ok, content} <- File.read(path),
         {:ok, query} <- Jason.decode(content) do
      validate_query(query)
    else
      {:error, %Jason.DecodeError{} = e} -> {:error, "JSON parse error: #{Exception.message(e)}"}
      {:error, posix} when is_atom(posix) -> {:error, "file error: #{posix}"}
    end
  end

  @spec case_feed_dir(String.t()) :: Path.t()
  def case_feed_dir(query_path) do
    if classify_tier(query_path) == :external and external_case_name(query_path) == "olney" do
      case System.get_env("SEPTA_OLNEY_CASE_DIR") do
        nil ->
          raise """
          SEPTA_OLNEY_CASE_DIR is required for the external Olney tests.
          Run corpus/harness/prepare-septa-olney.sh with a temporary directory first.
          """

        case_dir ->
          Path.join(case_dir, "feed")
      end
    else
      query_path
      |> Path.dirname()
      |> Path.dirname()
      |> Path.join("feed")
    end
  end

  defp external_case_name(query_path) do
    query_path
    |> Path.dirname()
    |> Path.dirname()
    |> Path.basename()
  end

  @spec build_preferences(map()) :: PathwaysRouter.Preferences.t()
  def build_preferences(prefs_json) when is_map(prefs_json) do
    overrides =
      prefs_json
      |> Enum.map(fn {category, fields} ->
        {preference_category!(category), atomize_keys(fields)}
      end)

    if overrides == [] do
      PathwaysRouter.Preferences.default()
    else
      PathwaysRouter.Preferences.new(overrides)
    end
  end

  defp atomize_keys(map) when is_map(map) do
    Map.new(map, fn {key, value} ->
      atom_key =
        Map.get(@preference_fields, key) ||
          raise ArgumentError, "unknown corpus preference field: #{inspect(key)}"

      atom_value = if is_map(value), do: atomize_keys(value), else: value
      {atom_key, atom_value}
    end)
  end

  defp preference_category!(category) do
    Map.get(@preference_categories, category) ||
      raise ArgumentError, "unknown corpus preference category: #{inspect(category)}"
  end

  @spec load_ordering_vectors!(Path.t()) :: map()
  def load_ordering_vectors!(path) do
    document =
      case File.read(path) do
        {:ok, content} ->
          case Jason.decode(content) do
            {:ok, value} ->
              value

            {:error, error} ->
              raise ArgumentError, "JSON parse error: #{Exception.message(error)}"
          end

        {:error, reason} ->
          raise ArgumentError, "file error: #{reason}"
      end

    with %{
           "format" => 1,
           "ordering_version" => "ordering-v1",
           "normative" => normative,
           "conformance" => conformance
         } <- document,
         {:ok, normalized_normative} <- normalize_normative(normative),
         {:ok, normalized_conformance} <- normalize_conformance(conformance) do
      %{
        version: "ordering-v1",
        normative: normalized_normative,
        conformance: normalized_conformance
      }
    else
      %{"ordering_version" => version} when version != "ordering-v1" ->
        raise ArgumentError, "unsupported ordering version: #{inspect(version)}"

      _ ->
        raise ArgumentError, "invalid ordering vector schema"
    end
  end

  defp normalize_normative(%{
         "encode" => encode,
         "reject" => reject,
         "order" => order,
         "weight_encode" => weights
       })
       when is_list(encode) and is_list(reject) and is_list(order) and is_list(weights) do
    with {:ok, encode} <- map_all(encode, &normalize_encode/1),
         {:ok, reject} <- map_all(reject, &normalize_reject/1),
         {:ok, order} <- map_all(order, &normalize_order/1),
         {:ok, weights} <- map_all(weights, &normalize_weight/1) do
      {:ok, %{encode: encode, reject: reject, order: order, weight_encode: weights}}
    end
  end

  defp normalize_normative(_), do: {:error, :schema}

  defp normalize_conformance(%{
         "generator" => %{"seed" => seed, "count" => count},
         "encode" => encode,
         "order" => order
       })
       when is_integer(seed) and is_integer(count) and count > 0 and is_list(encode) and
              is_list(order) do
    with true <- length(encode) == count,
         {:ok, encode} <- map_all(encode, &normalize_encode/1),
         {:ok, order} <- map_all(order, &normalize_order/1) do
      {:ok, %{generator: %{seed: seed, count: count}, encode: encode, order: order}}
    else
      _ -> {:error, :schema}
    end
  end

  defp normalize_conformance(_), do: {:error, :schema}

  defp normalize_encode(%{"id" => id, "key" => key, "bytes_hex" => hex}) when is_binary(id) do
    with {:ok, identity} <- descriptor_identity(key),
         {:ok, bytes} <- hex_decode(hex) do
      {:ok, %{id: id, key: identity, bytes: bytes}}
    end
  end

  defp normalize_encode(_), do: {:error, :schema}

  defp normalize_reject(%{"id" => id, "key" => key, "reason" => "ill_formed_unicode"})
       when is_binary(id) do
    with {:ok, identity} <- descriptor_identity(key) do
      {:ok, %{id: id, input: {:identity, identity.identity}, reason: "ill_formed_unicode"}}
    end
  end

  defp normalize_reject(%{
         "id" => id,
         "weight" => %{"non_finite_bits_hex" => hex},
         "reason" => "non_finite_weight"
       })
       when is_binary(id) do
    with {:ok, bits} <- hex_decode(hex), true <- byte_size(bits) == 8 do
      {:ok, %{id: id, input: {:weight_bits, bits}, reason: "non_finite_weight"}}
    else
      _ -> {:error, :schema}
    end
  end

  defp normalize_reject(_), do: {:error, :schema}

  defp normalize_order(%{"id" => id, "ascending" => ids})
       when is_binary(id) and is_list(ids) and ids != [] do
    if Enum.all?(ids, &is_binary/1), do: {:ok, %{id: id, ascending: ids}}, else: {:error, :schema}
  end

  defp normalize_order(_), do: {:error, :schema}

  defp normalize_weight(%{"id" => id, "weight" => weight, "bytes_hex" => hex})
       when is_binary(id) and is_number(weight) do
    with {:ok, bytes} <- hex_decode(hex), true <- byte_size(bytes) == 8 do
      {:ok, %{id: id, weight: weight * 1.0, bytes: bytes}}
    else
      _ -> {:error, :schema}
    end
  end

  defp normalize_weight(_), do: {:error, :schema}

  defp descriptor_identity(%{"space" => "v", "kind" => kind} = descriptor) do
    with {:ok, kind} <- standard_kind(kind),
         do: vertex_identity(kind, descriptor)
  end

  defp descriptor_identity(
         %{"space" => "e", "kind" => kind, "from" => from, "to" => to} = descriptor
       ) do
    with {:ok, kind} <- edge_kind(kind),
         {:ok, from} <- descriptor_element(from),
         {:ok, to} <- descriptor_element(to),
         do: edge_identity(kind, descriptor, from, to)
  end

  defp descriptor_identity(_), do: {:error, :schema}

  defp vertex_identity(kind, %{"id" => id}) do
    with {:ok, id} <- materialize_field(id),
         do: {:ok, %{space: :vertex, identity: {kind, id}}}
  end

  defp vertex_identity(:elevator_hop, %{"element" => element, "pathway_id" => pathway_id}) do
    with {:ok, element} <- descriptor_element(element),
         {:ok, pathway_id} <- materialize_field(pathway_id),
         do: {:ok, %{space: :vertex, identity: {:elevator_hop, element, pathway_id}}}
  end

  defp vertex_identity(_kind, _descriptor), do: {:error, :schema}

  defp edge_identity(:pathway, %{"pathway_id" => pathway_id}, from, to) do
    with {:ok, pathway_id} <- materialize_field(pathway_id),
         do: {:ok, %{space: :edge, identity: {:pathway, from, to, pathway_id}}}
  end

  defp edge_identity(:pathway, _descriptor, _from, _to), do: {:error, :schema}

  defp edge_identity(kind, _descriptor, from, to),
    do: {:ok, %{space: :edge, identity: {kind, from, to}}}

  defp descriptor_element(%{"kind" => kind, "id" => id}),
    do:
      with(
        {:ok, kind} <- standard_kind(kind),
        {:ok, id} <- materialize_field(id),
        do: {:ok, {kind, id}}
      )

  defp descriptor_element(_), do: {:error, :schema}
  defp standard_kind("stop"), do: {:ok, :stop}
  defp standard_kind("entrance"), do: {:ok, :entrance}
  defp standard_kind("pathway_node"), do: {:ok, :pathway_node}
  defp standard_kind("boarding_area"), do: {:ok, :boarding_area}
  defp standard_kind("elevator_hop"), do: {:ok, :elevator_hop}
  defp standard_kind(_), do: {:error, :schema}
  defp edge_kind("pathway"), do: {:ok, :pathway}
  defp edge_kind("elevator_board"), do: {:ok, :elevator_board}
  defp edge_kind("elevator_hop"), do: {:ok, :elevator_hop}
  defp edge_kind("elevator_alight"), do: {:ok, :elevator_alight}
  defp edge_kind(_), do: {:error, :schema}

  defp materialize_field(value) when is_binary(value), do: {:ok, value}

  defp materialize_field(%{"ill_formed" => %{"encoding" => "utf8-bytes", "bytes_hex" => hex}}),
    do: hex_decode(hex)

  defp materialize_field(%{
         "ill_formed" => %{"encoding" => "utf16-code-units", "units_hex" => hex}
       }) do
    with {:ok, units} <- hex_decode(hex), true <- rem(byte_size(units), 2) == 0 do
      {:ok, for(<<unit::unsigned-big-16 <- units>>, into: <<>>, do: <<unit::unsigned-big-16>>)}
    else
      _ -> {:error, :schema}
    end
  end

  defp materialize_field(_), do: {:error, :schema}

  defp hex_decode(hex) when is_binary(hex) and rem(byte_size(hex), 2) == 0 do
    case Base.decode16(hex, case: :mixed) do
      {:ok, bytes} -> {:ok, bytes}
      :error -> {:error, :schema}
    end
  end

  defp hex_decode(_), do: {:error, :schema}

  defp map_all(values, fun),
    do:
      Enum.reduce_while(values, {:ok, []}, fn value, {:ok, acc} ->
        case fun.(value) do
          {:ok, normalized} -> {:cont, {:ok, [normalized | acc]}}
          error -> {:halt, error}
        end
      end)
      |> then(fn
        {:ok, values} -> {:ok, Enum.reverse(values)}
        error -> error
      end)
end
