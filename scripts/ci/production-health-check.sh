#!/usr/bin/env bash
# Production availability: the API health endpoint, the admin app, and the admin app's /api rewrite to the API.
#
#   API_URL=https://<railway-domain> APP_URL=https://<vercel-domain> scripts/ci/production-health-check.sh
#
# Either URL may be empty (that part is skipped). Retries: HEALTH_MAX_ATTEMPTS (3), HEALTH_RETRY_SECONDS (5).
set -euo pipefail
API_URL="${API_URL%/}"; APP_URL="${APP_URL%/}"
attempts="${HEALTH_MAX_ATTEMPTS:-3}"; delay="${HEALTH_RETRY_SECONDS:-5}"
failures=0

check() { # name url expect(json|html)
  local name="$1" url="$2" expect="$3" body code
  body="$(mktemp)"
  for i in $(seq 1 "$attempts"); do
    code="$(curl -sS -L -o "$body" -w '%{http_code}' --max-time 15 "$url" || true)"
    if [[ "$code" == "200" ]]; then
      if [[ "$expect" == "json" ]] && ! jq -e '.status == "ok"' "$body" >/dev/null 2>&1; then
        echo "::warning::${name}: HTTP 200 but status is not ok: $(head -c 300 "$body")"
      elif [[ "$expect" == "html" ]] && ! grep -qi '<div id="root"' "$body"; then
        echo "::warning::${name}: HTTP 200 but no app root in the page"
      else
        echo "OK   ${name} ${url}"; rm -f "$body"; return 0
      fi
    fi
    [[ "$i" -lt "$attempts" ]] && sleep "$delay"
  done
  echo "::error::FAIL ${name} ${url} (HTTP ${code})"; rm -f "$body"
  failures=$((failures + 1))
}

[[ -n "$API_URL" ]] && check "API health" "${API_URL}/api/health" json
if [[ -n "$APP_URL" ]]; then
  check "Admin app" "${APP_URL}/" html
  check "Admin app → API rewrite" "${APP_URL}/api/health" json
fi
exit "$failures"
