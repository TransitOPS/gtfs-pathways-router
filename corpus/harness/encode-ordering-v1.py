#!/usr/bin/env python3
"""Independent, standard-library-only ordering-v1 encoder.

This file follows PORTING.md directly.  It intentionally neither imports nor invokes
the Elixir implementation: agreement is established by the vector consumer tests.
"""

import argparse
import json
import random
import struct
import sys
from pathlib import Path


VERSION = "ordering-v1"
STANDARD_KINDS = ("stop", "entrance", "pathway_node", "boarding_area")
EDGE_KINDS = ("pathway", "elevator_board", "elevator_hop", "elevator_alight")

# Language-neutral rejection codes shared with every port; vectors carry these, not prose.
ILL_FORMED_UNICODE = "ill_formed_unicode"
NON_FINITE_WEIGHT = "non_finite_weight"


class DescriptorError(ValueError):
    """A supplied descriptor is not a valid ordering-v1 identity."""

    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


def frame(field):
    if not isinstance(field, str):
        raise DescriptorError("field must be a JSON string")
    try:
        encoded = field.encode("utf-8")
    except UnicodeEncodeError as error:
        raise DescriptorError("field is not well-formed Unicode", ILL_FORMED_UNICODE) from error
    return encoded.replace(b"\x00", b"\x00\xff") + b"\x00"


def element_fields(element):
    if not isinstance(element, dict):
        raise DescriptorError("element must be an object")
    kind = element.get("kind")
    if kind in STANDARD_KINDS and set(element) == {"kind", "id"}:
        return [kind, element["id"]]
    # An edge endpoint may itself be an elevator-hop vertex, so element fields nest.
    if kind == "elevator_hop" and set(element) == {"kind", "element", "pathway_id"}:
        return [kind, *element_fields(element["element"]), element["pathway_id"]]
    raise DescriptorError("invalid element descriptor")


def vertex_fields(key):
    if not isinstance(key, dict) or key.get("space") != "v":
        raise DescriptorError("vertex descriptor must have space v")
    kind = key.get("kind")
    if kind in STANDARD_KINDS and set(key) == {"space", "kind", "id"}:
        return ["v", kind, key["id"]]
    if kind == "elevator_hop" and set(key) == {"space", "kind", "element", "pathway_id"}:
        return ["v", kind, *element_fields(key["element"]), key["pathway_id"]]
    raise DescriptorError("invalid vertex descriptor")


def identity_fields(key):
    if not isinstance(key, dict):
        raise DescriptorError("descriptor must be an object")
    if key.get("space") == "v":
        return vertex_fields(key)
    if key.get("space") != "e":
        raise DescriptorError("descriptor space must be v or e")

    kind = key.get("kind")
    if kind not in EDGE_KINDS:
        raise DescriptorError("invalid edge kind")
    required = {"space", "kind", "from", "to"}
    if kind == "pathway":
        required.add("pathway_id")
    if set(key) != required:
        raise DescriptorError("invalid edge descriptor")
    fields = ["e", kind, *element_fields(key["from"]), *element_fields(key["to"])]
    return fields + [key["pathway_id"]] if kind == "pathway" else fields


def encode(key):
    return b"".join(frame(field) for field in identity_fields(key))


def encode_weight_bits(raw):
    if not isinstance(raw, (bytes, bytearray)) or len(raw) != 8:
        raise DescriptorError("invalid IEEE-754 binary64")
    bits = int.from_bytes(raw, "big")
    if (bits >> 52) & 0x7FF == 0x7FF:
        raise DescriptorError("weight is NaN or infinite", NON_FINITE_WEIGHT)
    # Order-preserving transform: negatives invert fully, positives flip only the sign bit,
    # so unsigned byte order equals numeric order.
    bits ^= (1 << 64) - 1 if bits >> 63 else 1 << 63
    return bits.to_bytes(8, "big")


def encode_weight(weight):
    if isinstance(weight, bool) or not isinstance(weight, (int, float)):
        raise DescriptorError("weight must be a JSON number")
    if weight == 0:  # also catches -0.0, which canonicalizes to +0.0
        weight = 0.0
    return encode_weight_bits(struct.pack(">d", weight))


def ill_formed_field(spec):
    """Reproduce an identifier a port must reject, or raise if Python cannot hold it."""
    if not isinstance(spec, dict):
        raise DescriptorError("ill_formed spec must be an object")
    encoding = spec.get("encoding")
    if encoding == "utf16-code-units":
        # surrogatepass lets the lone surrogate into a str; utf-8 encoding must then fail.
        return bytes.fromhex(spec["units_hex"]).decode("utf-16-be", errors="surrogatepass")
    if encoding == "utf8-bytes":
        raw = bytes.fromhex(spec["bytes_hex"])
        try:
            raw.decode("utf-8")
        except UnicodeDecodeError as error:
            raise DescriptorError("field is not well-formed Unicode", ILL_FORMED_UNICODE) from error
        raise DescriptorError("vector claims ill-formed bytes that decode cleanly")
    raise DescriptorError(f"unknown ill-formed encoding: {encoding}")


def materialize(value):
    """Replace {"ill_formed": ...} placeholders with the values they stand for."""
    if isinstance(value, dict):
        if set(value) == {"ill_formed"}:
            return ill_formed_field(value["ill_formed"])
        return {key: materialize(item) for key, item in value.items()}
    return value


def generated_field(index, salt):
    variants = (
        f"id-{index}-{salt}",
        f"id:{index}:{salt}",
        f"P{index}",
        f"P{index}\x00{salt}",
        f"é-{index}-{salt}",
        f"🚇-{index}-{salt}",
        f"{index}-{salt}",
        "",
    )
    return variants[(index + salt) % len(variants)]


def generated_element(index, salt):
    return {
        "kind": STANDARD_KINDS[(index + salt) % len(STANDARD_KINDS)],
        "id": generated_field(index, salt),
    }


def generated_descriptor(index, rng):
    category = index % 9
    salt = rng.randrange(1, 1_000_000)
    if category < len(STANDARD_KINDS):
        return {
            "space": "v",
            "kind": STANDARD_KINDS[category],
            "id": generated_field(index, salt),
        }
    if category == 4:
        return {
            "space": "v",
            "kind": "elevator_hop",
            "element": generated_element(index, salt),
            "pathway_id": generated_field(index, salt + 1),
        }

    kind = EDGE_KINDS[category - 5]
    descriptor = {
        "space": "e",
        "kind": kind,
        "from": generated_element(index, salt),
        "to": generated_element(index + 1, salt + 1),
    }
    if kind == "pathway":
        descriptor["pathway_id"] = generated_field(index, salt + 2)
    return descriptor


def generate(seed=1, count=512):
    rng = random.Random(seed)
    cases = []
    for index in range(count):
        key = generated_descriptor(index, rng)
        cases.append(
            {
                "id": f"generated-{index:03d}",
                "key": key,
                "bytes_hex": encode(key).hex(),
            }
        )
    ascending = [case["id"] for case in sorted(cases, key=lambda case: bytes.fromhex(case["bytes_hex"]))]
    return {
        "generator": {"seed": seed, "count": count},
        "encode": cases,
        "order": [{"id": "ascending-generated", "ascending": ascending}],
    }


def load_document(path):
    try:
        with Path(path).open(encoding="utf-8") as source:
            return json.load(source)
    except OSError as error:
        raise DescriptorError(f"file error: {error}") from error
    except json.JSONDecodeError as error:
        raise DescriptorError(f"JSON parse error: {error.msg}") from error


def check_normative(document):
    """Verify the hand-authored block: encodings, rejections, orderings, and weights.

    The generated conformance block cannot cover this: its expectations come from this
    encoder, so it can only detect drift, never an authoring mistake.  These vectors are
    authored independently, so re-deriving every byte and re-sorting every order vector
    from those bytes is what catches a vector that contradicts itself.
    """
    normative = document.get("normative")
    if not isinstance(normative, dict):
        raise DescriptorError("normative schema error")
    for section in ("encode", "reject", "order", "weight_encode"):
        if not isinstance(normative.get(section), list):
            raise DescriptorError(f"normative schema error: {section}")

    problems = []
    encoded = {}

    for vector in normative["encode"]:
        try:
            actual = encode(materialize(vector["key"])).hex()
        except (DescriptorError, KeyError, ValueError) as error:
            problems.append(f"encode {vector.get('id')}: {error}")
            continue
        if actual != vector["bytes_hex"]:
            problems.append(
                f"encode {vector['id']}: expected {vector['bytes_hex']}, derived {actual}"
            )
        encoded[vector["id"]] = bytes.fromhex(actual)

    for vector in normative["reject"]:
        try:
            if "weight" in vector:
                encode_weight_bits(bytes.fromhex(vector["weight"]["non_finite_bits_hex"]))
            else:
                encode(materialize(vector["key"]))
        except DescriptorError as error:
            # .get throughout: a hand-edited vector missing a field must surface as a
            # structured problem, not an unhandled traceback.
            if error.code != vector.get("reason"):
                problems.append(
                    f"reject {vector.get('id')}: expected {vector.get('reason')}, "
                    f"raised {error.code}"
                )
            continue
        except (KeyError, ValueError) as error:
            problems.append(f"reject {vector.get('id')}: malformed vector: {error}")
            continue
        problems.append(f"reject {vector.get('id')}: accepted input that must be rejected")

    for vector in normative["order"]:
        ids = vector["ascending"]
        missing = [name for name in ids if name not in encoded]
        if missing:
            problems.append(f"order {vector['id']}: unknown ids {missing}")
            continue
        actual = sorted(ids, key=lambda name: encoded[name])
        if actual != ids:
            problems.append(
                f"order {vector['id']}: byte order is {actual}, vector claims {ids}"
            )

    for vector in normative["weight_encode"]:
        try:
            actual = encode_weight(vector["weight"]).hex()
        except (DescriptorError, KeyError) as error:
            problems.append(f"weight {vector.get('id')}: {error}")
            continue
        if actual != vector["bytes_hex"]:
            problems.append(
                f"weight {vector['id']}: expected {vector['bytes_hex']}, derived {actual}"
            )

    if problems:
        raise DescriptorError(
            "normative drift: independently derived values disagree with the vectors; "
            "check mode does not rewrite files\n  " + "\n  ".join(problems)
        )


def check(path):
    document = load_document(path)
    if not isinstance(document, dict):
        raise DescriptorError("vector document must be an object")
    # The Elixir loader requires format 1; accepting anything else here would report a
    # false green for a file that then fails to load.
    if document.get("format") != 1:
        raise DescriptorError("unsupported vector format")
    if document.get("ordering_version") != VERSION:
        raise DescriptorError("unsupported ordering version")
    check_normative(document)
    conformance = document.get("conformance")
    if not isinstance(conformance, dict):
        raise DescriptorError("conformance schema error")
    generator = conformance.get("generator")
    if not isinstance(generator, dict) or set(generator) != {"seed", "count"}:
        raise DescriptorError("conformance schema error")
    seed, count = generator["seed"], generator["count"]
    if not isinstance(seed, int) or not isinstance(count, int) or count < 1:
        raise DescriptorError("conformance schema error")
    expected = generate(seed, count)
    if conformance != expected:
        raise DescriptorError("conformance drift: regenerated data differs; check mode does not rewrite files")


def stdin_mode():
    for line_number, line in enumerate(sys.stdin, start=1):
        if not line.strip():
            continue
        try:
            descriptor = json.loads(line)
            print(json.dumps({"bytes_hex": encode(descriptor).hex()}, separators=(",", ":"), ensure_ascii=False))
        except (json.JSONDecodeError, DescriptorError) as error:
            print(f"line {line_number}: {error}", file=sys.stderr)
            return 2
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description="Independent ordering-v1 encoder")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--generate", action="store_true", help="print generated conformance JSON")
    mode.add_argument("--check", metavar="VECTORS", help="verify conformance without writing")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--count", type=int, default=512)
    args = parser.parse_args(argv)
    try:
        if args.check:
            check(args.check)
            return 0
        if args.generate:
            print(json.dumps(generate(args.seed, args.count), indent=2, ensure_ascii=False))
            return 0
        return stdin_mode()
    except DescriptorError as error:
        print(error, file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
