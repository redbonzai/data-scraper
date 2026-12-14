#!/usr/bin/env bash
# Phase 2 demo: every admin route needs a session; sign-in fails closed; contract and auth E2E pass.
set -euo pipefail
API="${API_URL:-http://localhost:3000}"
echo "== Health stays public"
curl -fsS "$API/api/health" | grep -q '"status"'
echo "== Admin routes need a session"
for p in /api/v1/me /api/v1/projects /api/v1/access-rules /api/v1/config/providers /api/v1/audit-log; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$API$p")
  [ "$code" = 401 ] || { echo "expected 401 for $p, got $code"; exit 1; }
done
echo "== Writes without the CSRF header are refused"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API/api/v1/auth/logout")
[ "$code" = 401 ] || [ "$code" = 403 ] || { echo "logout without session/CSRF returned $code"; exit 1; }
echo "== Sign-in start redirects (to Google, or to /sign-in?error=not_configured)"
curl -s -o /dev/null -w '%{redirect_url}\n' "$API/api/v1/auth/google/start?returnTo=/settings" | grep -Eq 'accounts.google.com|error=not_configured'
echo "== Auth, access rules, projects and contract (E2E)"
npm run -s test:e2e
echo "Phase 2 demo passed."
