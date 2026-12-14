#!/bin/sh
set -eu

# ---------------------------------------------------------------------------
# 1. Prisma migrations (API only; the worker sets RUN_MIGRATIONS=false).
#    `prisma migrate deploy` takes an advisory lock, so concurrent starts are safe.
# ---------------------------------------------------------------------------
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "Applying Prisma migrations..."
  npx prisma migrate deploy
fi

# ---------------------------------------------------------------------------
# 2. Start the process (replaces this shell so signals reach Node directly)
# ---------------------------------------------------------------------------
echo "Starting: $*"
exec "$@"
