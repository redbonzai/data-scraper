#!/usr/bin/env bash
# Deploy gate: succeed only when the given workflow passed on this commit (waits while it is still running).
#
#   scripts/ci/require-green-ci.sh "API CI" [sha]
#
# Env: GH_TOKEN (required), ALLOW_RED_CI=true to deploy anyway (emergency), CI_WAIT_MINUTES (default 30).
set -euo pipefail
workflow="${1:?workflow name required}"
sha="${2:-${GITHUB_SHA:?}}"
wait_minutes="${CI_WAIT_MINUTES:-30}"
if [[ "${ALLOW_RED_CI:-false}" == "true" ]]; then
  echo "::warning::ALLOW_RED_CI=true: skipping the '${workflow}' check for ${sha}"
  exit 0
fi
deadline=$(( $(date +%s) + wait_minutes * 60 ))
while :; do
  run="$(gh run list --workflow "$workflow" --commit "$sha" --limit 1 --json status,conclusion,url --jq '.[0] // empty')"
  if [[ -z "$run" ]]; then
    echo "::error::No '${workflow}' run found for ${sha}. Run it (Actions → ${workflow} → Run workflow) or deploy a commit from main."
    exit 1
  fi
  status="$(jq -r .status <<<"$run")"; conclusion="$(jq -r .conclusion <<<"$run")"; url="$(jq -r .url <<<"$run")"
  if [[ "$status" == "completed" ]]; then
    if [[ "$conclusion" == "success" ]]; then echo "'${workflow}' is green for ${sha}: ${url}"; exit 0; fi
    echo "::error::'${workflow}' concluded '${conclusion}' for ${sha}: ${url}"
    exit 1
  fi
  if (( $(date +%s) > deadline )); then echo "::error::'${workflow}' still ${status} after ${wait_minutes} min: ${url}"; exit 1; fi
  echo "'${workflow}' is ${status}; waiting... (${url})"
  sleep 20
done
