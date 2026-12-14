#!/usr/bin/env bash
# Polls a URL until it answers HTTP 200 (post-deploy smoke check).
#
#   scripts/ci/wait-for-url.sh https://api.example.com/api/health [attempts=30] [seconds=10]
set -euo pipefail
url="${1:?url required}"; attempts="${2:-30}"; delay="${3:-10}"
body="$(mktemp)"; trap 'rm -f "$body"' EXIT
for i in $(seq 1 "$attempts"); do
  code="$(curl -sS -o "$body" -w '%{http_code}' --max-time 15 "$url" || true)"
  if [[ "$code" == "200" ]]; then echo "OK ${url} (attempt ${i})"; head -c 600 "$body"; echo; exit 0; fi
  echo "Attempt ${i}/${attempts}: HTTP ${code} from ${url}"
  sleep "$delay"
done
echo "::error::${url} did not answer HTTP 200 after ${attempts} attempts"
head -c 600 "$body" || true
exit 1
