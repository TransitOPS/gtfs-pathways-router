#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CORPUS_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PIN_FILE="$CORPUS_DIR/otp-pin.json"

die() { echo "capture: $*" >&2; exit 1; }

CASE_DIR="${1:?Usage: capture.sh <case-directory>}"
[ -d "$CASE_DIR" ] || die "case directory not found: $CASE_DIR"

PIN_COMMIT=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['commit'])" "$PIN_FILE")
PIN_SER_VER=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['serialization_version_id'])" "$PIN_FILE")
PIN_JAR=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['jar'])" "$PIN_FILE")

# --- Guard 1: Hand-computed refusal (before touching Java) ---
for qf in "$CASE_DIR"/*.json; do
  [ -f "$qf" ] || continue
  src=$(python3 -c "
import json, sys
q = json.load(open(sys.argv[1]))
exp = q.get('expected') or {}
print(exp.get('source', ''))
" "$qf")
  if [ "$src" = "hand-computed" ]; then
    die "refusing to overwrite hand-computed expectation in $(basename "$qf")"
  fi
done

# --- Guard 2: Provenance check ---
OTP_JAVA_HOME="${OTP_JAVA_HOME:?OTP_JAVA_HOME must be set}"
OTP_JAR_PATH="${OTP_JAR_PATH:?OTP_JAR_PATH must be set}"
JAVA="$OTP_JAVA_HOME/java"
[ -x "$JAVA" ] || die "java not found or not executable at $JAVA"
[ -f "$OTP_JAR_PATH" ] || die "OTP jar not found at $OTP_JAR_PATH"
[ "$(basename "$OTP_JAR_PATH")" = "$PIN_JAR" ] ||
  die "provenance check failed: jar name mismatch (expected $PIN_JAR)"

JAVA_VERSION_OUTPUT=$("$JAVA" -version 2>&1) || die "java runtime version check failed"
echo "$JAVA_VERSION_OUTPUT" | grep -Eq 'version "21([."]|$)' ||
  die "provenance check failed: Java 21 is required"

VERSION_OUTPUT=$("$JAVA" -jar "$OTP_JAR_PATH" --version 2>&1) || die "java --version failed"

if ! echo "$VERSION_OUTPUT" | grep -q "$PIN_COMMIT"; then
  die "provenance check failed: commit mismatch (expected $PIN_COMMIT)"
fi

if ! echo "$VERSION_OUTPUT" | grep -Eq "ser\\.ver\\.id:? $PIN_SER_VER"; then
  die "provenance check failed: serialization version mismatch (expected $PIN_SER_VER)"
fi

# --- Guard 3: Capture ---
BUILD_DIR=$(mktemp -d "${TMPDIR:-/tmp}/otp-capture-XXXXXX")
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$BUILD_DIR"
}
trap cleanup EXIT

PORT=$(( (RANDOM % 20000) + 40000 ))
GRAPHQL_URL="http://localhost:$PORT/otp/routers/default/index/graphql"

GTFS_DIR="$CASE_DIR/gtfs"
if [ -d "$GTFS_DIR" ]; then
  cp "$GTFS_DIR"/*.zip "$BUILD_DIR/" 2>/dev/null || true
  cp "$GTFS_DIR"/*.txt "$BUILD_DIR/" 2>/dev/null || true
fi
cp "$CORPUS_DIR/harness/build-config.json" "$BUILD_DIR/build-config.json"

"$JAVA" -jar "$OTP_JAR_PATH" --build --save --serve --port "$PORT" "$BUILD_DIR" &
SERVER_PID=$!

TIMEOUT=120
ELAPSED=0
while ! curl -sf --connect-timeout 1 --max-time 2 -X POST "$GRAPHQL_URL" \
  -H "Content-Type: application/json" \
  -d '{"query":"{ __typename }"}' >/dev/null 2>&1; do
  sleep 1
  ELAPSED=$((ELAPSED + 1))
  if [ "$ELAPSED" -ge "$TIMEOUT" ]; then
    die "OTP server did not become ready within ${TIMEOUT}s"
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    die "OTP server process exited prematurely"
  fi
done

RESULTS_TMP=$(mktemp "${TMPDIR:-/tmp}/capture-results-XXXXXX")
trap 'rm -f "$RESULTS_TMP"; cleanup' EXIT

for qf in "$CASE_DIR"/*.json; do
  [ -f "$qf" ] || continue
  src=$(python3 -c "
import json, sys
q = json.load(open(sys.argv[1]))
exp = q.get('expected') or {}
print(exp.get('source', ''))
" "$qf")
  [ "$src" = "otp-capture" ] || continue

  QUERY_ID=$(python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['id'])" "$qf")

  REQUEST=$(python3 -c "
import json, sys
q = json.load(open(sys.argv[1]))
r = q['request']
print(json.dumps(r))
" "$qf")

  FROM=$(echo "$REQUEST" | python3 -c "import json,sys; print(json.load(sys.stdin)['from'])")
  TO=$(echo "$REQUEST" | python3 -c "import json,sys; print(json.load(sys.stdin)['to'])")
  WHEELCHAIR=$(echo "$REQUEST" | python3 -c "import json,sys; print(str(json.load(sys.stdin).get('wheelchair', False)).lower())")

  GRAPHQL_QUERY="{
    plan(
      fromPlace: \"1:$FROM\",
      toPlace: \"1:$TO\",
      wheelchair: $WHEELCHAIR,
      transportModes: [{mode: WALK}],
      numItineraries: 1
    ) {
      itineraries {
        duration
        walkDistance
        generalizedCost
        legs {
          mode
          distance
          duration
          from { name lat lon }
          to { name lat lon }
          steps {
            relativeDirection
            streetName
            distance
          }
        }
      }
    }
  }"

  RESPONSE=$(curl -sf --connect-timeout 2 --max-time 30 -X POST "$GRAPHQL_URL" \
    -H "Content-Type: application/json" \
    -d "{\"query\": $(echo "$GRAPHQL_QUERY" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))')}") \
    || die "GraphQL query failed for $QUERY_ID"

  python3 -c "
import json, sys

response = json.loads(sys.argv[1])
query_file = sys.argv[2]
results_file = sys.argv[3]

q = json.load(open(query_file))
if response.get('errors'):
    print(f\"GraphQL errors for {q['id']}: {response['errors']}\", file=sys.stderr)
    sys.exit(1)

data = response.get('data', {}).get('plan', {})
itineraries = data.get('itineraries', [])

if itineraries:
    itin = itineraries[0]
    legs = itin.get('legs', [])
    steps = []
    for leg in legs:
        for step in leg.get('steps', []):
            steps.append({
                'relative_direction': step.get('relativeDirection', '').lower(),
                'street_name': step.get('streetName', ''),
                'distance_meters': step.get('distance', 0.0)
            })
    q['expected'] = {
        'source': 'otp-capture',
        'distance_tolerance_meters': 1.0,
        'itinerary': {
            'duration_seconds': itin.get('duration', 0),
            'distance_meters': itin.get('walkDistance', 0.0),
            'generalized_cost': itin.get('generalizedCost', 0),
            'steps': steps
        },
        'error': None
    }
else:
    q['expected'] = {
        'source': 'otp-capture',
        'distance_tolerance_meters': 0.0,
        'itinerary': None,
        'error': 'no_route'
    }

with open(results_file, 'a') as f:
    f.write(query_file + '\t' + json.dumps(q) + '\n')
" "$RESPONSE" "$qf" "$RESULTS_TMP" || die "failed to process response for $QUERY_ID"
done

# Atomic publication: rename only after all queries succeed
while IFS=$'\t' read -r target content; do
  tmp_out="${target}.tmp.$$"
  echo "$content" | python3 -c "import json,sys; print(json.dumps(json.load(sys.stdin), indent=2))" > "$tmp_out"
  mv "$tmp_out" "$target"
done < "$RESULTS_TMP"

rm -f "$RESULTS_TMP"
echo "capture: complete — all expectations published atomically"
