#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CORPUS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
EXTERNAL_DIR="$CORPUS_DIR/cases/external"

die() { echo "external-guard: $*" >&2; exit 1; }

MODE="${1:---staged}"

case "$MODE" in
  --staged)
    FILES=$(git diff --cached --name-only --diff-filter=ACM 2>/dev/null || true)
    ;;
  --dir)
    FILES=$(find "$EXTERNAL_DIR" -type f 2>/dev/null | sed "s|^$CORPUS_DIR/||" || true)
    ;;
  --files)
    shift
    FILES="$*"
    ;;
  *)
    die "usage: check-external-guard.sh [--staged|--dir|--files <paths...>]"
    ;;
esac

VIOLATIONS=""

for f in $FILES; do
  case "$f" in
    corpus/cases/external/*)
      case "$f" in
        *.txt|*.zip|*.csv|*.pbf|*.osm|*.osm.gz)
          VIOLATIONS="$VIOLATIONS\n  $f"
          ;;
      esac
      ;;
  esac
done

if [ -n "$VIOLATIONS" ]; then
  printf "external-guard: rejected feed bytes under corpus/cases/external/:"
  printf "$VIOLATIONS\n"
  printf "\nCommit source.json and query files only. Publisher bytes belong in a temporary directory.\n"
  exit 1
fi

exit 0
