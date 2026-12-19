# Scalability Standard

Lead Engine runs as one API service and one worker service today. Every change must keep it correct when either runs as several replicas, and keep its cost and load bounded as the data grows from thousands to millions of rows. Reviewed in the Definition of Done ([`AGENTS.md`](../../../../AGENTS.md#definition-of-done)).

## Processes

- **API**: serves the admin app and public links. Fast, short requests only; never crawls, never calls a paid provider in a loop.
- **Worker**: everything slow or external, from BullMQ queues, with per-queue concurrency.
- Both are **stateless**. Anything that must be shared across replicas (locks, counters, schedules, caches that affect correctness) lives in Postgres or Redis. In-process caches are allowed only as an optimisation with a short lifetime.

## Request budget

- An HTTP request touches at most one page of rows and makes no outside call that can be slow or cost money. Target p95 under 300 ms for reads.
- Work bigger than that is queued and the request returns at once with something to follow (a run id, a count queued). Example: hiring-contact lookups and search runs; draft generation moves to a job in Task 5.5 (see Known gaps).

## Queues and jobs

- One queue per kind of work; names in `<context>.tokens.ts`; processors only in `<Context>WorkerModule`.
- Every job is **idempotent**: running it twice has the same effect as once (unique constraints, upserts, "already done" checks by id). BullMQ `jobId`s dedupe work that must not be queued twice.
- Retries: bounded attempts with exponential backoff; the last error is recorded where an admin can see it. Rate-limit responses (429) back off and retry; a permanent error (4xx) fails fast.
- Concurrency is set per queue and, for outside services, below the provider's limit.
- Repeatable (cron) jobs are registered idempotently and only when `discovery.schedules_enabled` allows them.

## Events

- Cross-context handoffs go through the outbox: written in the same transaction as the change, claimed with `FOR UPDATE SKIP LOCKED` so several relays never publish one row twice, consumed by handlers that are idempotent by event id.
- Handlers do one small thing and enqueue anything big.

## Database

- Every list endpoint is paginated (`toPagination`, page size ≤ 100). Every repository method that could return many rows takes a limit or a page.
- Bulk work is batched (hundreds of rows per statement or transaction), never one query per row in a loop over an unbounded set.
- Avoid N+1: load related rows with `in` queries or `include`, or aggregate with `groupBy`.
- Every column used to filter, join or sort in a list has an index; unique business keys have a unique index (it is also the concurrency guard).
- Concurrent writers to the same aggregate are serialised with `pg_advisory_xact_lock` (by a stable key, e.g. `company:<domain>`), `SELECT … FOR UPDATE`, or a unique constraint, never with read-then-write.
- Transactions are short and never wait on the network.
- Migrations are expand-then-contract: the running code must keep working after the migration is applied and before the new code starts (deploys apply migrations first).
- JSON columns hold snapshots and small lists, not data that needs querying.

## Outside services

- Every call has a timeout, bounded retries with backoff and jitter, and respects the provider's rate limit.
- Anything that costs money has a cap in `providers.yaml` checked **before** the call (search budgets, Apollo `credits_per_month`, Jooble per day, LLM monthly budget) and a ledger so spend is visible.
- Results that are expensive and stable are cached in the database with a lifetime (Apollo lookups: 30 days searches, 180 days reveals).
- Every adapter has a fake; CI and local development never depend on the real service.

## Sending email

- Pacing lives in the worker tick, not in queue concurrency: at most one email per mailbox per tick, inside the campaign's window, under the campaign and mailbox daily caps, `min_seconds_between_sends` apart. Raising throughput means changing those settings, not adding workers.
- A send job claims its draft with a conditional update (`approved → sending`); a retry looks for our Message-ID in the mailbox before sending again. Failed attempts go back to `approved` and the next tick retries them, paced.
- Reading replies is incremental (Gmail history id per mailbox) and idempotent, so a run that fails halfway is simply read again.

## Crawling

- Per-host politeness (concurrency 1, minimum delay, robots.txt crawl-delay) is enforced in `core/fetch`. One crawl job per site, so a site is never crawled by two workers at once.
- Page and site caps (`max_pages_per_site`, `max_pages_per_directed_run`) bound every run; the next run continues.
- Page bodies go to object storage, not the database.

## Admin app

- Lists are paginated on the server; the app never downloads a whole table.
- TanStack Query caches by key and keeps the previous page while the next loads; mutations invalidate only the keys they affect.

## Observability

- JSON logs with a request id; no secrets or personal data in logs beyond what is needed to trace a job (ids, not emails, where possible).
- Each run, job and lookup records its status, counts, cost and last error so an admin can see what happened without reading logs.
- `/api/health` covers every dependency the process needs.

## Load used when sizing impact

Use these numbers when a finding claims something will break or slow down. Size the impact at current load **and** at the plan-for load.

| Metric | Now | Plan for |
| --- | --- | --- |
| Leads per week | 500–1,000 | 10× (10,000) |
| Onboarded projects | 1 (warehousejobs) | 10+ (one YAML each) |
| Regions | US, Americas, EU/UK (generic inboxes only) | same |
| Environments | local, CI, production (Railway/Vercel) | same |

Decision [0003](../../../architecture-decisions/0003-outbox-and-bullmq-for-domain-events.md) rejected Kafka/NATS as operational weight not justified at about 1k companies/week. A finding that asks for a new broker at 10× leads/week must say why BullMQ and the outbox no longer suffice, and propose a superseding decision rather than ignoring 0003.

## What to measure

These are the checks a scalability review records. Each finding cites a file and line, and sizes harm at current load and at 10×.

### Queries

- N+1: a loop that queries once per row.
- Unbounded `findMany` / `findAll` with no `take`, page or hard cap.
- List endpoints or repository methods that skip pagination (`toPagination`, page size ≤ 100).
- Filters, joins or sorts with no matching index in `prisma/schema.prisma`.
- A transaction that stays open across HTTP, Gmail, Apollo, crawl or LLM I/O.
- JSON columns used as queryable data rather than snapshots.

### Queues and jobs

- Concurrency, attempts, backoff and rate limits set explicitly per queue, and below each provider's limit.
- Idempotency: a retry or a second replica must not double-send, double-charge or double-create.
- Poison jobs: a permanent failure is recorded and does not retry forever; a malformed payload cannot crash the worker.
- Repeatable jobs claimed once per time slot across worker replicas (job id or a conditional database claim).
- Processors stay thin: one service call, no business rules.

### Fetch, memory, providers

- `PoliteFetchService` honors robots.txt and `Crawl-delay`, identifies `LeadEngineBot`, and caches robots decisions so 10× projects do not refetch the same host policy on every request.
- Per-domain caps still hold when several projects name the same employer.
- In-process caches are optimisations with a short lifetime; correctness never depends on them.
- No unbounded in-memory arrays of postings, pages or findings; work is batched.
- Serper, Apollo, Jooble and Gmail quotas and spend caps in `providers.yaml` still hold at 10× leads/week and 10+ projects. A paid call without a prior cap check is a finding ([anti-patterns: Unbounded Spend](./anti-patterns.md#unbounded-spend)).

## Known gaps

| Gap | Effect at scale | Fix | When |
| --- | --- | --- | --- |
| Throttler counters in process memory | Limits multiply with API replicas | Redis-backed throttler storage | Before a second API replica |
| Scalability assessment has not yet measured queries, queues or provider quotas against this page | Bottlenecks stay anecdotal | Record findings in `docs/agent/analysis/scalability/` | This assessment, phases 3–6 |
