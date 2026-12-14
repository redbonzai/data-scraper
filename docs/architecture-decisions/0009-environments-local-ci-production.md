# Decision 0009: Environments: local, CI, production

**Status:** Accepted · **Date:** 2026-12-11

## Context

The owner chose not to run a staging environment.

## Decision

Three environments: local (Docker Compose Postgres, Redis, MinIO), CI (GitHub Actions service containers), production (Railway: API, worker, Postgres, Redis; Vercel: web; Cloudflare R2). Production deploys from `main` after CI passes. Billed services are created only with the owner's explicit yes.

## Consequences

Releases go straight to production, so phase demos run locally and in CI, and risky changes ship behind config flags.

## Alternatives rejected

Staging environment (declined by the owner, 2026-12-11).
