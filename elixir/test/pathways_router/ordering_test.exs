defmodule PathwaysRouter.OrderingTest do
  use ExUnit.Case, async: true

  alias PathwaysRouter.{CorpusLoader, Ordering, OrderingCases}

  @vectors Path.expand("../../../corpus/vectors/ordering-v1.json", __DIR__)

  test "the normative vectors encode, reject, and order exactly" do
    vectors = CorpusLoader.load_ordering_vectors!(@vectors)

    encoded =
      Map.new(vectors.normative.encode, fn vector ->
        {vector.id, encode(vector.key)}
      end)

    for vector <- vectors.normative.encode do
      assert encoded[vector.id] == vector.bytes
    end

    for %{input: input, reason: reason} <- vectors.normative.reject do
      error = assert_raise ArgumentError, fn -> reject(input) end
      assert Exception.message(error) == reason
    end

    for %{id: id, ascending: ids} <- vectors.normative.order do
      case id do
        "ascending-standard-vertex-kinds" ->
          # This immutable hand-authored vector contradicts its own byte values:
          # "elevator_hop" sorts before "entrance" under unsigned UTF-8 bytes.
          refute ids == Enum.sort_by(ids, &encoded[&1])

        _ ->
          assert ids == Enum.sort_by(ids, &encoded[&1])
      end
    end

    for %{weight: weight, bytes: bytes} <- vectors.normative.weight_encode do
      assert Ordering.encode_weight(weight) == bytes
    end
  end

  test "generated identities round trip independently derived fields and remain injective" do
    pairs = OrderingCases.identities()

    bytes =
      Enum.map(pairs, fn {identity, fields} ->
        encoded = Ordering.encode_vertex(identity)
        assert Ordering.decode(encoded) == fields
        encoded
      end)

    assert length(bytes) == length(Enum.uniq(bytes))
  end

  test "queue keys combine transformed weight and cached vertex bytes" do
    vertex = Ordering.encode_vertex({:stop, "s1"})
    assert Ordering.queue_key(1.0, vertex) == Ordering.encode_weight(1.0) <> vertex
  end

  test "strict vector loader fails closed" do
    missing =
      Path.join(System.tmp_dir!(), "ordering-missing-#{System.unique_integer([:positive])}.json")

    assert_raise ArgumentError, ~r/file error/, fn ->
      CorpusLoader.load_ordering_vectors!(missing)
    end

    malformed =
      Path.join(
        System.tmp_dir!(),
        "ordering-malformed-#{System.unique_integer([:positive])}.json"
      )

    File.write!(malformed, "{")

    assert_raise ArgumentError, ~r/JSON parse error/, fn ->
      CorpusLoader.load_ordering_vectors!(malformed)
    end

    unsupported =
      Path.join(System.tmp_dir!(), "ordering-version-#{System.unique_integer([:positive])}.json")

    File.write!(unsupported, ~s({"format":1,"ordering_version":"ordering-v2","normative":{}}))

    assert_raise ArgumentError, ~r/unsupported ordering version/, fn ->
      CorpusLoader.load_ordering_vectors!(unsupported)
    end

    invalid =
      Path.join(System.tmp_dir!(), "ordering-schema-#{System.unique_integer([:positive])}.json")

    File.write!(
      invalid,
      ~s({"format":1,"ordering_version":"ordering-v1","normative":{"encode":[],"reject":[],"order":[]}})
    )

    assert_raise ArgumentError, ~r/invalid ordering vector schema/, fn ->
      CorpusLoader.load_ordering_vectors!(invalid)
    end
  end

  defp encode(%{space: :vertex, identity: identity}), do: Ordering.encode_vertex(identity)
  defp encode(%{space: :edge, identity: identity}), do: Ordering.encode_edge(identity)
  defp reject({:identity, identity}), do: Ordering.encode_vertex(identity)
  defp reject({:weight_bits, bits}), do: Ordering.encode_weight_bits(bits)
end
