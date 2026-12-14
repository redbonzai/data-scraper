# Decision 0003: Transactional outbox + BullMQ for domain events

**Status:** Accepted · **Date:** 2026-12-11

## Context

The search → crawl → extract → lead flow is asynchronous by nature. A crash between saving state and enqueueing work must not lose a lead.

## Decision

Every context writes its domain events to an `outbox_events` table in the same Prisma transaction as the state change. `OutboxRelay` (in `core/database`) publishes unpublished rows to the BullMQ `domain-events` queue and marks them published. Consumers are idempotent by event id (`processed_events`).

## Consequences

At-least-once delivery; handlers must be idempotent. One extra table and a relay loop. openclaw-pilot deferred events; Lead Engine needs them from Phase 1.

## Alternatives rejected

Direct service calls across contexts (couples contexts, no retry); enqueueing inside the transaction (lost or phantom jobs on rollback); Kafka/NATS (operational weight not justified at 1k companies/week).
