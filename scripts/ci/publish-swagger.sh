#!/usr/bin/env bash
# Publishes docs/api/openapi.yaml to SwaggerHub as <owner>/<name>/<info.version>.
#
#   SWAGGERHUB_API_KEY=... scripts/ci/publish-swagger.sh [--dry-run] [--version 1.2.0]
#
# Env: SWAGGERHUB_OWNER (default redbonzai), SWAGGERHUB_API_NAME (default lead-engine).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
SPEC="docs/api/openapi.yaml"
OWNER="${SWAGGERHUB_OWNER:-redbonzai}"; NAME="${SWAGGERHUB_API_NAME:-lead-engine}"
DRY_RUN=false; VERSION=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --version) VERSION="${2:-}"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ -z "$VERSION" ]] && VERSION="$(grep -m1 -E '^  version:' "$SPEC" | sed -E 's/.*version:[[:space:]]*//; s/["'"'"' ]//g')"
[[ -z "$VERSION" ]] && { echo "Could not read info.version from $SPEC" >&2; exit 1; }
API_PATH="${OWNER}/${NAME}/${VERSION}"
npx --yes @redocly/cli lint "$SPEC" >/dev/null
if [[ "$DRY_RUN" == "true" ]]; then echo "[dry-run] would publish $SPEC to https://app.swaggerhub.com/apis/${API_PATH}"; exit 0; fi
: "${SWAGGERHUB_API_KEY:?SWAGGERHUB_API_KEY is not set}"
if npx --yes swaggerhub-cli api:get "$API_PATH" >/dev/null 2>&1; then
  npx --yes swaggerhub-cli api:update "$API_PATH" --published=unpublish
  npx --yes swaggerhub-cli api:update "$API_PATH" -f "$SPEC"
else
  npx --yes swaggerhub-cli api:create "$API_PATH" -f "$SPEC"
fi
npx --yes swaggerhub-cli api:update "$API_PATH" --published=publish --setdefault
echo "Published https://app.swaggerhub.com/apis/${API_PATH}"
