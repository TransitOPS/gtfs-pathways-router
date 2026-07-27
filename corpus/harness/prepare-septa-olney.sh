#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CORPUS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_DIR="$(cd "$CORPUS_DIR/.." && pwd)"

die() { echo "prepare-septa-olney: $*" >&2; exit 1; }

TEMP_ROOT="${1:?Usage: prepare-septa-olney.sh <temporary-directory> [source.json]}"
SOURCE_FILE="${2:-$CORPUS_DIR/cases/external/olney/source.json}"

[ -d "$TEMP_ROOT" ] || die "temporary directory does not exist: $TEMP_ROOT"
[ -f "$SOURCE_FILE" ] || die "source file not found: $SOURCE_FILE"

RESOLVED_ROOT=$(python3 -c "import os,sys; print(os.path.realpath(sys.argv[1]))" "$TEMP_ROOT")
RESOLVED_REPO=$(python3 -c "import os,sys; print(os.path.realpath(sys.argv[1]))" "$REPO_DIR")

case "$RESOLVED_ROOT/" in
  "$RESOLVED_REPO/"*)
    die "destination must be outside the repository; use mktemp -d"
    ;;
esac

CASE_DIR="$RESOLVED_ROOT/olney"
[ ! -e "$CASE_DIR" ] || die "destination already exists: $CASE_DIR"

CACHE_DIR="$RESOLVED_ROOT/.cache"
CORPUS_CACHE_DIR="$CACHE_DIR" "$SCRIPT_DIR/fetch-external.sh" "$SOURCE_FILE"

URL=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['url'])" "$SOURCE_FILE")
BASENAME=$(basename "$URL" | sed 's/[?#].*//')
OUTER_ARCHIVE="$CACHE_DIR/$BASENAME"

python3 "$SCRIPT_DIR/slice-station.py" "$OUTER_ARCHIVE" "$SOURCE_FILE" "$CASE_DIR"

echo "prepare-septa-olney: ready at $CASE_DIR"
echo "prepare-septa-olney: no OSM data was downloaded"
