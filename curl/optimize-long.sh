#!/usr/bin/env bash
# Queue a request, wait for it and print the stored request with its result:  ./optimize-long.sh ../requests/capacity.json
set -euo pipefail
API_URL="${DAYROUTE_API_URL:-https://solver.dayroute.app}"
API_KEY="${DAYROUTE_API_KEY:-dayroute-demo-public-key-v1}" # the public demo key
REQUEST="${1:?usage: ./optimize-long.sh request.json}"

queued="$(curl --silent --show-error --fail-with-body -X POST "$API_URL/optimize-long" \
  -H 'Content-Type: application/json' -H @- --data-binary "@$REQUEST" <<< "api-key: $API_KEY")"
id="$(sed -n 's/.*"_id" *: *"\([^"]*\)".*/\1/p' <<< "$queued")"
echo "queued as $id" >&2

for _ in $(seq 100); do # at most 5 minutes
  sleep 3
  job="$(curl --silent --show-error --fail-with-body -H @- "$API_URL/v1/requests/$id" <<< "api-key: $API_KEY")"
  if ! grep -Eq '"status" *: *"processing"' <<< "$job"; then
    echo "$job" # "status" is success or error; the routes are in "jsonOutput"
    exit 0
  fi
done
echo "still running after 5 minutes: read $API_URL/v1/requests/$id later" >&2
exit 1
