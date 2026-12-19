# A2 — SOLID & SRP — G4 Jobs

Phase 2 Design conformance. Read-only. Date: 2026-12-19.

Calibration: `src/domains/projects/domain/project-config.schema.ts`. Standards: `solid.md`, `modules.md`. Phase 1: P1-A1-005, P1-A1-006, P1-A1-010.

Load now / 10×: 500–1,000 leads/week → 10,000; 1 project → 10+.

Verified: **Suspected** on every finding (Phase 5 verifies).

---

## Files read (20)

`jobs.module.ts`, `index.ts`, `jobs.tokens.ts`, `services/company-jobs.service.ts` (715), `services/hiring-contacts.service.ts` (273), `services/job-postings.service.ts` (96), `services/jobs.handlers.ts` (53), `services/company-jobs.processor.ts` (38), `services/hiring-contacts.processor.ts` (16), `domain/job-posting.ts` (83), `domain/company-jobs.ts` (192), `domain/hiring-contact.ts` (54), `repositories/job-posting.repository.ts` (36), `repositories/hiring-contact.repository.ts` (17), `infrastructure/prisma-job-posting.repository.ts` (168), `infrastructure/prisma-hiring-contact.repository.ts` (90), `infrastructure/prisma-company-job-read.repository.ts` (42), `controllers/company-jobs.controller.ts` (56), `controllers/job-postings.controller.ts` (51), `dto/jobs.dto.ts` (76).

Also sampled for harm: `discovery/index.ts`, `test/unit/domains/jobs/company-jobs.spec.ts` constructor, `src/domain-modules.ts`.

Grep: single-letter names in `src/domains/jobs`; `from "@domains/discovery"`; BullMQ in services; Prisma only in `infrastructure/`.

---

## Company-jobs god-service: **CONFIRMED** (P1-A1-010)

Line count alone is a flag. Harm is the distinct jobs below, each a separate reason to change, plus 10 public methods, 14 constructor deps, and a unit test that constructs 14 collaborators (`company-jobs.spec.ts:174–189`).

| # | Responsibility | Lines | Why it is a separate job |
| --- | --- | --- | --- |
| 1 | Queue enqueue (site, domain, project, listing) | 113–165 | BullMQ job ids, attempts, backoff, `crawler.company_jobs.enabled` |
| 2 | Listing-page read + employer grouping | 167–227 | Decision 0018 skip-unknown-employer; crawl next |
| 3 | Directed board posting without domain | 229–243 | Resolve employer, save, crawl |
| 4 | Site-read orchestration | 245–283 | Load crawled pages, detect boards, store per project |
| 5 | Stored company-jobs query | 285–302 | Last `CompanyJobRead` + open postings |
| 6 | Apollo estimate + confirmed spend + audit | 304–395 | Decision 0018 spend; maps Apollo jobs to `RawPosting` |
| 7 | Careers / company-site HTML reader | 399–450, 698–715 | Storage HTML, `PageReader`, job-page follow, completeness |
| 8 | Board adapter reader (discovery registry) | 452–510 | `JobSourceDetector` + `JobSourceRegistry.build` + robots |
| 9 | Board HTML fallback reader | 512–564 | Pages when no feed; renderer hint |
| 10 | Persist postings, close missing, save read | 567–637 | `companyPosting` + `decidePolicy` + `closeMissing` |
| 11 | Project title/freshness/region rules | 641–661 | `ProjectsService.getConfig` |
| 12 | Employer domain resolve + register crawl | 663–696 | `listing_domains`, leads name match, `SitesService.registerFromHit` |

Public methods (10, flag >7): `enqueue`, `enqueueDomain`, `enqueueProject`, `enqueueListing`, `readListing`, `saveBoardPosting`, `readSite`, `companyJobs`, `apolloEstimate`, `findInApollo`.

Constructor (14, flag >5): `JobPostingsService`, `CompanyJobReadRepository`, `ProjectsService`, `SitesService`, `LeadsService`, `JobSourceRegistry`, `JobSourceDetector`, `EnrichmentService`, `PageReader`, `StorageService`, `ProvidersConfigService`, `AuditService`, BullMQ `Queue`, clock.

Functions over 40 lines: `readListing` 172–227 (56), `readSite` 246–283 (38, under), `findInApollo` 312–395 (84), `readOwnSite` 400–450 (51), `readBoard` 456–510 (55), `readBoardPages` 513–564 (52).

The class both orchestrates, does I/O (`PageReader`, `StorageService`, queue), and holds mapping/policy (`findInApollo` Apollo→`RawPosting`, `storeSource` region callback). That matches `solid.md` SRP flag “a service that both orchestrates *and* does I/O *and* holds rules.”

---

## Another `project-config.schema.ts`?

| File | Verdict |
| --- | --- |
| `project-config.schema.ts` | Still the canonical god-schema. Jobs reads `directed_searches` and `hiring_contacts.titles` from it. |
| `company-jobs.service.ts` | **Yes, as a local god-service.** One unit knows discovery adapters, crawling pages, leads, enrichment spend, compliance policy, storage, and jobs persistence. Every Task 5.7a change lands here. |
| `company-jobs.ts` | Borderline cousin: HTML link parse, job-URL heuristics, posting keep-rules, `CompanyJobRead` types. 192 lines, one aggregate, but two jobs (parse vs map). |
| `hiring-contacts.service.ts` | Not a god-file. One waterfall for one aggregate. `resolve` is too long (see 004). |
| `jobs.dto.ts` | One DTO file for two controllers. Acceptable for a context of this size. |

---

## Checklist answers

### Processors thinness

- `hiring-contacts.processor.ts:13–15`: **thin**. One call: `contacts.resolve(job.data.postingId)`. Concurrency hardcoded `2`.
- `company-jobs.processor.ts:30–37`: **almost thin**. Dispatches on `job.name` (`READ_LISTING` vs site), casts `job.data`, then one service call. Concurrency starts at `2`, then `onApplicationBootstrap` sets `crawler.company_jobs.concurrency`. Business rules stay in the service. The name switch is an OCP flag if a third job type is added.

### Domain importing discovery

**Confirmed.**

- `domain/job-posting.ts:1` runs `freshWindow` from `@domains/discovery`.
- `domain/company-jobs.ts:3–12` runs `canonicalJobUrl`, `scorePosting`, `postedDay`, `postingContact`, `genericContactOnly`, `excerptOf`.
- `company-jobs.service.ts:12–29` also runs discovery parsers, `scorePosting`, `freshWindow`, `JobSourceRegistry`, `JobSourceDetector`.
- `job-postings.service.ts:5` imports only the `JobPostingFoundPayload` type (acceptable event payload).

Jobs cannot change freshness or keep-rules without discovery. Confirms P1-A1-005.

### Controllers

- `CompanyJobsController`: thin. Each method one `CompanyJobsService` call. Imports `CreditEstimate` from enrichment for the return type.
- `JobPostingsController.list` (16–30): maps query DTO to filter (empty-string strip). Edge mapping, not a rule.
- `JobPostingsController.findOne` (42–45): **two** service calls (`hiringContacts.resolve` then `postings.get`). Breaks “call one service method.”

### Repository ISP

Ports are small: `JobPostingRepository` 5 methods, `HiringContactRepository` 5, `CompanyJobReadRepository` 2. Under the ~8 flag.

File SRP: `repositories/job-posting.repository.ts` exports **two** ports (`JobPostingRepository` and `CompanyJobReadRepository`). `CompanyJobsService` imports the read port from the posting file (`company-jobs.service.ts:44`).

`JobPostingsService` injects `HiringContactRepository` only to join views (`views`, 83–94). `HiringContactsService` injects `JobPostingRepository` for `findById` instead of `JobPostingsService`.

Prisma stays in `infrastructure/`. Mappers are inline (`toJobPosting`, `toContact`), not `*.mapper.ts`. `PrismaJobPostingRepository.save` (34–65) holds identity/merge rules (directed origin wins) that belong in domain.

### NestJS roles

- One feature module + worker companion: **yes** (`JobsModule`, `JobsWorkerModule`).
- Tokens + `useClass`: **yes**.
- `forwardRef`: none. `@Global`: none. `process.env`: none in jobs.
- Controllers registered on `JobsModule`. Worker still imports `JobsModule` via `DOMAIN_MODULES` (`domain-modules.ts:24`), so HTTP controllers construct on the worker (P1-A1-007).
- `exports: shared` includes three repository tokens (`jobs.module.ts:28–35,54`). Outreach imports `JobPostingsService` only. Confirms P1-A1-011 for jobs.
- Barrel exports `HiringContactsService` and `CompanyJobsService`; no other context imports them.
- Handlers live in `services/jobs.handlers.ts`, not `events/` (folder layout).
- Services inject BullMQ `Queue` (`company-jobs.service.ts:1–3,109`; `hiring-contacts.service.ts:1–3,38`). DIP: services should depend on a jobs queue port.
- `JobsModule` imports `DiscoveryModule` so company-jobs can inject registry/detector. Confirms P1-A1-006.

### Hiring-contacts and job-postings (not god-services)

- `HiringContactsService`: 273 lines (flag >250), 6 public methods, 8 constructor deps. `resolve` is 81–253 (173 lines): four lookup steps, leads writes, Apollo spend. Harm is the long function and mixed writes, not a second god-service.
- `JobPostingsService`: 96 lines, 6 public methods, 6 constructor deps (flag >5). Cohesive posting store + suppression + view join. Constructor flag only.

---

## Single-letter names

`solid.md`: names are words, except conventional loop indexes. Jobs uses single letters as parameters, locals, and callback args throughout.

| File | Examples (line) |
| --- | --- |
| `company-jobs.service.ts` | `d` 155, 646, 675; `p` 173, 281, 318, 569; `s` 177, 579; `r` 201, 421, 534, 580, 704; `f` 233; `l` 272; `b` 274, 277, 456, 513; `j` 323; `n` 371; `c` 410, 684 |
| `company-jobs.processor.ts` | `d` 32 |
| `job-postings.service.ts` | `p` 33, 69; `d` 40, 84; `v` 43; `q` 53; `r` 84, 89 |
| `hiring-contacts.service.ts` | `p` 48, 152, 190, 270; `c` 92 |
| `job-posting.ts` | `p` 79 |
| `company-jobs.ts` | `a` 56; `l` 86; `u` 87; `s` 191 |
| `hiring-contact.ts` | `d` 42 |
| `hiring-contact.repository.ts` | `c` 7 |
| `prisma-job-posting.repository.ts` | `d` 8, 34; `r` 10, 71, 86; `m` 52; `f` 91; `s` 98 |
| `prisma-hiring-contact.repository.ts` | `r` 9, 21, 28, 74; `c` 31 |
| `prisma-company-job-read.repository.ts` | `r` 12, 31 |
| `company-jobs.controller.ts` | `q` 23, 43 |
| `job-postings.controller.ts` | `q` 16; `v` 18 |

Harm: `readListing` / `store` / `readBoard` reuse `p`, `s`, `r`, `b` for project rules, source read, store result, and board. A 10× change in those methods is harder to review. DTO field `q` is the list search query (API name), not a local.

---

## Findings

### P2-A2-G4J-001

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-001 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/jobs/services/company-jobs.service.ts:1–715` (constructor 96–111; public methods listed above) |
| Evidence | 715 lines; 10 public methods; 14 constructor deps; 12 distinct responsibilities (table above). Unit test builds 14 collaborators (`company-jobs.spec.ts:174–189`). Orchestrates, does I/O, and maps Apollo/policy in one class. |
| Rule broken | `solid.md` file >250, class >7 methods, constructor >5; orchestrate + I/O + rules. Confirms P1-A1-010. |
| Impact | Now: every company-jobs change lands here. At 10× sites this is the hardest unit to test and the company-jobs bottleneck. |
| Fix | Split: enqueue/orchestration; careers reader; board reader behind a jobs port; Apollo confirmed-spend; `CompanyJobRead` persistence. Keep the processor thin. |
| Effort | L |
| Verified | Suspected |

### P2-A2-G4J-002

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-002 |
| Severity | High |
| Category | DIP / domain boundary |
| Location | `domain/job-posting.ts:1`; `domain/company-jobs.ts:3–12`; `company-jobs.service.ts:12–29` |
| Evidence | Jobs domain **runs** `freshWindow`, `scorePosting`, `canonicalJobUrl`, contact/excerpt helpers from discovery. Service also runs HTML parsers and `JobSourceRegistry` / `JobSourceDetector`. |
| Rule broken | DIP; `modules.md` barrel is necessary but not sufficient. Confirms P1-A1-005. |
| Impact | Now: jobs cannot change posting keep-rules or freshness without discovery. At 10× origins, a discovery parser change is a jobs incident. |
| Fix | Jobs owns posting identity, scoring, URL canonicalisation, and freshness (or a jobs port). Discovery publishes event payloads; jobs maps them. |
| Effort | L |
| Verified | Suspected |

### P2-A2-G4J-003

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-003 |
| Severity | High |
| Category | DIP / module |
| Location | `jobs.module.ts:5,49`; `company-jobs.service.ts:102–103,461–467` |
| Evidence | `JobsModule` imports `DiscoveryModule`. Service injects concrete `JobSourceRegistry` and `JobSourceDetector` and calls `registry.build` / `detector.detect`. |
| Rule broken | Decision 0004 ports in the owning context; design map: jobs consumes discovery **events**. Confirms P1-A1-006. |
| Impact | Now: company-job reads are a second discovery runtime inside jobs. At 10× sites, adding an adapter is a jobs compile dependency. |
| Fix | Jobs owns a company-job source port. Discovery keeps directed-run adapters. Export only query services from discovery. |
| Effort | L |
| Verified | Suspected |

### P2-A2-G4J-004

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-004 |
| Severity | Medium |
| Category | SRP |
| Location | `hiring-contacts.service.ts:31–40,81–253` |
| Evidence | File 273 lines; constructor 8 deps; `resolve` 173 lines runs four lookup steps, writes leads via `saveHiringContact`, and spends Apollo credits. |
| Rule broken | `solid.md` file >250, constructor >5, function >40 lines. |
| Impact | Now: a fifth contact source edits the same waterfall. At 10× fresh postings, this function is the hiring-contact bottleneck and mixes cache, leads writes, and paid lookup. |
| Fix | Keep one service. Extract each lookup step to a named function or strategy. `resolve` orchestrates. Leads writes stay behind `LeadsService`. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G4J-005

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-005 |
| Severity | Medium |
| Category | Thin controller |
| Location | `controllers/job-postings.controller.ts:42–45` |
| Evidence | `findOne` calls `hiringContacts.resolve(id, { force: true })` then `postings.get(id)`. Controller injects two services. |
| Rule broken | `modules.md` rule 9: call one service method, map the result. |
| Impact | Now: HTTP knows the resolve-then-reload sequence. At 10×, a third step (audit, spend confirm) lands in the controller. |
| Fix | One service method returns the posting view after a forced resolve. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4J-006

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-006 |
| Severity | Low |
| Category | Processor thinness / OCP |
| Location | `company-jobs.processor.ts:17,26–37` |
| Evidence | `process` branches on `job.name`, casts union payload, then one service call. Decorator concurrency `2` is overwritten from config at bootstrap. |
| Rule broken | Processor is a thin edge; OCP: new job type edits the switch. |
| Impact | Now: two job types share one queue. At 10× a third read kind adds another cast and branch. |
| Fix | One processor per job name, or a typed dispatcher that still calls one service method. Set concurrency from config at registration. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4J-007

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-007 |
| Severity | Low |
| Category | Processor |
| Location | `hiring-contacts.processor.ts:7–15` |
| Evidence | Thin: one `resolve` call. Concurrency hardcoded `2`. Retries/backoff live on `queue.add` in the service (`hiring-contacts.service.ts:256–262`), not on the processor. |
| Rule broken | `modules.md` rule 12: processors set concurrency, retries and backoff explicitly. |
| Impact | Low now. At 10× replicas, hardcoded concurrency ignores provider config the way company-jobs already reads. |
| Fix | Read concurrency from typed config. Keep retries on the job options (already set at enqueue). |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4J-008

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-008 |
| Severity | Low |
| Category | SRP / file |
| Location | `repositories/job-posting.repository.ts:8–36`; `company-jobs.service.ts:44` |
| Evidence | One file declares `JobPostingRepository` (5 methods) and `CompanyJobReadRepository` (2 methods). Ports themselves pass ISP. |
| Rule broken | `solid.md` file: one exported concept. |
| Impact | Now: company-job persistence is imported from the posting repository file. At 10×, read-record changes and posting-store changes share one file. |
| Fix | Move `CompanyJobReadRepository` to `repositories/company-job-read.repository.ts`. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4J-009

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-009 |
| Severity | Medium |
| Category | Encapsulation |
| Location | `jobs.module.ts:28–35,54`; `index.ts:1–8` |
| Evidence | `exports: shared` includes three repository tokens and all three services. Barrel exports `HiringContactsService` and `CompanyJobsService`. Outreach imports only `JobPostingsService`. |
| Rule broken | `modules.md` rule 2. Confirms P1-A1-011 / P1-A1-G4-007 for jobs. |
| Impact | Now: convention keeps consumers on query services. At 10× a new consumer can inject a jobs repository and bypass suppression/freshness. |
| Fix | Export `JobPostingsService` (and worker module). Keep repository tokens private. Drop unused services from the barrel. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4J-010

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-010 |
| Severity | Medium |
| Category | DIP |
| Location | `company-jobs.service.ts:1–3,109`; `hiring-contacts.service.ts:1–3,38` |
| Evidence | Both services import `@nestjs/bullmq` and `bullmq` `Queue` and call `queue.add` with attempts/backoff. |
| Rule broken | `solid.md` D: services depend on ports, never BullMQ. |
| Impact | Now: enqueue policy is duplicated in two services. At 10×, changing retry/backoff or swapping the queue means editing application services. |
| Fix | Jobs-owned queue port (`enqueueCompanyRead`, `enqueueContactResolve`). BullMQ adapter in infrastructure. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G4J-011

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-011 |
| Severity | Low |
| Category | Domain purity |
| Location | `domain/company-jobs.ts:1–2,54–105` |
| Evidence | Domain parses HTML with `node-html-parser` and uses `tldts`. `linksIn` / `jobPageLinks` walk untrusted HTML. |
| Rule broken | Domain stays free of I/O libraries; HTML is untrusted input at the edge. Confirms P1-A1-G4-015. |
| Impact | Parser upgrades and hostile HTML land in domain. Fine at 192 lines until company-jobs domain grows. |
| Fix | Extract links in an adapter or jobs helper; domain receives `PageLink[]`. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4J-012

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-012 |
| Severity | Low |
| Category | Handler thinness |
| Location | `jobs.handlers.ts:31–52` |
| Evidence | `onJobPostingFound` branches on `companyDomain === null` (board vs directed) then may enqueue a contact. `onSuppressionAdded` calls two services. Handlers live in `services/`, not `events/`. |
| Rule broken | Edges stay thin; folder layout puts subscribed handlers in `events/`. |
| Impact | Low now. Board-vs-directed keep rule in the handler duplicates Decision 0018 already in `saveBoardPosting`. |
| Fix | One service method per event (`acceptFoundPosting`, `applySuppression`). Move handlers to `events/`. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4J-013

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-013 |
| Severity | Low |
| Category | Naming / SRP |
| Location | See single-letter table; densest in `company-jobs.service.ts` |
| Evidence | Parameters and locals named `p`, `s`, `r`, `b`, `d`, `f`, `l`, `j` across jobs. Not loop indexes. |
| Rule broken | `solid.md` function SRP: names are words (`region`, not `r`). |
| Impact | Review of the god-service is slower; `p` means project rules, posting, or page depending on the method. |
| Fix | Rename to `project`, `source`, `result`, `board`, `draft`, `payload`. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4J-014

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-014 |
| Severity | Medium |
| Category | Domain vs infrastructure |
| Location | `infrastructure/prisma-job-posting.repository.ts:34–65,90–135` |
| Evidence | `save` decides identity (source+externalId, then canonical URL), deletes duplicates, and keeps directed origin. `list` is 46 lines of filter assembly. |
| Rule broken | Domain rules in infrastructure; function >40 lines. |
| Impact | Now: posting identity lives in Prisma. At 10× origins, a keep-rule change edits SQL-shaped code and is harder to unit-test without the DB. |
| Fix | Domain function chooses the surviving row; repository applies the write under the advisory lock. Split list-where building if `list` grows. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G4J-015

| Field | Content |
| --- | --- |
| ID | P2-A2-G4J-015 |
| Severity | Low |
| Category | NestJS roles |
| Location | `jobs.module.ts:52`; `domain-modules.ts:16–24` |
| Evidence | `JobsModule` registers both controllers. Worker imports `JobsModule` through `DOMAIN_MODULES`, so HTTP controllers construct on the worker. |
| Rule broken | `modules.md` rules 1 and 12. Same as P1-A1-007, jobs slice. |
| Impact | Now: worker constructs jobs HTTP providers. At 10× a missed split keeps controllers on every worker replica. |
| Fix | Worker composes `JobsWorkerModule` plus a slim query module if needed. Controllers stay on `AppModule`. |
| Effort | M |
| Verified | Suspected |

---

## What passed

- Prisma only in `infrastructure/`. No `legacy/`. No `forwardRef`. No `@Global` on jobs.
- Repository ports are small (ISP pass). Tokens used.
- `CompanyJobsController` is thin. `HiringContactsProcessor` is thin.
- `JobPostingsService` is cohesive at 96 lines.
- Cross-context imports go through `@domains/<context>` barrels (depcruise-clean). The remaining smell is *what* those barrels export, not deep paths.
