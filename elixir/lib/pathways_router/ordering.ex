defmodule PathwaysRouter.Ordering do
  @moduledoc false

  import Bitwise

  @version "ordering-v1"
  @standard_kinds [:stop, :entrance, :pathway_node, :boarding_area]
  @non_pathway_edge_kinds [:elevator_board, :elevator_hop, :elevator_alight]

  @spec version() :: String.t()
  def version, do: @version

  @spec encode_vertex(tuple()) :: binary()
  def encode_vertex({kind, id}) when kind in @standard_kinds,
    do: encode_fields(["v", Atom.to_string(kind), id])

  def encode_vertex({:elevator_hop, element, pathway_id}),
    do: encode_fields(["v", "elevator_hop" | element_fields(element)] ++ [pathway_id])

  def encode_vertex(_), do: raise(ArgumentError, "invalid vertex identity")

  @spec encode_edge(tuple()) :: binary()
  def encode_edge({:pathway, from, to, pathway_id}),
    do:
      encode_fields(["e", "pathway" | element_fields(from) ++ element_fields(to) ++ [pathway_id]])

  def encode_edge({kind, from, to}) when kind in @non_pathway_edge_kinds,
    do: encode_fields(["e", Atom.to_string(kind) | element_fields(from) ++ element_fields(to)])

  def encode_edge(_), do: raise(ArgumentError, "invalid edge identity")

  @spec encode_weight(number()) :: binary()
  def encode_weight(weight) when is_number(weight) do
    weight = if weight == 0, do: 0.0, else: weight
    encode_weight_bits(<<weight::float-64>>)
  end

  def encode_weight(_), do: raise(ArgumentError, "non_finite_weight")

  @spec encode_weight_bits(binary()) :: binary()
  def encode_weight_bits(<<bits::unsigned-big-64>>) do
    exponent = bits >>> 52 &&& 0x7FF
    if exponent == 0x7FF, do: raise(ArgumentError, "non_finite_weight")

    transformed =
      if (bits &&& 0x8000_0000_0000_0000) != 0,
        do: bxor(bits, 0xFFFF_FFFF_FFFF_FFFF),
        else: bxor(bits, 0x8000_0000_0000_0000)

    <<transformed::unsigned-big-64>>
  end

  def encode_weight_bits(_), do: raise(ArgumentError, "invalid IEEE-754 binary64")

  @spec queue_key(number(), binary()) :: binary()
  def queue_key(weight, vertex_bytes) when is_binary(vertex_bytes),
    do: encode_weight(weight) <> vertex_bytes

  @spec decode(binary()) :: [String.t()]
  def decode(bytes) when is_binary(bytes), do: decode_fields(bytes, [], <<>>)

  defp decode_fields(<<>>, fields, <<>>), do: Enum.reverse(fields)

  defp decode_fields(<<>>, _fields, _field),
    do: raise(ArgumentError, "unterminated ordering field")

  defp decode_fields(<<0, 255, rest::binary>>, fields, field),
    do: decode_fields(rest, fields, <<field::binary, 0>>)

  defp decode_fields(<<0, rest::binary>>, fields, field),
    do: decode_fields(rest, [field | fields], <<>>)

  defp decode_fields(<<byte, rest::binary>>, fields, field),
    do: decode_fields(rest, fields, <<field::binary, byte>>)

  defp encode_fields(fields), do: Enum.map_join(fields, &frame/1)

  defp frame(field) when is_binary(field) do
    unless String.valid?(field), do: raise(ArgumentError, "ill_formed_unicode")
    :binary.replace(field, <<0>>, <<0, 255>>, [:global]) <> <<0>>
  end

  defp frame(_), do: raise(ArgumentError, "invalid ordering field")

  defp element_fields({kind, id}) when kind in @standard_kinds, do: [Atom.to_string(kind), id]

  defp element_fields({:elevator_hop, element, pathway_id}),
    do: ["elevator_hop" | element_fields(element)] ++ [pathway_id]

  defp element_fields(_), do: raise(ArgumentError, "invalid vertex identity")
end
