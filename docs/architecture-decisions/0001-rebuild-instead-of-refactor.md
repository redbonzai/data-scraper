# Decision 0001: Rebuild instead of refactor

**Status:** Accepted · **Date:** 2026-12-11

## Context

The original data-scraper is a proof of concept: one 4-column table, one-page extraction, two retired or retiring search APIs, TypeORM, Kubernetes/Terraform/New Relic config, almost no tests.

## Decision

Rebuild Lead Engine in the same repository on the warehousejobs stack. Move the old code to `legacy/` (reference only, never imported); the owner tags `legacy-v0` in git.

## Consequences

Shared conventions across the owner's repos; nothing in the old schema needs migrating (no production data). The old Puppeteer launch flags are the only code worth reusing.

## Alternatives rejected

Incremental refactor of the TypeORM app (would keep the wrong data model and ORM); a new repository (loses history and the GitHub remote).
