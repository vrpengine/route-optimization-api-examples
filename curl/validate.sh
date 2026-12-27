#!/usr/bin/env bash
# Check a request without solving it:  ./validate.sh ../requests/capacity.json
# An answer with neither "error" nor "validationErrors" means the request is valid.
set -euo pipefail
API_URL="${DAYROUTE_API_URL:-https://solver.dayroute.app}"
API_KEY="${DAYROUTE_API_KEY:-dayroute-demo-public-key-v1}" # the public demo key
REQUEST="${1:?usage: ./validate.sh request.json}"

# puts "solvingMode": "VALIDATE_ONLY" right after the first brace of the file
body="$(sed '1s/{/{"solvingMode": "VALIDATE_ONLY",/' "$REQUEST")"
curl --silent --show-error --fail-with-body -X POST "$API_URL/optimize" \
  -H 'Content-Type: application/json' -H @- --data-binary "$body" <<< "api-key: $API_KEY"
echo
