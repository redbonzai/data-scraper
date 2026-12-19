# Phase 4 — Debuggability & maintenance

**Date:** 2026-12-19  
**Agents:** A4 Debuggability & Observability (G1–G6, G7 light pass) and A5 Maintenance, Security & Dependencies (packages, auth depth, compliance/config)  
**Raw notes:** [`raw/A4-G1.md`](./raw/A4-G1.md), [`raw/A4-G2G6.md`](./raw/A4-G2G6.md), [`raw/A4-G3.md`](./raw/A4-G3.md), [`raw/A4-G4.md`](./raw/A4-G4.md), [`raw/A4-G5.md`](./raw/A4-G5.md), [`raw/A4-G7.md`](./raw/A4-G7.md), [`raw/A5-auth.md`](./raw/A5-auth.md), [`raw/A5-compliance.md`](./raw/A5-compliance.md), [`raw/A5-deps.md`](./raw/A5-deps.md)  
**Standards:** [`scalability.md`](../../standards/common/scalability.md) Observability; [`security.md`](../../standards/common/security.md); [`usability.md`](../../standards/common/usability.md)  
**Prior reports:** [`phase-1-discovery.md`](./phase-1-discovery.md), [`phase-2-design.md`](./phase-2-design.md), [`phase-3-scalability.md`](./phase-3-scalability.md)

This phase measures whether an admin can see what failed without reading logs, whether secrets stay out of logs, whether compliance rules live in one place, and whether packages and config still match the constitution. It does not refactor. Every finding stays `Verified: Suspected` until Phase 5. High claims below were re-read in source by the orchestrator. `npm audit --omit=dev` was re-run.

The owner said yes to Phase 4. A5 read auth and security code in depth. No secret values appear in this report or the raw notes.

Load: 500–1,000 leads/week and 1 project now; 10,000 leads/week and 10+ projects later.

New Relic is not required. Decision 0001 names it only as leftover POC config. Absence is not a finding.

---

## What is in good shape

- API and worker both emit pino JSON logs. Cookie, `Authorization`, and `Set-Cookie` are redacted. `/api/health` is excluded from auto-logging.
- `GlobalExceptionFilter` hides 5xx internals and stacks from responses.
- `/api/health` is public, returns 200/503, and distinguishes storage `disabled` from `down`. Redis ping times out at 2 s.
- Crawl poison jobs are visible: the processor catches, `recordFailure` writes `Site.lastError`, and the Sites UI shows it.
- Finished search and directed runs store `error` / `note` the UI can show. Mailbox `lastError` appears on Settings. Draft generation status appears on Campaigns.
- Public unsubscribe errors share one 404, escape the email, and set `Cache-Control: no-store`.
- Global `AdminSessionGuard`, `@Public()` reasons, CSRF on writes, hashed sessions, cookie flags, and HMAC public links largely match `security.md`.
- Robots.txt stays on in `PoliteFetchService`. YAML `respect_robots_txt: false` cannot start. The CAN-SPAM footer is appended after the body, so a template cannot remove it.
- `checkEligibility` is the only verdict function. Create and send call it.
- Current project YAML matches Zod. `providers.yaml` matches `providers.schema.ts`.
- Nothing in `src/`, `web/`, or `test/` imports `legacy/`. NestJS 11 and Prisma 7 match `CLAUDE.md`. Docker, `.nvmrc`, and CI Node are 24.
- Every current admin route has a screen test. Web production `npm audit --omit=dev` reported 0 vulnerabilities.
- Reload rejections on Settings → Projects name the file and each Zod error; the previous version stays active.
- `pipeline`, `reporting`, and `data-exchange` have no ops surface. That is N/A until those product phases.

---

## Findings

### P4-A4-001

| Field | Content |
| --- | --- |
| ID | P4-A4-001 |
| Severity | High |
| Category | Observability |
| Location | `src/core/logging/logging.module.ts:18-19`; `src/core/database/domain-event.ts:4-11`; `src/core/database/outbox.service.ts:14-22`; `prisma/schema.prisma:19-31`; `src/core/database/outbox-relay.service.ts:57-72`; `src/core/database/domain-event.processor.ts:13-15`; `src/worker.ts:7-10` |
| Evidence | API `genReqId` sets a request id on HTTP logs only. `DomainEvent` and `outbox_events` have no request/correlation field. Relay copies the event onto the BullMQ job with `jobId = event.id`. Worker processor never reads a request id. Grep of `src/` finds no `requestId` / `correlationId` outside logging. Worker lines also never stamp `api` vs `worker`. |
| Rule broken | `scalability.md` Observability: JSON logs with a request id; trace a job with ids |
| Impact | **Now:** an admin action that writes an outbox row cannot be joined to the worker handler log by request id. Operators join by event id after they already know which event failed. **10×:** thousands of events per hour. A failed `PAGE_FETCHED` or lead rebuild cannot be tied back to the HTTP request or crawl job that produced it without manual id hunting. |
| Fix | Copy the API request id (or a worker job id) onto the outbox row and the BullMQ job payload. Bind that id on worker logs for the duration of dispatch. Stamp process role on every log line. |
| Effort | M |
| Verified | Suspected |

### P4-A4-002

| Field | Content |
| --- | --- |
| ID | P4-A4-002 |
| Severity | High |
| Category | Security |
| Location | `src/core/logging/logging.module.ts:15,20-21`; `node_modules/pino-std-serializers/lib/req.js:71-86`; `src/core/auth/auth.controller.ts:54-56`; `src/domains/outreach/controllers/mailboxes.controller.ts:57-60`; `src/domains/outreach/controllers/public-links.controller.ts:20,33,54` |
| Evidence | Redaction covers cookie, authorization, and set-cookie only. Auto-logging records every other route. Default pino serializers copy `url` (`originalUrl`, including query string), `query`, and `params`. Google sign-in and mailbox OAuth callbacks receive `code` and `state` as query params. Unsubscribe and media-kit routes put the HMAC token in `:token`. Merges A4-G1-002 and A5-AUTH-001. |
| Rule broken | `security.md` Secrets: never log a secret. Public link tokens are HMAC-signed secrets. |
| Impact | **Now:** every sign-in callback and every unsubscribe/media-kit hit can write a reusable OAuth code or HMAC token into JSON logs. Cookie redaction does not cover this path. **10×:** more mailboxes and more public-link clicks. Log drains become a secret store. |
| Fix | Redact or drop `req.query.code`, `req.query.state`, and public-link `req.params.token`. Log a path template instead of the raw URL. Add a test that a callback/public-link access log does not contain the secret. |
| Effort | S |
| Verified | Suspected |

### P4-A4-003

| Field | Content |
| --- | --- |
| ID | P4-A4-003 |
| Severity | High |
| Category | Observability |
| Location | `src/core/health/health.service.ts:8-12,23-32`; `src/app.module.ts:19`; `src/worker.module.ts:7`; `src/worker.ts:7`; `railway.worker.json:7-10` |
| Evidence | Health reports database, Redis, and storage only. Worker has no HTTP server and no `HealthModule`. API Railway config probes `/api/health`. Worker Railway config has start command and restart policy, no healthcheck. Health never reads outbox unpublished/abandoned counts or BullMQ depth. |
| Rule broken | `scalability.md` Observability: `/api/health` covers every dependency the process needs; admin can see job status without logs |
| Impact | **Now:** API health stays 200 while the worker is down, the relay timer is dead, or domain-event jobs pile up (P3-A3-003). **10× / several worker replicas:** one stuck replica or a growing `domain-events` wait list delays crawl → extract → lead for every project. |
| Fix | Give the worker a liveness signal (HTTP on its own port, or a heartbeat the API health check reads). Add unpublished outbox age/count, abandoned count, and domain-event queue depth to an admin or private health surface. Keep public `/api/health` free of internals if Railway only needs up/down. |
| Effort | M |
| Verified | Suspected |

### P4-A4-004

| Field | Content |
| --- | --- |
| ID | P4-A4-004 |
| Severity | High |
| Category | Observability |
| Location | `src/core/database/outbox-relay.service.ts:18,51,71,77-81`; `prisma/schema.prisma:26-28`; `src/core/audit/audit-log.controller.ts:16-23` |
| Evidence | After 20 failed publishes the relay stops claiming the row. `lastError` is stored and never listed. Domain-event jobs use `removeOnFail: false`. No `src/` caller uses `getFailed` or `getJobCounts`. Audit log lists audit rows, not outbox or queue failures. Visibility half of P3-A3-018. |
| Rule broken | `scalability.md` Queues: last error recorded where an admin can see it. Observability: status and last error visible without reading logs. |
| Impact | **Now:** a Redis blip that lasts ~20 relay ticks abandons an event. Downstream extract/lead/jobs for that aggregate stop. The admin UI still looks idle. **10×:** abandoned rows and failed domain-event jobs accumulate unseen. |
| Fix | Mark abandoned outbox rows dead. Show unpublished, abandoned, and failed domain-event counts (and last error) on an admin screen. Allow a deliberate replay. |
| Effort | S |
| Verified | Suspected |

### P4-A4-005

| Field | Content |
| --- | --- |
| ID | P4-A4-005 |
| Severity | High |
| Category | Observability |
| Location | `src/domains/discovery/services/search-runs.processor.ts:26-27`; `src/domains/discovery/services/directed-searches.processor.ts:57-58`; `src/domains/discovery/services/search-run-executor.service.ts:72`; `src/domains/discovery/services/directed-run-executor.service.ts:94,131-133`; `web/src/routes/searches/run-detail.tsx:29,74-78`; `web/src/routes/directed/directed.tsx:421-425` |
| Evidence | Search and directed processors do not catch executor throws. After 3 attempts the run stays `queued`/`running` with `error` null. UI shows `error` only when set. Crawl is the working pattern: last attempt records `Site.lastError`. Visibility half of P3-A3-007. |
| Rule broken | `scalability.md` Observability: each run records status and last error. Poison jobs: permanent failure recorded. |
| Impact | **Now:** a Prisma blip leaves the warehousejobs profile or a Jooble source “Running” with a moving poll and no reason. Next start is 409; a schedule skip is silent. **10×:** more profiles and sources. The Searches and Directed pages cannot distinguish a live run from a dead poison job. |
| Fix | On the last attempt, catch in the processor and `finish(..., "failed", message)` like crawl `recordFailure`. Free the `jobId` after terminal failure. Show the stored error on the run list. |
| Effort | S |
| Verified | Suspected |

### P4-A4-006

| Field | Content |
| --- | --- |
| ID | P4-A4-006 |
| Severity | High |
| Category | Observability |
| Location | `src/domains/discovery/services/search-run-executor.service.ts:205`; `src/domains/discovery/adapters/search-provider.port.ts:27`; `web/src/routes/searches/run-detail.tsx:29,74-78` |
| Evidence | Executor calls `provider.search(req)` with no `AbortSignal` (P3-A3-004). A hung call never returns, so `failExecution` never runs and `SearchRun.error` stays null. Run detail keeps `status: running` and polls every 2 s. Processor does not log `runId`. |
| Rule broken | `scalability.md` Observability: last error on the run. Outside services: every call has a timeout. |
| Impact | **Now:** one hung call occupies 1 of 2 search slots; the run stays “Running” with no error. **10×:** a vendor hang looks like a long run on every affected profile until someone reads logs. |
| Fix | Pass `AbortSignal.timeout(...)` into every `search()`. Treat abort as retryable so `failExecution` / consecutive-failure `finish` can record “timed out”. |
| Effort | S |
| Verified | Suspected |

### P4-A4-007

| Field | Content |
| --- | --- |
| ID | P4-A4-007 |
| Severity | High |
| Category | Observability |
| Location | `prisma/schema.prisma:849-853`; `src/domains/jobs/domain/hiring-contact.ts:3`; `src/domains/jobs/services/hiring-contacts.processor.ts:13-14`; `src/domains/jobs/services/hiring-contacts.service.ts:255-262` |
| Evidence | `HiringContactStatus` is only `found` \| `none`. There is no `failed`, `queued`, or `lastError`. The processor calls `resolve` with no try/catch and writes nothing on throw. After 4 attempts the posting still has `hiringContact: null`. Contrast: crawl writes `Site.lastError`. |
| Rule broken | `scalability.md` Observability: each lookup records status and last error |
| Impact | **Now:** Apollo 429/timeouts look identical to “never queued”. **10×:** thousands of pending rows; no way to separate in-flight, retrying, and dead jobs without Redis. |
| Fix | Persist `queued` / `running` / `failed` + last error on the posting or hiring-contact row. Processor catch writes the error. UI: Failed + reason + Try again. |
| Effort | M |
| Verified | Suspected |

### P4-A4-008

| Field | Content |
| --- | --- |
| ID | P4-A4-008 |
| Severity | High |
| Category | Observability |
| Location | `src/domains/jobs/services/hiring-contacts.service.ts:255-262`; `src/domains/jobs/services/company-jobs.service.ts:118-127`; contrast `src/domains/extraction/services/backfill.service.ts:59` |
| Evidence | Hiring-contact jobs use `jobId: contact-${postingId}` and `removeOnFail: 500`. Company-jobs use `company-jobs-${siteId}` and `listing-${hitId}`, same. Enqueue treats `queue.add` success as queued and does not inspect whether BullMQ kept an existing failed job. Backfill reads already use `removeOnFail: true`. Visibility half of P3-A3-028. |
| Rule broken | Idempotent job ids must not block a legitimate retry. Admin must see what happened without logs. |
| Impact | **Now:** one failed site read or contact lookup stays stuck; the UI still says queued/reading. **10×:** “Find hiring contacts” / “Read all” keep reporting queued counts that never run. |
| Fix | `removeOnFail: true`, or a new id after terminal failure. Return whether a new job was actually added. Persist last error (P4-A4-007, 009). |
| Effort | S |
| Verified | Suspected |

### P4-A4-009

| Field | Content |
| --- | --- |
| ID | P4-A4-009 |
| Severity | High |
| Category | Observability |
| Location | `prisma/schema.prisma:487-502`; `src/domains/jobs/services/company-jobs.processor.ts:30-36`; `src/domains/jobs/services/company-jobs.service.ts:118-127` |
| Evidence | `CompanyJobRead` has `status` (`done` / `no_jobs` / `failed`), `note`, `sources`, `readAt`. There is no queued/running/`lastError`. A board `JobSourceError` is stored as a failed source line after `store()`. The processor does not catch. Unexpected throws fail the BullMQ job before `reads.save`, so the previous read (or none) stays. Listing reads save only at the end of a successful pass. Listing reads have no admin screen. |
| Rule broken | Each job records status and last error for the admin |
| Impact | **Now:** a crashed read looks like “still reading” or like the last good read. **10×:** silent stale job lists; admin cannot tell robots/timeout/crash from “no jobs”. |
| Fix | Write `queued`/`running` at enqueue; on processor failure upsert `status: failed` + last error. Show status, note, and last error on the card. Surface listing-read failures. |
| Effort | M |
| Verified | Suspected |

### P4-A4-010

| Field | Content |
| --- | --- |
| ID | P4-A4-010 |
| Severity | High |
| Category | Observability |
| Location | `src/domains/outreach/dto/outreach.dto.ts:74-75`; `docs/api/openapi.yaml:6868-6877`; `web/src/routes/outreach/draft-queue.tsx:52-54` |
| Evidence | `ListDraftsQuery.status` is `@IsIn(["pending", "approved", "rejected", "sent", "cancelled"])`. OpenAPI `OutreachDraftStatus` includes `sending` and `failed`. The queue `<select>` offers Sending and Failed. Global `ValidationPipe` rejects unknown enum values with 422. |
| Rule broken | OpenAPI is the contract. `scalability.md` Observability: last error visible without reading logs. |
| Impact | **Now:** an admin who opens Failed or Sending gets an error state. Failed `lastError` is stored, but the queue cannot load that page. Sending is off today, so the incident path is latent. **10×:** the two filters an operator needs during a send incident are the two the API refuses. |
| Fix | Add `sending` and `failed` to `ListDraftsQuery`. E2E: list each status, including a failed draft whose `lastError` is returned. |
| Effort | S |
| Verified | Suspected |

### P4-A4-011

| Field | Content |
| --- | --- |
| ID | P4-A4-011 |
| Severity | High |
| Category | Observability |
| Location | `src/domains/outreach/services/sending.service.ts:89-92,102-104,118`; `src/domains/outreach/infrastructure/prisma-outreach.repository.ts:342-347`; `web/src/routes/outreach/campaigns.tsx:313-320`; `web/src/routes/outreach/draft-queue.tsx:52,179-182` |
| Evidence | After claim, status is `sending` and `lastError` is cleared. Tick selects only `approved`. A worker crash leaves the row in `sending` with no error text. Campaign card prints pending, approved, rejected, sent, failed — not `counts.sending`. Queue lastError banner ignores `status === "sending"`. Combined with P4-A4-010, the Sending filter 422s. Visibility half of P3-A3-030. |
| Rule broken | `scalability.md` Observability: each job records status and last error |
| Impact | **Now:** sending is off; a stuck row would be rare and invisible on Campaigns. **10× / several workers:** stuck `sending` rows accumulate. Operators cannot tell a live Gmail call from a crash leftover. |
| Fix | Show `counts.sending` on the campaign card. Allow the Sending filter. Treat `sending` older than the Gmail timeout as stuck. Re-queue as in P3-A3-030. |
| Effort | M |
| Verified | Suspected |

### P4-A5-001

| Field | Content |
| --- | --- |
| ID | P4-A5-001 |
| Severity | High |
| Category | Security |
| Location | `src/domains/projects/domain/project-config.schema.ts:164-171`; `src/domains/compliance/domain/region-policy.ts:99-128`; `src/domains/projects/infrastructure/project.mapper.ts:14`; `config/schema/project.schema.json:68` |
| Evidence | EU/UK `generic_inboxes_only` is a Zod refine in `projects`. `decidePolicy` returns `full` when the matching setting is enabled and `full`. It never re-asserts Decision 0006. JSON Schema enumerates `full` \| `generic_inboxes_only` with no EU/UK constraint. The mapper casts stored JSON without `projectConfigSchema.parse`. Same lock as P1-A1-004 / P2-A2-011. |
| Rule broken | Decision 0006; CLAUDE.md fail-closed; policy belongs in `compliance` |
| Impact | **Now:** the lock holds while every writer goes through Zod, and warehousejobs YAML is correct. **10× projects:** a JSON Schema editor, a hand-edited `projects.config` row, or a schema split that drops the refine lets EU/UK `full` through `decidePolicy`. |
| Fix | Keep region settings on Project. Clamp EU/UK in `decidePolicy` until counsel signs off. Re-parse stored JSON in the mapper. Encode the lock in JSON Schema or document that the editor schema is incomplete. |
| Effort | S |
| Verified | Suspected |

### P4-A5-002

| Field | Content |
| --- | --- |
| ID | P4-A5-002 |
| Severity | High |
| Category | Security |
| Location | `src/domains/outreach/services/drafts.service.ts:217-241`; `src/domains/outreach/domain/eligibility.ts:20-29`; `src/domains/outreach/services/sending.service.ts:270` |
| Evidence | `review(..., "approve")` loads a suppression matcher and cancels a blocked address. It never calls `checkEligibility`. Create (`drafts.service.ts:138`) and send (`sending.service.ts:270`) do. Automatic mode approves through the same `review`. Same gap as P2-A2-012. |
| Rule broken | CLAUDE.md: every contact passes eligibility when a draft is created, when it is approved, and immediately before send |
| Impact | **Now:** a draft can be approved after the region snapshot, reply flag, or recontact window changed, and only fail at send. **10× drafts:** the approval queue fills with contacts eligibility would refuse. |
| Fix | On approve, gather the same facts as create/send and call `checkEligibility`. Keep the suppression cancel path. |
| Effort | S |
| Verified | Suspected |

### P4-A5-003

| Field | Content |
| --- | --- |
| ID | P4-A5-003 |
| Severity | High |
| Category | Security |
| Location | `src/domains/outreach/services/drafts.service.ts:375-376`; `src/domains/outreach/services/sending.service.ts:263-268` |
| Evidence | Missing `companyId` returns `"full"`. Comment: fresh postings are US-only today. A failed `getCompany` correctly falls back to `generic_inboxes_only`. `decidePolicy` treats unknown country as generic inboxes only. Same fail-open as P1-A1-009. |
| Rule broken | CLAUDE.md fail-closed; Decision 0006 |
| Impact | **Now:** US-only launch hides this. **10× / EU sources:** a named person with no company row can be drafted, approved, and sent as full personal data. |
| Fix | Default missing `companyId` to `generic_inboxes_only`, or resolve policy through `decidePolicy` before eligibility. |
| Effort | S |
| Verified | Suspected |

### P4-A5-004

| Field | Content |
| --- | --- |
| ID | P4-A5-004 |
| Severity | High |
| Category | Security |
| Location | `package.json`; `package-lock.json` (`effect`, `@prisma/config`, `prisma`); `Dockerfile` Prisma CLI copy; `npm audit --omit=dev` re-run 2026-12-19 |
| Evidence | Orchestrator re-ran `npm audit --omit=dev`: 8 vulnerabilities (5 moderate, 3 high). High chain: `effect` `<=3.22.0` GHSA-7589-6fvf-x4pw (ReDoS in `Schema.TemplateLiteral`) via `@prisma/config` via `prisma@7.10.1`. npm’s suggested fix is `prisma@6.12.0`, a breaking downgrade. Constitution requires Prisma 7. Production image copies the Prisma CLI for `migrate deploy`. |
| Rule broken | `security.md` dependency alerts triaged, not ignored. Do not follow a Prisma 6 downgrade. |
| Impact | **Now:** ReDoS in Effect schema regex, reachable wherever Prisma CLI/config loads Effect. Runtime `@prisma/client` path was not traced into `effect` in this pass. **10×:** same package on every deploy. CI `npm ci --no-audit` does not fail on this High. |
| Fix | Stay on Prisma 7. Wait for a 7.x line that lifts `effect` above 3.22.0, or confirm Prisma 7 no longer loads the vulnerable API. Add an audit signal in CI that does not auto-downgrade. |
| Effort | M |
| Verified | Suspected |

### P4-A4-012

| Field | Content |
| --- | --- |
| ID | P4-A4-012 |
| Severity | Medium |
| Category | Observability |
| Location | `src/core/health/health.service.ts:36-42`; `src/core/storage/storage.service.ts:81`; `src/core/logging/logging.module.ts:18-19`; `src/core/database/domain-event-dispatcher.service.ts:64` |
| Evidence | Database `SELECT 1` and storage `HeadBucket` have no timeout; Redis ping does. Request id is not returned on the response. Domain-event processor logs nothing on start/success. Dispatcher logs handler failures with event id and message, no stack. |
| Rule broken | Every outside call has a timeout. Operators must be able to quote a request id. |
| Impact | **Now:** a hung Postgres or R2 probe holds `/api/health` until the platform timeout. An admin cannot copy a request id from the browser. **10×:** more probes and more 5xx; incident join stays manual. |
| Fix | Timeout DB and storage probes. Return the request id on every API response. Log job start/fail with event id and attempt. |
| Effort | S |
| Verified | Suspected |

### P4-A4-013

| Field | Content |
| --- | --- |
| ID | P4-A4-013 |
| Severity | Medium |
| Category | Observability |
| Location | `src/domains/discovery/services/search-runs.processor.ts`; `directed-searches.processor.ts`; `site-crawls.processor.ts`; `hiring-contacts.processor.ts`; `search-run-executor.service.ts:187` |
| Evidence | Processors omit run/site/job ids on start, success, or throw. Per-query `SearchExecution.error` is stored and not on any HTTP route. A completed run only says `"N search(es) failed"`. Directed page failures log a URL; the run note only counts them. |
| Rule broken | Trace a job with ids. Last error visible without logs. |
| Impact | **Now:** one nightly profile; logs are greppable by time. **10×:** more concurrent runs; a failure line without `runId` cannot be joined to the UI row. |
| Fix | Log `runId` / `siteId` / `job.id` on processor start and fail. Expose per-query errors on run detail, or include the first failure text on the run. |
| Effort | S |
| Verified | Suspected |

### P4-A4-014

| Field | Content |
| --- | --- |
| ID | P4-A4-014 |
| Severity | Medium |
| Category | Observability |
| Location | `src/domains/projects/services/project-config-loader.service.ts`; `web/src/routes/settings/audit.tsx`; `src/core/audit/audit-log.controller.ts` |
| Evidence | Unknown `metro_list` names still load; discovery later skips the profile in logs only. Reload UI reports the slug as updated. Audit records access, reload, send, search start, and Apollo company-job credits. The log UI lists action and target only, so `after` (rejected files, denial reason, credits) is hidden. Hiring-contact Apollo spend is on the Providers card, not the audit log. |
| Rule broken | Usability: refusals say why. Observability: admin sees what happened without logs. |
| Impact | **Now:** one project; a typo in the list name looks like a successful reload. **10+ projects:** the same silent skip repeats; audit `after` stays hidden. |
| Fix | Reject unknown location lists at reload. Show audit `after` on the audit screen. Record hiring-contact Apollo spend on the audit log. |
| Effort | S |
| Verified | Suspected |

### P4-A4-015

| Field | Content |
| --- | --- |
| ID | P4-A4-015 |
| Severity | Medium |
| Category | Observability |
| Location | `src/domains/outreach/services/sending.service.ts:180-188`; `src/domains/outreach/services/sync.service.ts`; `src/domains/outreach/services/draft-generation.service.ts:20` |
| Evidence | Permanent send fail writes `lastError` and does not log. Sync history-expired warn uses mailbox email. Generation stuck after 30 min still disables Create drafts. Tick skip reasons are unlogged. |
| Rule broken | Observability: ids not emails where possible; last error visible. |
| Impact | **Now:** sending is off; generation of hundreds of drafts usually finishes. **10×:** serial Claude can exceed 30 min (P3-A3-014); operators cannot see why a tick skipped a mailbox. |
| Fix | Log permanent send fails with draft id. Log mailbox id, not email. Surface stuck generation with the error. Log tick skip reasons at debug. |
| Effort | S |
| Verified | Suspected |

### P4-A5-005

| Field | Content |
| --- | --- |
| ID | P4-A5-005 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/admin-access/services/access-policy.service.ts:8,21,25-27`; `src/core/auth/admin-session.guard.ts:14,35-38`; `src/core/config/env.schema.ts`; `src/domains/outreach/controllers/public-links.controller.ts:20-30` |
| Evidence | Access-rule cache is 5 s and in-process (P3-A3-032). Guard comment says removal takes effect immediately. Production startup requires `SESSION_SECRET` present, not length ≥ 32; public-link HMAC uses whatever non-empty value is set. Media-kit GET does not set `Cache-Control: no-store`; unsubscribe does. Automation-on is enforced in the service, not with `@SuperAdmin()`. |
| Rule broken | `security.md` Authentication: removal takes effect on the next request. Public pages: `Cache-Control: no-store`. Fail closed at startup. |
| Impact | **Now:** one API replica; local writes drop the cache. **Several replicas:** a removed admin can keep calling another replica for up to 5 s. A short HMAC key can boot. A cached media-kit redirect can outlive a rotated token. |
| Fix | Drop or share the policy cache. Require `SESSION_SECRET` length at startup. Set `no-store` on media-kit responses. Put `@SuperAdmin()` on the automation switch if the route is the only gate. |
| Effort | S |
| Verified | Suspected |

### P4-A5-006

| Field | Content |
| --- | --- |
| ID | P4-A5-006 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/outreach/services/drafts.service.ts:380-382`; `src/domains/outreach/domain/eligibility.ts:23-24`; `src/domains/crawling/adapters/page-renderer.ts:35-46` |
| Evidence | Eligibility uses stored `Company.personalData`. Leads does not subscribe to `ProjectConfigChanged`. Tightening a region in YAML does not refresh the snapshot. `personal` is “has a name”; an unnamed personal address can pass generic-only. After polite fetch, headless `page.goto` does not call `PoliteFetchService` for document/script/XHR. |
| Rule broken | Decision 0006; Decision 0005 robots always on |
| Impact | **Now:** ingest usually drops unnamed personal emails; one project, rare YAML edits. **10×:** send-time checks can lag live YAML; script-only pages can fetch assets robots would refuse. |
| Fix | Re-run `decidePolicy` at draft, approve, and send. Refuse a non-generic address when `personalData !== "full"`. Route headless document loads through the polite fetcher or an equivalent robots check. |
| Effort | M |
| Verified | Suspected |

### P4-A5-007

| Field | Content |
| --- | --- |
| ID | P4-A5-007 |
| Severity | Medium |
| Category | Security |
| Location | `package.json:71`; `node-html-parser@7.1.0` → `css-what@6.2.2`; `bullmq@5.81.6` → `semver@7.8.5`; `.github/actions/setup-api/action.yml:17` |
| Evidence | Orchestrator `npm audit --omit=dev`: moderate `css-what` (GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942, GHSA-9j36-46c5-8qff) via `node-html-parser`, used on crawled HTML. Moderate `semver` ReDoS GHSA-rfgr-cjwv-66j6 via BullMQ. CI install is `npm ci --no-audit --no-fund`. `security.md` already records missing Dependabot. |
| Rule broken | Dependency alerts triaged. Crawled HTML is untrusted. |
| Impact | **Now:** CPU exhaustion if attacker-controlled HTML or version ranges reach the vulnerable parsers. **10×:** more crawled pages and more queue traffic. CI will not fail on these moderates or on P4-A5-004. |
| Fix | Bump `css-what` / `node-html-parser` without an unreviewed major if a patched 7.x exists; otherwise plan the parser major. Bump BullMQ’s `semver` pin when a 5.x release allows it. Add Dependabot and a CI audit that does not auto-apply breaking fixes. |
| Effort | M |
| Verified | Suspected |

### P4-A5-008

| Field | Content |
| --- | --- |
| ID | P4-A5-008 |
| Severity | Medium |
| Category | Maintenance |
| Location | `package.json:8`; `.nvmrc:1`; `Dockerfile:5`; `config/schema/project.schema.json`; `scripts/check-config.ts` |
| Evidence | `engines.node` is `>=22`. `.nvmrc`, Docker, and CI are 24. Generated JSON Schema drops every Zod refine; CI runs `config:check` and never diffs the editor schemas. Current YAML still matches Zod. |
| Rule broken | Documented runtime should be the engine floor. Config contract should match the validator that actually loads YAML. |
| Impact | **Now:** `npm ci` on Node 22 succeeds while production runs 24. An editor using JSON Schema can write EU/UK `full`. **10× projects:** more YAML files, more editor drift. |
| Fix | Set `engines.node` to the Node 24 line (or `>=24`). Diff generated JSON Schema in CI, or stop treating it as the runtime contract. |
| Effort | S |
| Verified | Suspected |

### P4-A4-016

| Field | Content |
| --- | --- |
| ID | P4-A4-016 |
| Severity | Medium |
| Category | Maintenance |
| Location | `test/` (no logging spec); `test/unit/domains/discovery/`; `test/unit/domains/outreach/outreach-sending-services.spec.ts`; `test/e2e/hiring-contacts.e2e-spec.ts`; `web/` coverage config |
| Evidence | G7: no test imports `LoggingModule` or asserts redaction / request id. Search hang/timeout untested. Send pacing after a finished send is tested; a second tick while a draft is still `sending` is not. Hiring-contact HTTP spend is tested for success, without estimate/confirm. Web tests do not assert loading states. No 80% web coverage gate. Two-relay `SKIP LOCKED` and the 5 s outbox timeout are untested. |
| Rule broken | CLAUDE.md Testing: acceptance covered by tests. Observability controls that are untested can regress silently. |
| Impact | **Now:** CI can stay green while P4-A4-002, P3-A3-004, and P3-A3-015 remain. **10×:** the same gaps hide regressions after a pino, Nest, or BullMQ upgrade. |
| Fix | Add the missing tests named in G7. Do not treat a missing test as a production defect by itself; treat it as the lock for the High findings above. |
| Effort | M |
| Verified | Suspected |

### Lower findings kept for Phase 6

| ID | Severity | Location | Summary |
| --- | --- | --- | --- |
| P4-A4-017 | Low | `logging.module.ts:21` | Health auto-log ignore is exact `/api/health`; a query string would be logged. |
| P4-A4-018 | Low | `project-config-loader.service.ts` catch | Reload rejection is returned on HTTP and not logged. Persistence errors are labelled as YAML. |
| P4-A4-019 | Low | `providers.controller.ts`; Providers page | Providers hash and loaded-at are not shown after boot. |
| P4-A4-020 | Low | hiring-contact / company-jobs logs | G4 logs do not print emails; hiring-contact jobs log no posting id. Credits on `none` are hidden; company-jobs Apollo `runId` is null so spend misses `byRun`. |
| P4-A4-021 | Low | `web/src/lib/api-client.ts` | API client has no default timeout. |
| P4-A5-009 | Low | `package.json` `@nestjs/*` 11.2.12 | Patch 11.2.14 is wanted. Nest 12 is out of the current constitution until an owner decision. |
| P4-A5-010 | Low | `@types/node` 22 vs Node 24 | Typecheck uses Node 22 lib defs on a Node 24 process. |
| P4-A5-011 | Low | `web/package.json` | No `engines` field. |
| P4-A5-012 | Low | `@nestjs/schedule` | Direct dependency with no `ScheduleModule` caller. |
| P4-A5-013 | Low | `@radix-ui/react-dialog` | Declared in `web/package.json`; no `web/` import. |
| P4-A5-014 | Low | Decision 0001 `legacy-v0` tag | Tag absent locally and on origin. |
| P4-A5-015 | Low | `.dependency-cruiser.cjs` | Legacy import rule is `src/` only; `web/` is outside `npm run depcruise`. |
| P4-A5-016 | Low | extraction / fetch barrels | `formatAddress` and `defaultTransport` re-exported with no barrel importer. |
| P4-A5-017 | Low | `semantic-release` → `tar` | Full-tree High on the release toolchain, not the API runtime image. |
| P4-A5-018 | Info | `legacy/` imports | Decision 0001 import ban holds. |
| P4-A4-022 | Info | pipeline / reporting / data-exchange | No ops surface until those product phases. |
| P4-A5-019 | Info | auth session/CSRF/HMAC | Largely matches `security.md`; residual gaps are P4-A4-002 and P4-A5-005. |

---

## Counts (deduped)

| Severity | Count |
| --- | --- |
| Critical | 0 |
| High | 15 |
| Medium | 9 |
| Low | 14 |
| Info | 3 |
| **Total** | **41** |

Raw passes recorded more than 100 rows. Overlaps merged: OAuth/HMAC log leak (A4-G1-002 / A5-AUTH-001); search and directed poison visibility (A4-G3-001 / 002); G7 test gaps folded into P4-A4-016; Phase 1–3 repeats kept only where Phase 4 adds visibility or a live re-check.

---

## Open questions

1. Confirm in Phase 5 that pino-http writes `req.query.code` on a live OAuth callback (serializer source says yes; not reproduced here).
2. Should public `/api/health` stay dependency-only while worker/outbox/queue lag live on a private admin route?
3. Does Prisma 7.10.1 load the vulnerable `effect` API at runtime, or only in the CLI?
4. Owner: bump Node `engines` to 24, and whether Nest 12 / Prisma 8 / BullMQ 6 are in scope before Phase 6.
5. Replica counts are still unknown. P4-A4-003 and P4-A5-005 are worse with several replicas.

---

## Next

Phase 5 — Verification (V). Re-open every High/Critical finding from phases 2–4 at the cited file and line. Wait for the owner to say go.
