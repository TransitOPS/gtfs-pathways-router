#!/usr/bin/env python3
"""Independent, standard-library-only ordering-v1 encoder.

This file follows PORTING.md directly.  It intentionally neither imports nor invokes
the Elixir implementation: agreement is established by the vector consumer tests.
"""

import argparse
import json
import random
import sys
from pathlib import Path


VERSION = "ordering-v1"
STANDARD_KINDS = ("stop", "entrance", "pathway_node", "boarding_area")
EDGE_KINDS = ("pathway", "elevator_board", "elevator_hop", "elevator_alight")


class DescriptorError(ValueError):
    """A supplied descriptor is not a valid ordering-v1 identity."""


def frame(field):
    if not isinstance(field, str):
        raise DescriptorError("field must be a JSON string")
    try:
        encoded = field.encode("utf-8")
    except UnicodeEncodeError as error:
        raise DescriptorError("field is not well-formed Unicode") from error
    return encoded.replace(b"\x00", b"\x00\xff") + b"\x00"


def element_fields(element):
    if not isinstance(element, dict) or set(element) != {"kind", "id"}:
        raise DescriptorError("element must contain exactly kind and id")
    kind = element["kind"]
    if kind not in STANDARD_KINDS:
        raise DescriptorError("element kind must be a standard vertex kind")
    return [kind, element["id"]]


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


def check(path):
    document = load_document(path)
    if not isinstance(document, dict) or document.get("ordering_version") != VERSION:
        raise DescriptorError("unsupported ordering version")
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
