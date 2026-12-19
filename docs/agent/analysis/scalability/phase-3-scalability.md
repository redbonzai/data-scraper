# Phase 3 — Scalability bottlenecks

**Date:** 2026-12-19  
**Agent:** A3 Scalability & Performance, six read-only passes (G1–G6)  
**Raw notes:** [`raw/A3-G1.md`](./raw/A3-G1.md) … [`raw/A3-G6.md`](./raw/A3-G6.md)  
**Standards:** [`scalability.md`](../../standards/common/scalability.md)  
**Prior reports:** [`phase-1-discovery.md`](./phase-1-discovery.md), [`phase-2-design.md`](./phase-2-design.md)

This phase measures queries, queues, fetch politeness, in-process state, and provider quotas. It does not refactor. Every finding stays `Verified: Suspected` until Phase 5. High claims below were re-read in source by the orchestrator; races were not reproduced.

Load: 500–1,000 leads/week and 1 project now; 10,000 leads/week and 10+ projects later. The standard also requires correctness when the API or the worker runs as several replicas.

Decision 0003 still applies. No finding asks for Kafka or NATS. BullMQ plus the outbox can carry 10× event volume if handlers stay small and the relay does not hold row locks across Redis.

---

## What is in good shape

- Outbox writes use `createMany` in the caller’s transaction. Claim uses `FOR UPDATE SKIP LOCKED`. Publish uses `jobId = event.id`.
- Page fetch, job APIs, Apollo, Gmail, and Claude set timeouts. Search adapters accept an `AbortSignal`; the executor never passes one (finding P3-A3-004).
- Crawl is one job per site (`jobId: crawl-${siteId}`). `max_pages_per_site` 6, `max_pages_per_directed_run` 200, Jooble `max_requests_per_run` 20, search `max_queries_per_run` 2000.
- Fresh posting selection uses `jobWindow` / `freshWhere`. Job, company, contact, search-run, and site **admin** lists paginate.
- Company-jobs and hiring-contact **queue** paths set job ids, attempts, and backoff. Processors stay thin.
- Outreach never opens a Prisma transaction around Gmail. Send claims `approved → sending`. Unique `(campaignId, contactEmail)` plus `skipDuplicates` stops duplicate drafts. Summary claims the day in the database before Gmail.
- Outreach ticks use `upsertJobScheduler`. Decision 0016 pacing is the tick, not queue concurrency.
- LLM budget and Apollo `credits_per_month` are checked before the paid call. Company-jobs Apollo still requires estimate and `confirmCredits` (Decision 0018).
- `pipeline`, `reporting`, and `data-exchange` issue no queries.
- Project config version lists are paginated. Worker skips YAML boot load and reads stored rows.

---

## Quota and throughput sketch

| Surface | Now | 10× / 10+ projects |
| --- | --- | --- |
| Search | Nightly profile 6 × 100 = 600 calls; ~$1.20/full run; `$50` Serper cap holds with `freshness_days: 7`. Schedules off. | 10 similar nightly profiles ≈ `$48`/month with freshness, at the `$50` cap. Run cap 2,000 × 10 projects blows the month if freshness is 0. |
| Jooble | 3 sources, 100 requests/day. Fits if each source runs once. | Daily cap holds spend. Later sources that day stop at `stopped_budget`. Surveys are uncounted. |
| Apollo | `credits_per_month: 2000`. 500–1,000 leads/week ≈ 2,000–4,000 companies/month if most need a reveal. | Cap covers ~5% of companies at 1 credit each. Cache helps repeats, not new companies. |
| Gmail | Cap 400/day and 60 s gap per mailbox. Campaign default 25/day usually binds first. Sending is off (`gmail.enabled: false`). | Cap still holds per mailbox. 10,000 leads/week needs more mailboxes, not more workers. |
| Crawl | 4 sites, 6 pages, 2 s/host. One worker owns `HostScheduler`. | Unique domains still one `Site`. A second worker does not share the host clock. |
| Domain events | ~6k `PAGE_FETCHED`/week. Serial extract hidden behind crawl delay. | ~60k page events/week. Concurrency 1 plus inline extract is the pipeline neck. |
| LLM | Outreach paragraphs only; `$50`/month; draft concurrency 2. | 10+ projects share `$50`. Serial Claude on generate can exceed the 30 min stuck window. |

---

## Findings

### P3-A3-001

| Field | Content |
| --- | --- |
| ID | P3-A3-001 |
| Severity | High |
| Category | In-process politeness |
| Location | `src/core/fetch/host-scheduler.ts:3-6`; `src/core/fetch/polite-fetch.service.ts:66,74-76,97,192-236`; `src/domains/crawling/services/sites.service.ts:48-49`; `config/providers.yaml:80-81` |
| Evidence | `HostScheduler.state` is a process `Map`. Comment: “In-process only; the crawler (Phase 3) runs one worker per queue partition.” Robots decisions live in `robotsCache` for 24h, also per process. Crawl `jobId: crawl-${siteId}` stops two crawls of the **same site**. Company-jobs (`concurrency: 2`), directed searches (`concurrency: 2`), and surveys also call `PoliteFetchService`. Config requires `per_domain_concurrency: 1` and `min_delay_ms: 2000`. |
| Rule broken | `scalability.md` Processes (shared locks in Postgres/Redis); Crawling; Decision 0005 |
| Impact | **Now:** one worker. Same-process queues share one scheduler, so one host still sees concurrency 1. **10× / several workers:** each replica has its own clock. Two workers can send 2 concurrent requests to the same host and ignore the other’s 2 s / `Crawl-delay` gap. A second API replica that fetches also has its own robots cache. Decision 0005 no longer holds across replicas. |
| Fix | Redis (or Postgres) per-host lease: concurrency 1, next-allowed timestamp, `max(min_delay_ms, crawlDelay)`. Share the 24h robots cache. Process-local maps may stay as a short L1 after the shared lease. |
| Effort | M |
| Verified | Suspected |

### P3-A3-002

| Field | Content |
| --- | --- |
| ID | P3-A3-002 |
| Severity | High |
| Category | Transaction across Redis |
| Location | `src/core/database/outbox-relay.service.ts:47-85`; `src/core/database/prisma.service.ts:11-13`; Prisma client runtime default `timeout ?= 5000`, `maxWait ?= 2000` |
| Evidence | `publishBatch` opens `$transaction`, `SELECT … FOR UPDATE SKIP LOCKED` up to 100 rows, then for each row `await this.queue.add(...)` and `outboxEvent.update`. `PrismaService` sets no custom transaction timeout. |
| Rule broken | `scalability.md` Database (transactions never wait on the network) |
| Impact | **Now:** bursts of hundreds after a crawl. 100 Redis adds usually finish under 5 s. A Redis stall holds row locks and a pool connection until timeout; the batch rolls back; jobs may already exist (`jobId` dedupes). **10×:** drain loop runs many 100-row batches. 50 ms Redis RTT × 100 ≈ 5 s, at the default timeout. Relays on several workers skip locked rows, so a slow Redis serialises publish. Crawl → extract → lead delays by seconds to minutes. |
| Fix | Claim rows in a short transaction, commit, then `queue.add`, then mark `published_at`. Reclaim stale claims. Keep `jobId` = event id. |
| Effort | M |
| Verified | Suspected |

### P3-A3-003

| Field | Content |
| --- | --- |
| ID | P3-A3-003 |
| Severity | High |
| Category | Queue concurrency / heavy handlers |
| Location | `src/core/database/domain-event.processor.ts:7-16`; `src/domains/extraction/services/page-extractions.handler.ts:11-23`; `src/domains/leads/services/leads.handlers.ts:12-15` |
| Evidence | `@Processor(DOMAIN_EVENTS_QUEUE)` sets no concurrency (BullMQ default 1). `PAGE_FETCHED` calls `extractPage` (storage `getText` + parse, HTML up to 5 MB). `FINDINGS_EXTRACTED` calls `rebuildFromSite`. Handlers run to completion inside `dispatch`. |
| Rule broken | `scalability.md` Events (handlers do one small thing and enqueue anything big); Queues (concurrency set explicitly) |
| Impact | **Now:** ~6k `PAGE_FETCHED`/week. Serial extract is hidden behind crawl delay. One worker keeps up. **10×:** ~60k page events/week. At ~1 s each, ~17 hours/week of serial event work on one worker. A search burst queues thousands of page events; `SITE_CRAWLED` and lead rebuild wait behind extraction. Raising worker replicas without raising this concurrency leaves the event queue as the neck. |
| Fix | Set domain-event concurrency explicitly, below DB/R2 limits. Heavy handlers enqueue extraction/rebuild jobs and return. Keep dispatcher idempotency by event id. |
| Effort | M |
| Verified | Suspected |

### P3-A3-004

| Field | Content |
| --- | --- |
| ID | P3-A3-004 |
| Severity | High |
| Category | Outside services / timeout |
| Location | `src/domains/discovery/services/search-run-executor.service.ts:205`; `src/domains/discovery/adapters/search-provider.port.ts:27,46-54`; `src/domains/discovery/adapters/serper.adapter.ts:26-37`; `src/domains/discovery/services/search-runs.processor.ts:16` |
| Evidence | Phase 2 leftover. Executor calls `provider.search(req)` with no second argument. Adapters attach `signal` only when it is passed. `requestJson` forwards `init` only. Node `fetch` has no default timeout. Job APIs use `AbortSignal.timeout(30_000)`; polite fetch uses `page_timeout_ms`. Search queue concurrency is 2. |
| Rule broken | `scalability.md` Outside services: every call has a timeout |
| Impact | **Now:** one hung Serper TCP connection occupies 1 of 2 search slots until the platform drops it. A second hung call stalls every search run. **10×:** 10+ profiles still share 2 slots per worker. A vendor hang is a queue-wide outage. |
| Fix | Pass `AbortSignal.timeout(...)` (or a `providers.yaml` `timeout_ms`) into every `search()`, including fallbacks and the fake. Treat abort as retryable `SearchProviderError`. |
| Effort | S |
| Verified | Suspected |

### P3-A3-005

| Field | Content |
| --- | --- |
| ID | P3-A3-005 |
| Severity | High |
| Category | In-process QPS |
| Location | `src/domains/discovery/services/search-run-executor.service.ts:45,228-232`; `src/domains/discovery/adapters/search-provider.registry.ts:51`; `config/providers.yaml:10-12`; `src/domains/discovery/services/search-runs.processor.ts:16` |
| Evidence | `nextCallAt` is a process `Map`. `throttle` reads, maybe sleeps, then writes with no mutex. Search concurrency is 2, so two jobs on one replica can both observe `next = 0` and fire together. `minIntervalMs = ceil(1000 / max_qps)`: Serper 200 ms, Brave 1000 ms. Decision 0008 requires the per-second limit from `providers.yaml`. |
| Rule broken | `scalability.md` Processes: correctness-affecting rate limits live in Postgres or Redis |
| Impact | **Now (1 worker):** Serper `max_qps` 5 still has headroom if calls last >200 ms, but the race can emit 2 calls in the same millisecond. Brave is disabled; if enabled as fallback, concurrency 2 already exceeds `max_qps` 1. **10× / 2+ workers:** each replica paces at the full `max_qps`. Two workers ≈ 2× Serper QPS. Provider 429s become failures; 3 consecutive failures abort the run. |
| Fix | Pace in Redis, shared by every worker. Serialise `throttle` if it stays in-process for a single worker. |
| Effort | M |
| Verified | Suspected |

### P3-A3-006

| Field | Content |
| --- | --- |
| ID | P3-A3-006 |
| Severity | High |
| Category | Provider quota |
| Location | `config/providers.yaml:26`; `src/domains/discovery/services/directed-run-executor.service.ts:142-153`; `src/domains/discovery/infrastructure/prisma-directed-run.repository.ts:108-113`; `src/domains/discovery/services/source-survey.service.ts:89-95`; `src/domains/discovery/adapters/job-source.port.ts:40-43`; `config/projects/warehousejobs.yaml` (3 Jooble sources) |
| Evidence | Cap is `max_requests_per_day: 100`, `max_requests_per_run: 20`. `requestLimit` reads `apiRequestsSince(midnight)` then later increments per metered request. Directed concurrency is 2, so two Jooble runs can both observe the same `left`. Survey uses `maxRequests: 1` and never increments `apiRequests`. `apiRequestsSince` sums `directed_runs.apiRequests` where `createdAt >= since` with no `createdAt` index. `JobSourceError.retryable` defaults to `false`; a 429 fails the whole run. |
| Rule broken | `scalability.md` Outside services: quota cap checked before the call; 429 backs off and retries. Decision 0014 daily count across sources. |
| Impact | **Now:** 3 Jooble sources × up to 20 = 60, plus uncounted survey calls, fits in 100 if each source runs once per day. Two concurrent starts can overshoot. **10× sources / 10+ projects:** 30 Jooble sources × 20-run cap is 600 requested vs 100 allowed. The daily cap holds spend; later sources that day get `stopped_budget`. Concurrent workers widen the overshoot. |
| Fix | Claim Jooble quota in the database before the HTTP call. Count survey calls. Index `directed_runs(created_at)` or keep a daily ledger row. On 429, back off and leave the run resumable. |
| Effort | M |
| Verified | Suspected |

### P3-A3-007

| Field | Content |
| --- | --- |
| ID | P3-A3-007 |
| Severity | High |
| Category | Poison jobs |
| Location | `src/domains/discovery/services/search-run-executor.service.ts:72`; `src/domains/discovery/services/search-runs.processor.ts:26-27`; `src/domains/discovery/services/search-runs.service.ts:82-89,117-120`; `src/domains/discovery/services/directed-run-executor.service.ts:94,131-133`; `src/domains/discovery/services/directed-searches.processor.ts:57-58`; `src/domains/crawling/services/site-crawls.processor.ts:30-37` |
| Evidence | Search and directed executors call `markRunning` then can throw. Processors do not catch. Jobs use `attempts: 3`, `jobId` = run id, `removeOnFail: 1000`. After the last failure the run row can stay `queued`/`running`. `findActiveForProfile` / directed `findActive` then refuse a new start. `recoverUnfinished` re-`add`s the same `jobId`; a failed job still in Redis keeps that id. Crawl is different: processor catches, then `recordFailure`; `removeOnFail: true`. |
| Rule broken | `scalability.md` Poison jobs: permanent failure recorded; last error visible; resume must be able to re-queue |
| Impact | **Now:** a Prisma blip can leave the warehousejobs nightly profile (or a Jooble source) stuck `running`, blocking the next start. **10×:** more runs, more stuck active rows. Schedules skip silently when `start` returns null. |
| Fix | On last attempt, mark the run `failed` with the error (same pattern as crawl). Use a new job id on recover, or `removeOnFail: true` for run jobs. |
| Effort | S |
| Verified | Suspected |

### P3-A3-008

| Field | Content |
| --- | --- |
| ID | P3-A3-008 |
| Severity | High |
| Category | Missing index |
| Location | `prisma/schema.prisma:470-473`; `src/domains/jobs/infrastructure/prisma-job-posting.repository.ts:16-25,90-132`; `src/domains/jobs/infrastructure/prisma-hiring-contact.repository.ts:45-57` |
| Evidence | `JobPosting` indexes: unique `(projectSlug, canonicalUrl)`, unique `(sourceId, externalId)`, `(projectSlug, postedOn)`, `(companyDomain, origin)`. Fresh lists filter `projectSlug` + `closedAt IS NULL` + `freshWhere` (OR of `postedOn` range **and** `firstSeenAt >= firstSeenSince` for undated / future-dated rows) and sort `postedOn DESC NULLS LAST, firstSeenAt DESC, id`. There is no index on `firstSeenAt` or `closedAt`. |
| Rule broken | `scalability.md` every filter/sort column has an index. CLAUDE.md: fresh jobs use `jobWindow` / `freshWhere`, which requires `firstSeenAt`. |
| Impact | **Now:** thousands of rows; Postgres can still scan. **10×:** hundreds of thousands of postings. The default Job postings page, company-jobs open list, and `enqueueFresh` sequential-scan the undated/`firstSeenAt` branch. Undated board jobs are first-class leads (Decision 0018 addendum). |
| Fix | Add indexes that match `freshWhere` + open list, e.g. `(projectSlug, closedAt, postedOn)` and `(projectSlug, closedAt, firstSeenAt)`. Confirm with `EXPLAIN` in Phase 5. |
| Effort | S |
| Verified | Suspected |

### P3-A3-009

| Field | Content |
| --- | --- |
| ID | P3-A3-009 |
| Severity | High |
| Category | Slow / paid work in HTTP |
| Location | `src/domains/jobs/controllers/job-postings.controller.ts:40-44`; `src/domains/jobs/services/hiring-contacts.service.ts:81`; `src/domains/jobs/controllers/company-jobs.controller.ts:47-54`; `src/domains/jobs/services/company-jobs.service.ts:146-151,312`; `src/domains/extraction/controllers/extraction.controller.ts:13-16`; `src/domains/extraction/controllers/backfill.controller.ts:10-18`; `src/domains/extraction/services/backfill.service.ts:38-83` |
| Evidence | `POST /job-postings/:id/hiring-contact` runs `resolve(..., { force: true })` in the request (site lookup, Apollo searches, up to 2 reveals). `POST /company-jobs/apollo` calls Apollo then stores each kept job on the request. Decision 0018 requires estimate/confirm; it does not require the spend to stay on the request thread. `POST /sites/:id/extract` re-extracts every stored page on HTTP. `GET/POST /backfill` classifies every site (page of 100, then `pageSources` + `listBySite` per site) on the API. `POST /company-jobs/read-all` loops up to 5,000 `queue.add`s on HTTP. |
| Rule broken | `scalability.md` request budget: HTTP never calls a paid provider; work bigger than one page is queued |
| Impact | **Now:** one admin click can hold an API worker for tens of seconds and spend credits on the request path. Backfill already walks every site. **10×:** concurrent admin actions plus Apollo latency stall the API. A 1,000-job Apollo store is hundreds of posting writes on HTTP. `GET /backfill` loads every site into API memory. |
| Fix | Queue hiring-contact force-resolve and Apollo company-jobs after confirm; return 202 + id. Queue extract-site. Classify backfill in a worker or with SQL counts. Enqueue `read-all` from a worker. Keep estimate GET cheap. |
| Effort | M |
| Verified | Suspected |

### P3-A3-010

| Field | Content |
| --- | --- |
| ID | P3-A3-010 |
| Severity | High |
| Category | Provider quota |
| Location | `config/providers.yaml:31,36-41`; `src/domains/enrichment/services/enrichment.service.ts:174-179,301-307`; `src/domains/jobs/services/jobs.handlers.ts` (directed finds auto-enqueue resolve) |
| Evidence | Cap is 2,000 credits/month. A reveal costs 1 credit; up to 2 reveals per posting. People search is free. Directed finds auto-enqueue resolve. Company-jobs Apollo is 1–2 credits per company and shares the same cap. Cache: search 30 days, reveal 180 days. Cap is checked before the call (fail closed). No Apollo `max_qps` in `providers.yaml`. |
| Rule broken | `scalability.md` Serper/Apollo quotas still hold at 10× leads/week; the cap must still leave the product usable |
| Impact | **Now:** 500–1,000 leads/week ≈ 2,000–4,000 companies/month. If most need a reveal, later weeks stop at the cap and postings stay without an emailable contact. Admin “find jobs in Apollo” consumes the same 2,000. **10×:** 10,000 leads/week ≈ 40,000/month. The cap covers ~5% of companies at 1 credit each. |
| Fix | Size `credits_per_month` to planned companies, or keep the cap and show remaining credits vs queued lookups. Do not auto-reveal past a per-run budget. Add an Apollo QPS/concurrency limit. |
| Effort | M |
| Verified | Suspected |

### P3-A3-011

| Field | Content |
| --- | --- |
| ID | P3-A3-011 |
| Severity | High |
| Category | Spend race / double charge |
| Location | `src/domains/enrichment/services/enrichment.service.ts:188-234,291-322`; `src/domains/enrichment/infrastructure/prisma-enrichment-lookup.repository.ts:15-43`; `prisma/schema.prisma:828-844`; `src/domains/jobs/services/hiring-contacts.processor.ts:7` |
| Evidence | Cap check is `creditsSince` / `usage()` then later `reveal` then `record`. Two workers (hiring-contact concurrency 2) can both observe `used + 1 <= 2000` and both spend. `findSince` + `record` is read-then-write: two resolves for the same Apollo person id can both miss the 180-day cache and both reveal. `EnrichmentLookup` has indexes, no unique `(provider, kind, key)`. `companyJobs` re-estimates then calls Apollo with no lock. Ledger row is written **after** the paid call. Job id `contact-${postingId}` dedupes the queue, not two HTTP force-resolves racing a worker. |
| Rule broken | Concurrent writers serialised with a lock or unique constraint, never read-then-write. Retry must not double-charge. |
| Impact | **Now:** rare double reveal (extra credits) and cap overshoot by a few credits. **10× / more replicas:** overshoot and duplicate reveals scale with concurrency. The 2,000 cap is no longer a hard stop. |
| Fix | Claim spend in the database before the Apollo call. Unique or “latest wins” on lookup key. Record a pending ledger row first. Make force-resolve use the same job id or a posting lock. |
| Effort | M |
| Verified | Suspected |

### P3-A3-012

| Field | Content |
| --- | --- |
| ID | P3-A3-012 |
| Severity | High |
| Category | Silent list caps |
| Location | `src/domains/outreach/infrastructure/prisma-outreach.repository.ts:118-126,315-318,441-447,450-456,577-580`; `src/domains/outreach/services/mailboxes.service.ts:254-255`; `src/domains/outreach/services/sync.service.ts:53`; `src/domains/outreach/services/summary.service.ts:48` |
| Evidence | `activeCampaigns` / `automaticCampaigns` `take: 500` with no `orderBy`. Mailbox `list` `take: 100`. Admin `listCampaigns` `take: 200`. `campaignsOfSender` `take: 200`. Sync and summary consume `list()` / `connected()`. Rows past the cap are omitted with no error. |
| Rule broken | `scalability.md` every list paginated or bounded; silent truncation is fail-open for “which campaign/mailbox is due” |
| Impact | **Now:** 1 project, few campaigns and mailboxes; caps not hit. **10× / 10+ projects:** mailbox 101 is never synced, never summarized, missing from Settings merge. Campaign 501 never enters the send tick. Admin list hides campaigns after 200. |
| Fix | Paginate admin lists. Worker ticks page until exhausted, or query `status=connected` / `status=active` with a stable order and a documented ceiling that fails loud. Do not use the Settings `take: 100` list as the worker’s mailbox cursor. |
| Effort | M |
| Verified | Suspected |

### P3-A3-013

| Field | Content |
| --- | --- |
| ID | P3-A3-013 |
| Severity | High |
| Category | Unbounded generate working set |
| Location | `src/domains/outreach/services/drafts.service.ts:96-104,388-399`; `src/domains/outreach/infrastructure/prisma-outreach.repository.ts:174-179,296-298` |
| Evidence | `freshWithContacts` pages 100 but concatenates every fresh posting with a found contact into one array. `draftedEmails` and `knownPhones` `findMany` the campaign’s entire draft-email and call-phone sets. `emailedSince` / `everReplied` take the full group email list in one `IN`. |
| Rule broken | `scalability.md` bulk work batched; no unbounded in-memory arrays |
| Impact | **Now:** 7-day fresh window, hundreds of postings; fits in memory. **10×:** thousands of posting views plus every historical draft email for that campaign. Generate job memory and `IN` list size grow with campaign age and weekly volume. |
| Fix | Generate in posting pages. Look up drafted/recent/replied only for that page’s emails. Persist progress so the next job continues. |
| Effort | M |
| Verified | Suspected |

### P3-A3-014

| Field | Content |
| --- | --- |
| ID | P3-A3-014 |
| Severity | High |
| Category | Serial LLM on generate |
| Location | `src/domains/outreach/services/drafts.service.ts:116-162,304-357`; `src/core/llm/llm.client.ts:67-68`; `src/domains/outreach/services/draft-generation.service.ts:20,42-47`; `config/providers.yaml:49` |
| Evidence | Per eligible group, variant B awaits Claude (`complete`, timeout 30 s) before insert. `policy` awaits `getCompany` per distinct company. After generate, automatic `review` does `findDraft` + `updateDraft` + audit per new id. Claude budget is the shared `$50` extraction month. A run longer than `STUCK_AFTER_MS` (30 min) is treated as stuck; a second generate can start. Unique `(campaignId, contactEmail)` prevents duplicate drafts; Claude may still be called twice. |
| Rule broken | `scalability.md` avoid N+1 / batch; paid calls need a spend cap that still holds at 10× |
| Impact | **Now:** tens–low hundreds of B drafts; sequential Claude usually finishes inside 30 min. **10×:** thousands of serial LLM calls. Job can exceed 30 min; a second generate starts; duplicate Claude spend. `$50` can exhaust from outreach paragraphs and starve extraction. |
| Fix | Bound Claude concurrency. Prefetch companies with `in`. Approve new ids with `updateMany`. Raise or split the outreach LLM budget in config. Keep generate on the queue. |
| Effort | L |
| Verified | Suspected |

### P3-A3-015

| Field | Content |
| --- | --- |
| ID | P3-A3-015 |
| Severity | High |
| Category | Send tick pacing hole |
| Location | `src/domains/outreach/services/sending.service.ts:66-98,118-119,145-151`; `src/domains/outreach/infrastructure/prisma-outreach.repository.ts:321-347`; Decision 0016 |
| Evidence | Tick queues an `approved` draft and does not claim it. `lastSentAt` updates only after a successful Gmail send. Daily caps count `sentAt`, not `sending`. `nextApproved` ignores `sending`. If the send job has not finished when the next tick runs, `lastSentAt` is still old and the next approved draft for that mailbox can be queued. `already_sent` marks the draft sent and returns without `mailboxes.markSent`. Two send jobs for one mailbox can run under send-queue concurrency 4. Claim still prevents double-send of the **same** draft. |
| Rule broken | `scalability.md` Sending email: at most one email per mailbox per tick, `min_seconds_between_sends` apart. Decision 0016 pacing. |
| Impact | **Now:** Gmail send is usually seconds; tick is 60 s; overlap is rare unless the send queue is backed up. Sending is off today. **10× / more mailboxes:** concurrency 4 plus slow Gmail (20 s timeout) makes queue wait > 60 s plausible. Two emails from one mailbox inside 60 s. Daily cap can be exceeded by in-flight `sending` rows. |
| Fix | Claim (or mailbox-lease) in the tick before `queue.add`, or bump a send-slot on the mailbox in the same conditional update. Count `sending` toward daily caps. On `already_sent`, still `markSent` the mailbox. Re-check `lastSentAt` inside `send()` after claim. |
| Effort | M |
| Verified | Suspected |

### P3-A3-016

| Field | Content |
| --- | --- |
| ID | P3-A3-016 |
| Severity | Medium |
| Category | Robots 5xx cached 24h |
| Location | `src/core/fetch/polite-fetch.service.ts:220-236` |
| Evidence | HTTP 5xx on robots.txt is stored as `unreachable` with the same 24h TTL as a successful parse. Network errors are not cached. Crawler treats unknown robots as blocked. |
| Rule broken | Decision 0005 / RFC 9309: 5xx ⇒ assume disallow **until it can be fetched** |
| Impact | **Now:** a short origin blip can mark that origin disallow for 24h in this process. **10×:** more origins, more transient 5xx. Each replica caches its own 24h block. |
| Fix | Cache 5xx robots with a short TTL (minutes), then retry. Keep “do not crawl while unreachable.” |
| Effort | S |
| Verified | Suspected |

### P3-A3-017

| Field | Content |
| --- | --- |
| ID | P3-A3-017 |
| Severity | Medium |
| Category | DNS without timeout |
| Location | `src/core/fetch/polite-fetch.service.ts:87-88,240-250` |
| Evidence | Every page hop and every robots redirect calls `unsafeReason` → `dnsLookup`. No DNS cache. `lookup` has no timeout. Page GET uses `page_timeout_ms`. |
| Rule broken | `scalability.md` every outside call has a timeout |
| Impact | **Now:** tens of thousands of DNS lookups/week. A hung lookup stalls that host’s scheduler slot. **10×:** one stuck resolver stalls that host; four hung DNS calls stall the crawl worker (`site_concurrency` 4). |
| Fix | Cache successful public DNS answers for a short TTL. Wrap lookup in the same timeout as the page. Keep the SSRF check on every hop. |
| Effort | S |
| Verified | Suspected |

### P3-A3-018

| Field | Content |
| --- | --- |
| ID | P3-A3-018 |
| Severity | Medium |
| Category | Outbox poison / retention |
| Location | `src/core/database/outbox-relay.service.ts:18,51,75-81`; `prisma/schema.prisma:19-41`; `src/core/database/domain-event-dispatcher.service.ts:61` |
| Evidence | Failed `queue.add` increments `attempts`. Claim skips `attempts >= 20`. No admin list for abandoned rows. Relay sets `publishedAt` and leaves the row. Dispatcher inserts `processed_events` and never deletes. |
| Rule broken | Poison jobs recorded where an admin can see them. Tables grow from thousands to millions. |
| Impact | **Now:** abandoned rows are rare; a year of published outbox is small. **10×:** hundreds of thousands of events/week. Two years ⇒ tens of millions of outbox rows. Operators cannot see abandoned events on a health screen. |
| Fix | After max attempts, mark the row dead and show unpublished/dead counts. Retain published outbox and processed rows for a fixed window, then delete in batches. |
| Effort | S |
| Verified | Suspected |

### P3-A3-019

| Field | Content |
| --- | --- |
| ID | P3-A3-019 |
| Severity | Medium |
| Category | Dispatcher read-then-write |
| Location | `src/core/database/domain-event-dispatcher.service.ts:52-67`; `prisma/schema.prisma:35-40` |
| Evidence | For each handler: `findUnique` on `(eventId, handler)`; if missing, run `handler.fn`; then `create`. Unique PK catches a double insert **after** the handler ran. Catch treats unique conflict as handler failure and retries the job. |
| Rule broken | Concurrent writers: unique constraint or lock, never read-then-write. Handlers idempotent by event id. |
| Impact | **Now:** concurrency 1, one worker. A stall can still overlap a slow `extractPage` with a retry. **10×:** more workers and longer handlers (P3-A3-003). Two dispatchers can both observe “not processed” and both run the handler. |
| Fix | Insert the processed row first, or `create` and treat unique conflict as success without re-running. Keep handlers idempotent. |
| Effort | S |
| Verified | Suspected |

### P3-A3-020

| Field | Content |
| --- | --- |
| ID | P3-A3-020 |
| Severity | Medium |
| Category | LLM budget race |
| Location | `src/core/llm/llm.client.ts:67-68`; `config/providers.yaml:49` |
| Evidence | Budget is checked with `spentSince` then the Anthropic call runs; cost is recorded after the response. No reservation. Draft processor concurrency is 2. |
| Rule broken | Cap checked before the call; concurrent callers must not both pass |
| Impact | **Now:** two concurrent drafts can both see spend under $50. Paragraphs are cheap; overshoot is cents. **10×:** 10+ projects share `$50`. Check-then-act can overshoot by (in-flight calls × call cost). Combined with P3-A3-014, generate can exhaust the month. |
| Fix | Estimate cost from `maxTokens` and refuse if `spent + estimate > budget`. Serialise the check+reserve. Record actual cost after. |
| Effort | S |
| Verified | Suspected |

### P3-A3-021

| Field | Content |
| --- | --- |
| ID | P3-A3-021 |
| Severity | Medium |
| Category | Throttler process memory |
| Location | `src/app.module.ts:17,26`; `docs/agent/standards/common/scalability.md` Known gaps |
| Evidence | `ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }])` with no Redis storage. Worker has no HTTP throttler. Known gap: fix before a second API replica. |
| Rule broken | API stateless; shared counters in Redis |
| Impact | **Now:** one API replica, few admins. 120 req/min is enough. **10× API replicas:** each allows 120/min, so the effective limit multiplies. |
| Fix | Redis throttler storage. Keep 120/min as the shared limit. |
| Effort | S |
| Verified | Suspected |

### P3-A3-022

| Field | Content |
| --- | --- |
| ID | P3-A3-022 |
| Severity | Medium |
| Category | Object storage timeout |
| Location | `src/core/storage/storage.service.ts:31-38` |
| Evidence | `S3Client` is built with region/endpoint/credentials only. No `requestTimeout`, no `maxAttempts`. Crawl stores HTML up to 5 MB; extraction loads the same object on `PAGE_FETCHED`. |
| Rule broken | Every outside call has a timeout and bounded retries |
| Impact | **Now:** R2 is usually fast. A hung GET holds the domain-event worker (concurrency 1). **10×:** one hung R2 call stalls extraction and, with concurrency 1, the rest of the event pipeline. |
| Fix | Set explicit connection and request timeouts and a small retry cap on `S3Client`. |
| Effort | S |
| Verified | Suspected |

### P3-A3-023

| Field | Content |
| --- | --- |
| ID | P3-A3-023 |
| Severity | Medium |
| Category | Concurrent config reload |
| Location | `src/domains/projects/infrastructure/prisma-project.repository.ts:44-59`; `src/domains/projects/services/project-config-loader.service.ts:71-98` |
| Evidence | `saveVersion` reads `configVersion`, then writes `existing.configVersion + 1`. Hash skip is also check-then-act. Unique `(projectId, version)` stops two version-N+1 rows. No `FOR UPDATE`. Race not reproduced. |
| Rule broken | Concurrent writers serialised with a lock or unique constraint, never read-then-write |
| Impact | **Now:** one API replica. **Several API replicas:** both pass the hash check, both compute N+1. Loser hits P2002; the loader records the file as rejected. On boot, any rejected file fails that replica’s start. |
| Fix | `SELECT … FOR UPDATE` on the project row, or treat unique conflict as “already loaded” when the stored hash matches. |
| Effort | S |
| Verified | Suspected |

### P3-A3-024

| Field | Content |
| --- | --- |
| ID | P3-A3-024 |
| Severity | Medium |
| Category | Search start race / budget at 10 projects |
| Location | `src/domains/discovery/services/search-runs.service.ts:51-54`; `src/domains/discovery/infrastructure/prisma-search-run.repository.ts:72-77`; `config/providers.yaml:10,22`; `src/domains/discovery/services/search-run-executor.service.ts:88-110,198` |
| Evidence | Directed start locks the source `FOR UPDATE`. Search start calls `findActiveForProfile` with no lock and no partial unique index. Budget check is `spentSince + estimate > monthly_budget` per call, not reserved. Nightly warehousejobs profile is 600 calls. |
| Rule broken | Concurrent writers serialised. Paid cap must hold at 10× and 10+ projects. |
| Impact | **Now:** one nightly profile fits `$50` with freshness. A double-click can start two runs (rare). **10× / 10 projects:** 10 similar nightly profiles ≈ `$48`/month with freshness. Two active runs for one profile would double Serper spend. Ten profiles at the 2,000-query run cap exhaust the month in two nights if freshness is 0. |
| Fix | Lock `search_profiles` like directed sources, or add a partial unique index for one active run. Reserve monthly search spend. Document fleet-level query math before turning schedules on for 10 projects. |
| Effort | M |
| Verified | Suspected |

### P3-A3-025

| Field | Content |
| --- | --- |
| ID | P3-A3-025 |
| Severity | Medium |
| Category | N+1 / unbounded discovery reads |
| Location | `src/domains/discovery/services/search-run-executor.service.ts:88-94`; `src/domains/discovery/services/directed-run-executor.service.ts:117-118`; discovery `listAll` / `listByProject` / `pendingExecutions` / `acceptedDomains`; `prisma/schema.prisma` search/site/directed-run indexes |
| Evidence | Per pending execution: `lastExecutedAt` (one `findFirst`) and `spentSince`. Directed `isKnown` is one `findUnique` per URL; job-pages walks every sitemap candidate. HTTP profile and source lists are unpaginated. Filters/sorts without a matching index: search-run `createdAt`, hit `score`, directed-run `createdAt`, site `updatedAt` / `lastCrawledAt`. |
| Rule broken | Avoid N+1; list endpoints paginated; filter/sort columns indexed |
| Impact | **Now:** 2 profiles, 9 sources, 600 pending searches. HTTP dominates. **10×:** 6,000 freshness lookups/night; a 20k-URL sitemap is 20k point queries per run. Admin lists and Jooble daily sum scan growing tables. |
| Fix | Batch last-done lookups and URL fingerprints. Paginate HTTP profile/source lists. Add the missing indexes; confirm with `EXPLAIN` in Phase 5. |
| Effort | M |
| Verified | Suspected |

### P3-A3-026

| Field | Content |
| --- | --- |
| ID | P3-A3-026 |
| Severity | Medium |
| Category | Job-posting write path |
| Location | `src/domains/jobs/infrastructure/prisma-job-posting.repository.ts:42-64`; `src/domains/jobs/services/job-postings.service.ts:40-50`; `src/domains/jobs/services/company-jobs.service.ts` `storeSource` |
| Evidence | Every `save` takes `pg_advisory_xact_lock(hashtext('job-postings:' \|\| projectSlug))` — project-wide, not per URL. Each `save` also calls `suppressions.matcher()`, which loads **all** suppressions. `storeSource` saves postings one at a time. Apollo can return up to 1,000 jobs. |
| Rule broken | Lock key stable **and** narrow. Avoid N+1. Bulk work batched. |
| Impact | **Now:** one project, company-jobs concurrency 2; lock waits are short. A 25–50 job read reloads the suppression table 25–50 times. **10×:** 10k companies/week serialize on one lock. An Apollo 1,000-job confirm blocks every other posting write for that project. |
| Fix | Lock `job-posting:${projectSlug}:${canonicalUrl}`. Load the matcher once per read. Batch inserts per source read. |
| Effort | M |
| Verified | Suspected |

### P3-A3-027

| Field | Content |
| --- | --- |
| ID | P3-A3-027 |
| Severity | Medium |
| Category | Rebuild per page / queue lag |
| Location | `src/domains/leads/services/leads.handlers.ts:12-14`; `src/domains/jobs/services/company-jobs.processor.ts`; `src/domains/jobs/services/hiring-contacts.processor.ts:7`; `src/domains/jobs/services/hiring-contacts.service.ts:22,55-65`; `src/domains/jobs/services/company-jobs.service.ts:52-53,146-151` |
| Evidence | Each `PageFetched` extracts one page; leads rebuilds the whole company on every `FindingsExtracted` (up to 6 rebuilds per crawl). Company-jobs concurrency 2; hiring-contacts concurrency 2 hardcoded. `enqueueFresh` takes at most 500 ids. `enqueueProject` loads at most 5,000 crawled sites and returns `{ queued }` with no remaining count. |
| Rule broken | Handlers enqueue big work. Throughput sized at 10×. A cap must be visible. |
| Impact | **Now:** 6 rebuilds per site and 500 hiring lookups cover a week. **10×:** extraction × rebuilds dominate the worker. Company-jobs backlog grows. 10k–50k fresh postings need many bulk clicks. “Read all” silently skips sites past 5,000. |
| Fix | Rebuild once per site on `SiteCrawled`. Set hiring-contact concurrency from config. Worker-loop `freshNeedingContact` until empty. Return remaining count and a cursor from read-all. |
| Effort | M |
| Verified | Suspected |

### P3-A3-028

| Field | Content |
| --- | --- |
| ID | P3-A3-028 |
| Severity | Medium |
| Category | Failed jobId blocks retry |
| Location | `src/domains/jobs/services/company-jobs.service.ts:118-126`; `src/domains/jobs/services/hiring-contacts.service.ts` enqueue; contrast crawl `removeOnFail: true` |
| Evidence | Company-jobs and hiring-contact jobs use stable `jobId`s and `removeOnFail: 500`. A failed job that is kept still occupies that `jobId`, so a later `queue.add` with the same id is ignored. |
| Rule broken | Idempotent job ids must not block a legitimate retry after a recorded failure |
| Impact | **Now:** a handful of failed site reads stay stuck until 500 failures accumulate. **10×:** companies stop getting job updates while the UI reports queued. |
| Fix | `removeOnFail: true`, or a new id per attempt after terminal failure. Persist last error on the read / hiring contact. |
| Effort | S |
| Verified | Suspected |

### P3-A3-029

| Field | Content |
| --- | --- |
| ID | P3-A3-029 |
| Severity | Medium |
| Category | Suppression full-table load |
| Location | `src/domains/compliance/infrastructure/prisma-suppression.repository.ts:31-33`; callers in generate, approve, send recheck, and `JobPostingsService.save` |
| Evidence | `all()` is `suppression.findMany()` with no `take`. `matcher()` builds in-memory Sets from the full list. Every send recheck, generate, approve, and posting save reloads it. |
| Rule broken | Unbounded `findMany`; no unbounded in-memory arrays |
| Impact | **Now:** opt-out list is small. **10×:** bounces + unsubscribes accumulate for the life of the product. Each send and each posting save reloads the full table. |
| Fix | Load by the emails/phones/domains in the current batch, or cache with invalidation on `SuppressionAdded`. |
| Effort | M |
| Verified | Suspected |

### P3-A3-030

| Field | Content |
| --- | --- |
| ID | P3-A3-030 |
| Severity | Medium |
| Category | Stuck `sending` / tick query cost |
| Location | `src/domains/outreach/services/sending.service.ts:89-92,102-104`; `src/domains/outreach/infrastructure/prisma-outreach.repository.ts:315-318`; `prisma/schema.prisma` `OutreachCampaign` (no `status` / `senderEmail` index) |
| Evidence | Send jobs use `attempts: 1`. After claim, status is `sending`. Tick only selects `approved`. Nothing re-queues a `sending` draft after a worker crash. Every minute the tick loads up to 500 active campaigns and, for each, awaits config, mailbox, two counts, and `nextApproved`. |
| Rule broken | Jobs retry-safe. Avoid N+1. Filters indexed. |
| Impact | **Now:** rare crash; few campaigns; tick is cheap. **10× / several workers:** stuck `sending` rows accumulate. Tens–hundreds of campaigns × ~6 queries every minute. At the 500 cap the tick can approach the 60 s interval and feed P3-A3-015. |
| Fix | Re-queue drafts in `sending` older than the Gmail timeout, with the same `jobId`. Batch daily counts. Index campaign `status` and `senderEmail`. |
| Effort | M |
| Verified | Suspected |

### P3-A3-031

| Field | Content |
| --- | --- |
| ID | P3-A3-031 |
| Severity | Medium |
| Category | Gmail history cap / mailbox throughput |
| Location | `src/domains/outreach/adapters/gmail.adapter.ts:15,106-135`; `src/domains/outreach/services/sync.service.ts:120`; `config/providers.yaml:57-58` |
| Evidence | History stops at 20 pages; leftover `nextPageToken` is ignored; returned `historyId` can still advance; `markSynced` then stores it. Mailbox cap 400/day and 60 s gap. Throughput scales with mailboxes, not workers. |
| Rule broken | Reply reading is incremental and complete. Cap vs plan-for load. |
| Impact | **Now:** quiet mailboxes; 400 is headroom. **10×:** busy inboxes can exceed 20 history pages in 5 min; skipped messages never mark replied/bounced. One mailbox at 400/day cannot clear 10,000 leads/week. Adding workers does not raise the cap. |
| Fix | If `nextPageToken` remains, do not advance `historyId`. Keep 400 and 60 s. Size operations as `mailboxes × min(400, window pace)`. Surface approved-queue depth. |
| Effort | M |
| Verified | Suspected |

### P3-A3-032

| Field | Content |
| --- | --- |
| ID | P3-A3-032 |
| Severity | Medium |
| Category | Access-rule list / 5s policy cache |
| Location | `src/domains/admin-access/controllers/access-rules.controller.ts:30-32`; `src/domains/admin-access/infrastructure/prisma-access-rule.repository.ts:13-21`; `src/domains/admin-access/services/access-policy.service.ts:8,21,24-28`; `src/domains/admin-access/services/access-rules.service.ts:117` |
| Evidence | `GET /v1/access-rules` returns every matching row. Policy cache TTL is 5 s, in-process. `notify()` is local. `AccessRuleChanged` is written to the outbox; no `@OnDomainEvent('AccessRuleChanged')` handler exists. Event dispatch is worker-only. Continues Phase 1 P1-A1-020 and the Phase 2 leftover. |
| Rule broken | List endpoints paginated. In-process cache only as a short-lived optimisation. API safe as several replicas. |
| Impact | **Now:** one replica; local writes drop the cache. **Several API replicas:** a deactivated domain can still sign in on other replicas for up to 5 s. The rule list grows with domains and email exceptions. Lead 10× does not grow these tables; replica count does. |
| Fix | Paginate the HTTP list (contract first). Drop the cache on every API replica when a rule changes. Keep TTL as a backstop. |
| Effort | M |
| Verified | Suspected |

### Lower findings kept for Phase 6

| ID | Severity | Location | Summary |
| --- | --- | --- | --- |
| P3-A3-033 | Low | `prisma-project.repository.ts:16-18`; `GET /v1/projects` | Unpaginated project list; each row loads full config JSON. Fine at 1–10 projects; contract cannot paginate later without an OpenAPI change. |
| P3-A3-034 | Low | `project-config.schema.ts` uncapped arrays; `yaml-loader.ts` | No byte cap on YAML; `target_sources` / `search_profiles` uncapped. warehousejobs is ~8 KB today. |
| P3-A3-035 | Low | `brave.adapter.ts:28` | Brave `count` capped at 20; profiles ask for 30. Brave is disabled today. |
| P3-A3-036 | Low | `search-runs.processor.ts:16`; `directed-searches.processor.ts:29` | Search/directed concurrency hardcoded `2`, not tied to `max_qps`. |
| P3-A3-037 | Low | `host-scheduler.ts:6` | Idle hosts never leave the Map. Secondary to P3-A3-001. |
| P3-A3-038 | Low | `llm.client.ts:70-81` | No 429 retry; draft paragraph falls back to the template. |
| P3-A3-039 | Low | `redis-connection.ts`; domain-event `removeOnFail: false` | No `connectTimeout`. Failed domain events stay in Redis. |
| P3-A3-040 | Low | `schema.prisma:30` | Outbox claim filters `attempts` with no matching index. Fine while unpublished stays small. |
| P3-A3-041 | Low | leads list filters `segment` / `region` / `name`; contacts `country` / `suppressed` | Missing indexes. Tables small now; admin lists slow at 10× companies. |
| P3-A3-042 | Low | `prisma-lead.repository.ts` `findCompany` includes | Unbounded nested collections on company get. Crawl page cap bounds extraction lists today. |
| P3-A3-043 | Low | suppression `endsWith` updates | Domain suppression scans email columns. Rare writes now. |
| P3-A3-044 | Low | JSON findings / provenance / sources | Snapshots today; not queried. Keep as snapshots. |
| P3-A3-045 | Low | `summary.service.ts` `countsFor` per campaign | Seven queries per campaign on the daily summary. |
| P3-A3-046 | Low | `outreach.processors.ts` send concurrency 4 | Harmless if P3-A3-015 is fixed. Document concurrency as mailboxes in flight. |
| P3-A3-047 | Low | `admin-users.service.ts:18-27`; `access-rules.service.ts:168` | Cold policy cache can stampede; last-super-admin guard `findAll`s every rule. Tables stay small. |
| P3-A3-048 | Low | `schema.prisma` AccessRule `active`; AdminUser `lastSignInAt` | Missing list indexes. Tables stay small unless email rules become a roster. |
| P3-A3-049 | Low | `crawler.service.ts` `render_js: auto` | Headless `networkidle` up to 30 s can occupy a crawl slot. Page caps themselves hold. |
| P3-A3-050 | Info | pipeline / reporting / data-exchange | Stubs issue no queries. Measure again when those contexts gain repositories. |
| P3-A3-051 | Info | outreach send claim, Message-ID, draft uniqueness | Same-draft double send is guarded. Keep these when fixing P3-A3-015. |
| P3-A3-052 | Info | outreach `$transaction` | Gmail stays outside DB transactions. Keep that when adding a tick-time mailbox lease. |

---

## Counts (deduped)

| Severity | Count |
| --- | --- |
| Critical | 0 |
| High | 15 |
| Medium | 17 |
| Low | 17 |
| Info | 3 |
| **Total** | **52** |

Raw passes recorded 75 rows. Overlaps merged: host scheduler + robots cache (G1-001 / G3-010); throttler (G1-011 / G6-005); backfill walk folded into HTTP work (G4-007 → P3-A3-009).

---

## Open questions

1. How many API and worker replicas does production run today? `railway.json` / `railway.worker.json` do not say. P3-A3-001, 005, 021, and 032 are live only when a second replica exists; the standard still requires several-replica safety.
2. Confirm Prisma 5 s timeout by stalling Redis during `publishBatch` (Phase 5).
3. Measure send-job queue wait under a fake Gmail delay > 60 s: does the next tick queue a second draft for the same mailbox?
4. After a killed worker mid-`send()`, does the draft stay `sending` with no re-queue?
5. `EXPLAIN` the fresh-job list and `freshNeedingContact` on a DB loaded to ~10× postings.
6. Confirm BullMQ `queue.add` with an existing failed `jobId` (P3-A3-007, P3-A3-028).
7. Owner: size `credits_per_month` and Serper `$50` before 10 projects, or keep the caps and accept later-month starvation?

---

## Next

Phase 4 — Debuggability & maintenance (A4 + A5). Wait for the owner to say go.

The prompt says to confirm with the owner before A5 reads auth and security code in depth. Answer that at the start of Phase 4.
