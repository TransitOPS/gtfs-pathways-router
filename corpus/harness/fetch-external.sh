#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CORPUS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

die() { echo "fetch-external: $*" >&2; exit 1; }

SOURCE_FILE="${1:?Usage: fetch-external.sh <source.json>}"
[ -f "$SOURCE_FILE" ] || die "source file not found: $SOURCE_FILE"

CACHE_DIR="${CORPUS_CACHE_DIR:-$CORPUS_DIR/.cache}"
mkdir -p "$CACHE_DIR"

URL=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['url'])" "$SOURCE_FILE")
EXPECTED_SHA=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['sha256'])" "$SOURCE_FILE")

BASENAME=$(basename "$URL" | sed 's/[?#].*//')
DOWNLOAD_PATH="$CACHE_DIR/$BASENAME"
TMP_DOWNLOAD="${DOWNLOAD_PATH}.tmp.$$"

cleanup() {
  rm -f "$TMP_DOWNLOAD"
}
trap cleanup EXIT

if [[ "$URL" == file://* ]]; then
  LOCAL_PATH="${URL#file://}"
  cp "$LOCAL_PATH" "$TMP_DOWNLOAD" || die "failed to copy from $LOCAL_PATH"
else
  curl -sfL --connect-timeout 10 --max-time 180 -o "$TMP_DOWNLOAD" "$URL" ||
    die "download failed: $URL"
fi

ACTUAL_SHA=$(shasum -a 256 "$TMP_DOWNLOAD" | awk '{print $1}')

if [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then
  rm -f "$TMP_DOWNLOAD"
  die "sha256 mismatch — publisher rotated the feed (expected $EXPECTED_SHA, got $ACTUAL_SHA)"
fi

MEMBER_CHECK=$(python3 -c "
import json, sys
s = json.load(open(sys.argv[1]))
members = s.get('member_sha256', {})
print(len(members))
" "$SOURCE_FILE")

if [ "$MEMBER_CHECK" -gt 0 ]; then
  EXTRACT_DIR="$CACHE_DIR/extract_$$"
  mkdir -p "$EXTRACT_DIR"
  unzip -qo "$TMP_DOWNLOAD" -d "$EXTRACT_DIR" 2>/dev/null || tar -xzf "$TMP_DOWNLOAD" -C "$EXTRACT_DIR" 2>/dev/null || die "failed to extract archive"

  python3 -c "
import json, hashlib, sys, os

source = json.load(open(sys.argv[1]))
members = source.get('member_sha256', {})
extract_dir = sys.argv[2]

for member, expected in members.items():
    path = os.path.join(extract_dir, member)
    if not os.path.exists(path):
        print(f'missing member: {member}', file=sys.stderr)
        sys.exit(1)
    actual = hashlib.sha256(open(path, 'rb').read()).hexdigest()
    if actual != expected:
        print(f'member sha256 mismatch for {member}: expected {expected}, got {actual}', file=sys.stderr)
        sys.exit(1)
" "$SOURCE_FILE" "$EXTRACT_DIR" || { rm -rf "$EXTRACT_DIR"; rm -f "$TMP_DOWNLOAD"; die "member sha256 mismatch — publisher rotated the feed"; }

  rm -rf "$EXTRACT_DIR"
fi

mv "$TMP_DOWNLOAD" "$DOWNLOAD_PATH"

CLOSURE_COUNT=$(python3 -c "
import json, sys
s = json.load(open(sys.argv[1]))
print(len(s.get('station_closure', [])))
" "$SOURCE_FILE")

if [ "$CLOSURE_COUNT" -gt 0 ]; then
  echo "fetch-external: station closure slicing requested ($CLOSURE_COUNT closures) — apply via corpus tooling"
fi

echo "fetch-external: verified and cached $BASENAME"
