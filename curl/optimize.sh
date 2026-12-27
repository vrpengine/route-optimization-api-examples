#!/usr/bin/env bash
# Solve one request and print the answer:  ./optimize.sh ../requests/time-windows.json
set -euo pipefail
API_URL="${DAYROUTE_API_URL:-https://solver.dayroute.app}"
API_KEY="${DAYROUTE_API_KEY:-dayroute-demo-public-key-v1}" # the public demo key
REQUEST="${1:?usage: ./optimize.sh request.json}"

# The key comes in through standard input (-H @-), so it does not show in the list of running processes.
# An invalid request answers HTTP 201 too: look for "error" in the answer before you read "routes".
curl --silent --show-error --fail-with-body -X POST "$API_URL/optimize" \
  -H 'Content-Type: application/json' -H @- --data-binary "@$REQUEST" <<< "api-key: $API_KEY"
echo
