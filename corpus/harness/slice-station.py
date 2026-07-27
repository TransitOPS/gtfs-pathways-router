#!/usr/bin/env python3
"""Create a temporary, pathways-only station closure from a verified GTFS archive."""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import shutil
import sys
import zipfile
from pathlib import Path


def die(message: str) -> None:
    raise SystemExit(f"slice-station: {message}")


def read_csv(archive: zipfile.ZipFile, name: str) -> tuple[list[str], list[dict[str, str]]]:
    try:
        payload = archive.read(name)
    except KeyError:
        die(f"GTFS member is missing {name}")

    stream = io.StringIO(payload.decode("utf-8-sig"), newline="")
    reader = csv.DictReader(stream)

    if reader.fieldnames is None:
        die(f"{name} has no CSV header")

    return reader.fieldnames, list(reader)


def write_csv(path: Path, fieldnames: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(
            stream,
            fieldnames=fieldnames,
            extrasaction="ignore",
            lineterminator="\n",
        )
        writer.writeheader()
        writer.writerows(rows)


def station_closure(
    stops: list[dict[str, str]],
    pathways: list[dict[str, str]],
    roots: set[str],
) -> set[str]:
    stop_ids = {row.get("stop_id", "") for row in stops}
    missing_roots = sorted(roots - stop_ids)

    if missing_roots:
        die(f"station closure roots are absent from stops.txt: {', '.join(missing_roots)}")

    included = set(roots)

    while True:
        before = len(included)

        for stop in stops:
            stop_id = stop.get("stop_id", "")
            parent_id = stop.get("parent_station", "")

            if stop_id in included and parent_id:
                included.add(parent_id)

            if parent_id in included:
                included.add(stop_id)

        for pathway in pathways:
            from_id = pathway.get("from_stop_id", "")
            to_id = pathway.get("to_stop_id", "")

            if from_id in included or to_id in included:
                included.update((from_id, to_id))

        if len(included) == before:
            break

    missing_endpoints = sorted(included - stop_ids)

    if missing_endpoints:
        die(f"pathways reference stops absent from stops.txt: {', '.join(missing_endpoints)}")

    return included


def load_source(path: Path) -> dict[str, object]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        die(f"cannot read source metadata {path}: {error}")


def archive_sha256(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("outer_archive", type=Path)
    parser.add_argument("source_json", type=Path)
    parser.add_argument("output_dir", type=Path)
    args = parser.parse_args()

    source = load_source(args.source_json)
    member = source.get("member")
    roots = source.get("station_closure")
    member_hashes = source.get("member_sha256")

    if not isinstance(member, str) or not member:
        die("source.json must define a non-empty member")

    if not isinstance(roots, list) or not roots or not all(isinstance(root, str) for root in roots):
        die("source.json must define at least one string station_closure root")

    if not isinstance(member_hashes, dict) or not isinstance(member_hashes.get(member), str):
        die(f"source.json must define member_sha256.{member}")

    if args.output_dir.exists():
        die(f"output directory already exists: {args.output_dir}")

    try:
        with zipfile.ZipFile(args.outer_archive) as outer:
            inner_payload = outer.read(member)
    except (OSError, KeyError, zipfile.BadZipFile) as error:
        die(f"cannot read {member} from {args.outer_archive}: {error}")

    actual_member_hash = archive_sha256(inner_payload)
    expected_member_hash = member_hashes[member]

    if actual_member_hash != expected_member_hash:
        die(
            f"member sha256 mismatch for {member}: "
            f"expected {expected_member_hash}, got {actual_member_hash}"
        )

    try:
        with zipfile.ZipFile(io.BytesIO(inner_payload)) as gtfs:
            stop_fields, stops = read_csv(gtfs, "stops.txt")
            pathway_fields, pathways = read_csv(gtfs, "pathways.txt")
            level_fields, levels = read_csv(gtfs, "levels.txt")
    except zipfile.BadZipFile as error:
        die(f"{member} is not a ZIP archive: {error}")

    included = station_closure(stops, pathways, set(roots))
    selected_stops = [row for row in stops if row.get("stop_id", "") in included]
    selected_pathways = [
        row
        for row in pathways
        if row.get("from_stop_id", "") in included and row.get("to_stop_id", "") in included
    ]
    level_ids = {row.get("level_id", "") for row in selected_stops}
    level_ids.discard("")
    selected_levels = [row for row in levels if row.get("level_id", "") in level_ids]

    expected_slice = source.get("expected_slice", {})

    if expected_slice:
        if not isinstance(expected_slice, dict):
            die("expected_slice must be an object")

        actual_counts = {
            "stops": len(selected_stops),
            "pathways": len(selected_pathways),
            "levels": len(selected_levels),
        }

        for key, actual in actual_counts.items():
            expected = expected_slice.get(key)
            if expected is not None and expected != actual:
                die(f"slice count mismatch for {key}: expected {expected}, got {actual}")

    feed_dir = args.output_dir / "feed"
    gtfs_dir = args.output_dir / "gtfs"
    feed_dir.mkdir(parents=True)
    gtfs_dir.mkdir()

    try:
        write_csv(feed_dir / "stops.txt", stop_fields, selected_stops)
        write_csv(feed_dir / "pathways.txt", pathway_fields, selected_pathways)
        write_csv(feed_dir / "levels.txt", level_fields, selected_levels)

        with (gtfs_dir / "gtfs.zip").open("wb") as stream:
            stream.write(inner_payload)

        manifest = {
            "version": 1,
            "publisher": source.get("publisher"),
            "release_version": source.get("release_version"),
            "source_url": source.get("url"),
            "outer_sha256": source.get("sha256"),
            "member": member,
            "member_sha256": actual_member_hash,
            "station_closure": roots,
            "counts": {
                "stops": len(selected_stops),
                "pathways": len(selected_pathways),
                "levels": len(selected_levels),
            },
            "osm_downloaded": False,
        }
        (args.output_dir / "manifest.json").write_text(
            json.dumps(manifest, indent=2) + "\n",
            encoding="utf-8",
        )
    except BaseException:
        shutil.rmtree(args.output_dir, ignore_errors=True)
        raise

    print(
        "slice-station: wrote "
        f"{len(selected_stops)} stops, {len(selected_pathways)} pathways, "
        f"and {len(selected_levels)} levels to {args.output_dir}"
    )


if __name__ == "__main__":
    main()
