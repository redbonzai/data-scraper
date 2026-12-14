# Decision 0002: Prisma 7 over TypeORM

**Status:** Accepted · **Date:** 2026-12-11

## Context

warehousejobs, mechanic-dispatch and openclaw-pilot all use Prisma. The legacy code uses TypeORM.

## Decision

Use Prisma 7 with the `@prisma/adapter-pg` driver adapter and `prisma.config.ts`, matching warehousejobs.

## Consequences

Prisma types never leave a context's `infrastructure/` folder; repositories map rows to domain entities.

## Alternatives rejected

TypeORM (different idioms from the other repos); Drizzle (no precedent in the owner's repos).
