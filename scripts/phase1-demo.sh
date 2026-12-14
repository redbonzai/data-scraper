#!/usr/bin/env bash
# Phase 1 demo: the stack starts, health is green, boundaries and contract hold.
set -euo pipefail
API="${API_URL:-http://localhost:3000}"
echo "== Health"
curl -fsS "$API/api/health" | tee /dev/stderr | grep -q '"status":"ok"'
echo; echo "== Unknown routes use the contract's error shape"
curl -sS "$API/api/v1/does-not-exist" | grep -q '"code":"NOT_FOUND"'
echo "== Boundaries, contract, config"
npm run -s depcruise
npm run -s api:validate
npm run -s config:check
echo "Phase 1 demo passed."
