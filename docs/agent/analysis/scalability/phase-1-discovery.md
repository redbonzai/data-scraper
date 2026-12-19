# Phase 1 — Discovery

**Date:** 2026-12-19  
**Agent:** A1 Module & Architecture, six read-only passes (G1–G6)  
**Raw notes:** [`raw/A1-G1.md`](./raw/A1-G1.md) … [`raw/A1-G6.md`](./raw/A1-G6.md)  
**Standards:** [`modules.md`](../../standards/common/modules.md), [`solid.md`](../../standards/common/solid.md), [Central config god-schema](../../standards/common/anti-patterns.md#central-config-god-schema)

This phase maps modules, ownership, cross-context imports, and depcruise gaps. It does not refactor. Every finding stays `Verified: Suspected` until Phase 5. Line counts are flags; Phase 2 confirms harm.

Load used for impact: 500–1,000 leads/week and 1 project now; 10,000 leads/week and 10+ projects later.

---

## What is in good shape

- `core/` does not import `domains/`. Auth asks admin-access through `ACCESS_POLICY` (`src/core/auth/auth.module.ts:13-16`, `src/app.module.ts:18`).
- Only core modules are `@Global()`. No `forwardRef()`. No `Scope.REQUEST`.
- Cross-context imports inside `src/domains` go through `@domains/<context>` barrels. Depcruise `no-cross-context-internals` would pass today.
- API vs worker: auth, health, and HTTP config modules load on the API only; `EventsModule` loads on the worker only. `enableShutdownHooks()` is set on both entry points.
- Repositories use abstract classes + Symbol tokens. Prisma generated types stay in `infrastructure/` today.
- Compliance is a leaf: it imports no other domain. Outreach writes suppressions only through `SuppressionsService`.
- Empty stubs (`pipeline`, `reporting`, `data-exchange`, `connectors`) stay registered so later phases fill them in place.
- `providers.yaml` is owned by `core/config`, not by `projects`.

---

## Module dependency map

```mermaid
flowchart TB
  subgraph entry
    AppModule
    WorkerModule
  end

  subgraph core
    CoreModule
    AuthModule
    EventsModule
    HealthModule
  end

  subgraph contexts
    admin_access[admin-access]
    projects
    discovery
    crawling
    extraction
    leads
    jobs
    compliance
    enrichment
    outreach
    pipeline[pipeline stub]
    reporting[reporting stub]
    data_exchange[data-exchange stub]
    connectors[connectors stub]
  end

  AppModule --> CoreModule
  AppModule --> AuthModule
  AppModule --> HealthModule
  AppModule --> admin_access
  WorkerModule --> CoreModule
  WorkerModule --> EventsModule
  WorkerModule --> contexts

  AuthModule -->|"ACCESS_POLICY"| admin_access

  discovery --> projects
  discovery --> compliance
  crawling -->|"SearchHitAccepted"| discovery
  extraction --> crawling
  leads --> extraction
  leads --> crawling
  leads --> compliance
  leads --> projects
  jobs --> discovery
  jobs --> crawling
  jobs --> leads
  jobs --> enrichment
  jobs --> compliance
  jobs --> projects
  outreach --> jobs
  outreach --> leads
  outreach --> compliance
  outreach --> projects
```

Synchronous reads are the solid arrows. Event edges that matter: discovery → crawling (`SearchHitAccepted`); crawling → extraction (`PageFetched`); extraction → leads (`FindingsExtracted`); discovery → jobs (`JobPostingFound`, `JobListingFound`); crawling → jobs (`SiteCrawled`); compliance → jobs and leads (`SuppressionAdded`); projects → discovery (`ProjectConfigChanged`).

`WorkerModule` currently imports the same HTTP `DOMAIN_MODULES` as the API (`src/worker.module.ts:7`, `src/domain-modules.ts:16-32`), then adds `WORKER_MODULES`.

---

## Context ownership

| Context | Config today | Tables (`prisma/schema.prisma`) | Publishes | Status |
| --- | --- | --- | --- | --- |
| core | `env` + `providers.yaml` + location lists | `OutboxEvent`, `ProcessedEvent`, `LlmUsage`, `AuditLog`, `AdminSession` | — | implemented |
| admin-access | seeds from `providers.yaml` `auth` | `AccessRule`, `AdminUser` | `AccessRuleChanged` | implemented |
| projects | **entire** project YAML via `project-config.schema.ts` | `Project`, `ProjectConfigVersion` | `ProjectConfigChanged` | implemented; schema is the god-file |
| discovery | reads `search_profiles`, `directed_searches`, `target_sources`, `relevance`, `segments`, `enterprise_watchlist` from projects | `SearchProfile`, `SearchRun`, `SearchExecution`, `SearchHit`, `TargetSource`, `DirectedRun`, `SourceUrlCheck` | `SearchHitAccepted`, `JobListingFound`, `JobPostingFound` | implemented |
| crawling | `providers.yaml` `crawler.*` | `Site`, `SiteSource`, `Page` | `PageFetched`, `SiteCrawled`, `SiteBlocked` | implemented |
| extraction | none of its own; anti-pattern table assigns `relevance` here, but discovery reads it | `PageExtraction` | `FindingsExtracted` | implemented |
| leads | reads `regions`, `enterprise_watchlist` | `Company`, `CompanyProject`, `CompanyContactPoint`, `CompanyLocation`, `HiringSignal`, `Contact` | design lists `CompanyDiscovered` / `Updated` / `Merged`; **code publishes none** | implemented |
| jobs | reads `hiring_contacts`, directed-search title/freshness | `JobPosting`, `CompanyJobRead`, `HiringContact` | none (consumes discovery/crawling/compliance) | implemented |
| enrichment | `providers.yaml` `enrichment.*` | `EnrichmentLookup` | none | implemented |
| compliance | region **settings** stored on Project; decision in `decidePolicy` | `Suppression` | `SuppressionAdded` (design doc still says `ContactSuppressed`) | implemented |
| outreach | reads `outreach.*` from projects | `OutreachCampaign`, `OutreachDraft`, `OutreachMailbox`, `OutreachCall` | none | implemented |
| pipeline | `pipelines` required in project YAML | none | none | empty stub |
| reporting | none | none | none | empty stub |
| data-exchange | `exports.google_sheets` in project YAML | none | none | empty stub |
| connectors | `project.connector` / `connector_config` | none | none | empty stub |

### Who enforces each project YAML key

| YAML key | Defined in | Runtime reader |
| --- | --- | --- |
| `project.*` | projects | projects |
| `segments` | projects | discovery |
| `regions` | projects (+ EU/UK `refine` L164-171) | compliance `decidePolicy`; snapshot stored on leads `Company` |
| `search_profiles` | projects | discovery |
| `directed_searches` | projects | discovery and jobs |
| `hiring_contacts.titles` | projects | jobs |
| `outreach.*` | projects | outreach |
| `target_sources` + adapters | projects | discovery |
| `relevance` | projects | discovery triage (extraction does not read it) |
| `enterprise_watchlist` | projects | discovery and leads |
| `pipelines` | projects | unused (pipeline stub) |
| `exports` | projects | unused (data-exchange stub) |

`ProjectsService.getConfig` returns the full `ProjectConfig` (`src/domains/projects/services/projects.service.ts:26-28`). Consumers receive every other context’s keys in the type.

---

## Cross-context imports

All of these use barrels. None are deep path imports.

| From | To | What crosses |
| --- | --- | --- |
| discovery | projects | `ProjectsModule`, `ProjectsService`, **`jobAdapterSchema`**, `JobAdapterConfig`, `ProjectConfig`, `ProjectConfigChanged` |
| discovery | compliance | `decidePolicy`, `RegionSetting` |
| crawling | discovery | `SearchHitAccepted` |
| extraction | crawling | `CrawlingModule`, `SitesService`, `PageFetched` |
| leads | compliance, crawling, extraction, projects | `decidePolicy`, `SuppressionsService`, `SitesService`, `ExtractionService`, `ProjectsService`; domain types from compliance and extraction |
| jobs | discovery, crawling, leads, enrichment, compliance, projects | query services **plus** `JobSourceRegistry`, `JobSourceDetector`, posting helpers (`freshWindow`, `scorePosting`, HTML parsers) |
| outreach | jobs, leads, compliance, projects | `JobPostingsService`, `LeadsService`, `SuppressionsService`, `ProjectsService` |
| jobs domain | discovery | `src/domains/jobs/domain/job-posting.ts:1`, `company-jobs.ts:3-12` |
| discovery infrastructure | projects | `prisma-target-source.repository.ts:4` parses adapter JSON with `jobAdapterSchema` |
| scripts | projects internals | `scripts/check-config.ts:13` deep-imports `project-config.schema` (outside depcruise `from`) |

No cycle among context modules. `forwardRef` count is zero.

---

## Depcruise coverage and gaps

Covered (`.dependency-cruiser.cjs`): core↛domains, cross-context internals, legacy, cycles, generated Prisma types outside infrastructure.

Gaps (each is a finding):

| Gap | Why it matters |
| --- | --- |
| Barrel-exported schemas (`jobAdapterSchema`) | Allowed; discovery still depends on projects to parse its own rows |
| `process.env` outside `core/config` | Unenforced; `PROCESS_ROLE`, `OUTBOX_RELAY_DISABLED`, bootstrap reads |
| `forwardRef` / feature `@Global()` | Unenforced; none present today |
| `no-cross-context-internals` `from` is only `src/domains/` | `src/cli/` and `scripts/` can deep-import |
| `PrismaService` (the class) injectable from `@core/database` | Cruiser only blocks generated types; `DatabaseModule` exports `PrismaService` globally |
| Cross-context Prisma `@relation` | Schema-level coupling depcruise cannot see |

---

## Another `project-config.schema.ts`?

| File | Verdict |
| --- | --- |
| `src/domains/projects/domain/project-config.schema.ts` | **Yes.** Canonical god-schema. Anti-pattern items 1–8 still match. |
| `src/core/config/providers.schema.ts` | Suspected cousin: one Zod file for every provider category; copies `envName` / `domain`. Full read deferred to Phase 2. |
| `src/domains/discovery/index.ts` | God **barrel**: search, directed sources, board detection, HTML posting parsers, adapter registry. |
| `src/domains/discovery/adapters/job-api.adapters.ts` | One 449-line file for Jooble, four ATS feeds, and Workday. |
| `src/domains/discovery/domain/posting.ts` | Shared 366-line parser used by discovery and jobs. |
| `src/domains/jobs/services/company-jobs.service.ts` | Local god-service: 715 lines, 14 constructor deps, discovery adapters + crawling + leads + enrichment + compliance. Phase 2 confirms harm. |

---

## Findings

IDs are `P1-A1-nnn` after de-duplication. Raw IDs are in the group notes.

### P1-A1-001

| Field | Content |
| --- | --- |
| ID | P1-A1-001 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/projects/domain/project-config.schema.ts:L1-L255` |
| Evidence | One file defines pipelines, search profiles, target sources, job adapters, directed searches, hiring contacts, outreach, regions, relevance, watchlist, segments, connector config, and exports. Anti-pattern items 1–8 still match (closed union L69-104, EU/UK refine L164-171, duplicated timezone L6-13 vs L218-228, private primitives L3-4, hiring-title defaults L194-205, Task 5.3/5.4 comments L188 and L206). |
| Rule broken | `anti-patterns.md` Central config god-schema; `solid.md` SRP |
| Impact | Now: every YAML key change edits `projects`. At 10× projects the schema is still one merge hotspot for seven contexts. |
| Fix | Each context owns `config/<context>.config.schema.ts`; `projects` composes. Keep one YAML per project. |
| Effort | L |
| Verified | Suspected |

### P1-A1-002

| Field | Content |
| --- | --- |
| ID | P1-A1-002 |
| Severity | High |
| Category | DIP |
| Location | `src/domains/discovery/infrastructure/prisma-target-source.repository.ts:L4-L16`; `src/domains/projects/index.ts:L5-L8` |
| Evidence | Discovery parses its own `adapter` JSON with `jobAdapterSchema` from `@domains/projects`. The same type is imported by discovery domain, port, registry, and detector. Prisma comment `schema.prisma:356-357` calls it the projects schema. |
| Rule broken | `solid.md` DIP example; `modules.md` barrel-schema gap |
| Impact | Now: discovery cannot describe TargetSource without projects. At 10× adapters, a projects schema edit can fail every directed run. |
| Fix | Discovery owns the adapter schema; projects composes it; stop exporting it from the projects barrel. |
| Effort | M |
| Verified | Suspected |

### P1-A1-003

| Field | Content |
| --- | --- |
| ID | P1-A1-003 |
| Severity | High |
| Category | OCP |
| Location | `src/domains/projects/domain/project-config.schema.ts:L69-L104`; `src/domains/discovery/adapters/job-source.registry.ts:L30-L53` |
| Evidence | Closed `z.discriminatedUnion` of eight adapter types. `JobSourceRegistry.build` switches on `adapter.type`. A new adapter edits projects, the registry, and often `job-api.adapters.ts`. |
| Rule broken | `solid.md` OCP; Decision 0004; CLAUDE.md STOP on a new closed type switch |
| Impact | Now: eight adapters, each addition is a multi-file edit. At 10× boards the union and switch both grow. |
| Fix | Each adapter registers `{ type, schema, factory }` in a discovery-owned registry. |
| Effort | L |
| Verified | Suspected |

### P1-A1-004

| Field | Content |
| --- | --- |
| ID | P1-A1-004 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/projects/domain/project-config.schema.ts:L164-L171`; `src/domains/compliance/domain/region-policy.ts:L99-L128` |
| Evidence | EU/UK must stay `generic_inboxes_only` is a Zod refine in projects. `decidePolicy` applies whatever `personalData` the caller passes and never re-asserts the counsel lock. |
| Rule broken | Decision 0006; `anti-patterns.md` item 3; `domain-design.md` policy belongs to compliance |
| Impact | Now: two homes for the lock. At 10× a second config writer or a schema split that drops the refine would let EU/UK `full` through runtime policy. |
| Fix | Keep region settings on the project. Run the EU/UK rule as a named compliance check after parse; optionally clamp in `decidePolicy` until counsel signs off. |
| Effort | S |
| Verified | Suspected |

### P1-A1-005

| Field | Content |
| --- | --- |
| ID | P1-A1-005 |
| Severity | High |
| Category | Module boundary |
| Location | `src/domains/discovery/index.ts:L14-L39`; `src/domains/jobs/services/company-jobs.service.ts:L12-L29`; `src/domains/jobs/domain/job-posting.ts:L1`; `src/domains/jobs/domain/company-jobs.ts:L3-L12` |
| Evidence | Discovery’s barrel exports `JobSourceRegistry`, `JobSourceDetector`, HTML posting parsers, and freshness helpers. Jobs domain **runs** those discovery functions. `domain-design.md` says jobs owns `JobPosting`. |
| Rule broken | `modules.md` barrel = public surface; DDD other contexts hold IDs and read through query services |
| Impact | Now: jobs cannot change posting keep-rules without discovery. At 10× company-site and board volume, a discovery parser change is a jobs incident. |
| Fix | Discovery keeps adapters private. Jobs owns posting identity, scoring, and freshness (or a jobs port). Discovery publishes event payloads; jobs maps them. |
| Effort | L |
| Verified | Suspected |

### P1-A1-006

| Field | Content |
| --- | --- |
| ID | P1-A1-006 |
| Severity | High |
| Category | Module boundary |
| Location | `src/domains/jobs/jobs.module.ts:L5-L49`; `src/domains/discovery/discovery.module.ts:L32-L60` |
| Evidence | `JobsModule` imports `DiscoveryModule` so `CompanyJobsService` can inject `JobSourceRegistry` and `JobSourceDetector`. Discovery `exports: shared` includes those registries and repository tokens. |
| Rule broken | `modules.md` encapsulation; Decision 0004 ports in the owning context; design map: jobs consumes discovery **events** |
| Impact | Now: company-job reads are a second discovery runtime inside jobs. At 10× sites, adding an adapter is a jobs compile dependency. |
| Fix | Jobs owns a company-job source port. Discovery keeps directed-run adapters. Export only query services from discovery. |
| Effort | L |
| Verified | Suspected |

### P1-A1-007

| Field | Content |
| --- | --- |
| ID | P1-A1-007 |
| Severity | High |
| Category | Module boundary |
| Location | `src/worker.module.ts:L7`; `src/domain-modules.ts:L16-L32` |
| Evidence | Worker imports every HTTP context module, including controllers. Three services skip API bootstrap by reading `PROCESS_ROLE`. |
| Rule broken | `modules.md` rules 1 and 12 |
| Impact | Now: worker constructs HTTP providers. At 10× a missed role check becomes a second YAML writer across replicas. |
| Fix | Compose the worker from core, `EventsModule`, and worker modules (plus slim query modules if needed). Keep controllers on `AppModule`. |
| Effort | M |
| Verified | Suspected |

### P1-A1-008

| Field | Content |
| --- | --- |
| ID | P1-A1-008 |
| Severity | High |
| Category | Scalability |
| Location | `src/worker.ts:L6`; `src/domains/projects/services/project-config-loader.service.ts:L41`; `src/domains/discovery/services/search-profiles.service.ts:L49`; `src/domains/discovery/services/target-sources.service.ts:L46` |
| Evidence | Worker writes `process.env.PROCESS_ROLE = "worker"`. Three domain services read it. `PROCESS_ROLE` is not in `env.schema`. |
| Rule broken | `modules.md` rule 8; fail-closed |
| Impact | Now: starting `WorkerModule` without `worker.ts` also loads YAML. At 10× replicas, two writers of config mirrors can race. |
| Fix | Put role in typed config, or stop registering API bootstrap loaders on the worker (see 007). |
| Effort | M |
| Verified | Suspected |

### P1-A1-009

| Field | Content |
| --- | --- |
| ID | P1-A1-009 |
| Severity | High |
| Category | Security |
| Location | `src/domains/outreach/services/drafts.service.ts:L375-L376`; `src/domains/outreach/services/sending.service.ts:L263-L268` |
| Evidence | Missing `companyId` returns `"full"`. Comment: fresh postings are US-only today. A failed `getCompany` correctly falls back to `generic_inboxes_only`. `decidePolicy` treats unknown country as generic inboxes only. |
| Rule broken | CLAUDE.md fail-closed; Decision 0006 |
| Impact | Now: US-only launch hides this. At 10× / EU sources, a named person with no company row can be drafted and sent as full personal data. |
| Fix | Default missing `companyId` to `generic_inboxes_only`, or resolve policy through compliance before eligibility. |
| Effort | S |
| Verified | Suspected |

### P1-A1-010

| Field | Content |
| --- | --- |
| ID | P1-A1-010 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/jobs/services/company-jobs.service.ts:L1-L111` |
| Evidence | 715 lines; constructor injects 14 collaborators including discovery registry/detector, crawling, leads, enrichment, storage, and a queue. Orchestrates careers HTML, boards, region policy, Apollo spend, and persistence. |
| Rule broken | `solid.md` file > 250, constructor > 5; progress.md asks Phase 2 to confirm harm |
| Impact | Now: every company-jobs change lands here. At 10× sites this is the hardest unit to test and the company-jobs bottleneck. |
| Fix | Split orchestration, careers reader, board reader behind a jobs port, confirmed-spend flow, and `CompanyJobRead` persistence. |
| Effort | L |
| Verified | Suspected |

### P1-A1-011

| Field | Content |
| --- | --- |
| ID | P1-A1-011 |
| Severity | Medium |
| Category | Module boundary |
| Location | `src/domains/jobs/jobs.module.ts:L28-L54`; same `exports: shared` in discovery, crawling, extraction, leads, enrichment, outreach |
| Evidence | Context modules export repository tokens (and outreach exports every service plus `BullModule`). Barrels hide the tokens, but any importer of the Nest module can inject them. Outreach only needs `JobPostingsService`. |
| Rule broken | `modules.md` rule 2 |
| Impact | Now: convention keeps other contexts on query services. At 10× a new consumer can inject a foreign repository and bypass owner rules. |
| Fix | Export only the services other contexts call. Keep repository tokens private. |
| Effort | S |
| Verified | Suspected |

### P1-A1-012

| Field | Content |
| --- | --- |
| ID | P1-A1-012 |
| Severity | Medium |
| Category | DIP |
| Location | `src/core/database/database.module.ts:L6-L10` |
| Evidence | `@Global()` `DatabaseModule` exports `PrismaService`. Domain repositories import it from `@core/database`. Grep found `PrismaService` in domain `infrastructure/` only, today. |
| Rule broken | `modules.md` rules 6 and 11; `solid.md` DIP |
| Impact | Now: convention holds. At 10× the first service that injects Prisma bypasses mapping and table ownership; depcruise will not fail. |
| Fix | Keep `OutboxService` and `TransactionRunner` available to services. Stop exporting `PrismaService` on the surface domains see; add a depcruise rule. |
| Effort | M |
| Verified | Suspected |

### P1-A1-013

| Field | Content |
| --- | --- |
| ID | P1-A1-013 |
| Severity | Medium |
| Category | Module boundary |
| Location | `.dependency-cruiser.cjs:L7-L41` |
| Evidence | No rules for `process.env`, `forwardRef`, feature `@Global()`, `PrismaService` imports, or deep imports from `src/` outside `domains/`. Barrel schema imports are allowed. |
| Rule broken | `modules.md` Enforcement |
| Impact | Now: boundaries hold by convention. At 10× the first regression lands unless CI grows the rules the standards already name. |
| Fix | Add the missing cruiser/ESLint rules listed in the gaps table. Keep barrel-schema imports as review findings even if barrels stay allowed. |
| Effort | S |
| Verified | Suspected |

### P1-A1-014

| Field | Content |
| --- | --- |
| ID | P1-A1-014 |
| Severity | Medium |
| Category | Module boundary |
| Location | `prisma/schema.prisma:L91`; `prisma/schema.prisma:L590-L623` |
| Evidence | `AdminSession` (core/auth) has a Prisma relation to `AdminUser` (admin-access) with cascade delete. `Page` (crawling) relates to `PageExtraction` (extraction) with cascade. Jobs already stores cross-context IDs without FKs (`JobPosting.sourceId`). |
| Rule broken | One owner per aggregate; others hold IDs |
| Impact | Now: deletes cascade across context lines. At 10× moving a model (approval gate) has to unwind the relation. |
| Fix | Keep IDs without Prisma `@relation` across contexts. Handle cleanup in the owning application service. Senior Engineer approval before moving models. |
| Effort | M |
| Verified | Suspected |

### P1-A1-015

| Field | Content |
| --- | --- |
| ID | P1-A1-015 |
| Severity | Medium |
| Category | DIP |
| Location | `src/domains/projects/services/projects.service.ts:L26-L28` |
| Evidence | `getConfig` returns full `ProjectConfig`. Jobs, outreach, discovery, and leads all depend on the god type even when they read one fragment. Pipeline and data-exchange will likely do the same when they leave stub status. |
| Rule broken | `solid.md` target: projects composes, consumers depend on the fragment they enforce |
| Impact | Now: outreach recompiles when pipeline keys change. At 10× keys, every consumer is coupled to unrelated schema edits. |
| Fix | After the split, add narrow queries (`getOutreachSettings`, …) or fragment types. |
| Effort | M |
| Verified | Suspected |

### P1-A1-016

| Field | Content |
| --- | --- |
| ID | P1-A1-016 |
| Severity | Medium |
| Category | DIP |
| Location | `src/domains/enrichment/services/enrichment.service.ts:L120-L128` |
| Evidence | `ContactFinder` port exists, but `finder()` does `new FakeContactFinder()` / `new ApolloContactFinder()` and switches on provider name. |
| Rule broken | `solid.md` DIP and OCP; `modules.md` ports as tokens; Decision 0004 |
| Impact | Now: tests stub HTTP rather than the port. Phase 10 “more providers” edits this service. |
| Fix | Register `CONTACT_FINDER` with `useFactory`. New provider = new adapter file + registry entry. |
| Effort | M |
| Verified | Suspected |

### P1-A1-017

| Field | Content |
| --- | --- |
| ID | P1-A1-017 |
| Severity | Medium |
| Category | Maintenance |
| Location | `docs/agent/analysis/domain-design.md:L34-L38`; `src/domains/leads/` (no outbox writes) |
| Evidence | Design says leads publishes `CompanyDiscovered` / `Updated` / `Merged`. Grep of `src/domains/leads` found no outbox writes and no those event names. Design also says compliance publishes `ContactSuppressed`; code publishes `SuppressionAdded`. `LeadsQueryService` named in the design does not exist; callers inject write-capable `LeadsService`. |
| Rule broken | Design vs code; Decision 0003; ISP |
| Impact | Now: pipeline (Phase 6) has nothing to subscribe to. At 10× leads/week, consumers poll or take a wide write service. |
| Fix | Publish the designed lead events in the same transaction as rebuild/merge. Export a leads query service. Align event names in `domain-design.md`. |
| Effort | M |
| Verified | Suspected |

### P1-A1-018

| Field | Content |
| --- | --- |
| ID | P1-A1-018 |
| Severity | Medium |
| Category | Scalability |
| Location | `src/domains/outreach/services/drafts.service.ts:L380-L382`; `src/domains/leads/services/leads.service.ts:L64` |
| Evidence | Outreach eligibility uses `Company.personalData` stored at ingest. Leads does not subscribe to `ProjectConfigChanged`. Tightening a region in YAML does not refresh the snapshot. |
| Rule broken | Decision 0006; `domain-design.md` outreach runs eligibility on top of compliance |
| Impact | Now: one project, rare edits. At 10× projects, send-time checks can lag live YAML. |
| Fix | Re-run `decidePolicy` at draft and send, or recompute snapshots on `ProjectConfigChanged`. |
| Effort | M |
| Verified | Suspected |

### P1-A1-019

| Field | Content |
| --- | --- |
| ID | P1-A1-019 |
| Severity | Medium |
| Category | Module boundary |
| Location | `src/main.ts:L11`; `src/configure-app.ts:L28-L41`; `src/core/database/outbox-relay.service.ts:L37`; `src/domains/crawling/services/crawler.service.ts:L54` |
| Evidence | Listen, CORS, HSTS, crawler identity, and relay disable read `process.env` instead of `ConfigService`. `OUTBOX_RELAY_DISABLED` is not in the env schema. |
| Rule broken | `modules.md` rule 8 |
| Impact | Now: typed env and runtime reads can drift. At 10× an accidental relay disable stalls every domain event with no boot error. |
| Fix | Read typed config after Nest boots. Add the relay flag to the env schema and refuse true in production. |
| Effort | S |
| Verified | Suspected |

### P1-A1-020

| Field | Content |
| --- | --- |
| ID | P1-A1-020 |
| Severity | Medium |
| Category | Scalability |
| Location | `src/domains/admin-access/services/access-policy.service.ts:L8-L28`; `src/domains/admin-access/controllers/access-rules.controller.ts:L30-L32` |
| Evidence | Policy keeps a 5s in-process cache and in-process listeners. `GET /v1/access-rules` returns an unbounded array. |
| Rule broken | Scalability: replica-safe state; every list paginated |
| Impact | Now: one API replica, small rule set. At 10× replicas, revoking a domain can leave other replicas admitting it for up to 5 seconds. |
| Fix | Drop the cache on `AccessRuleChanged` in every replica. Paginate the HTTP list; keep a bounded internal `findActive()`. |
| Effort | M |
| Verified | Suspected |

### Lower-severity findings (kept for Phase 2 / 6)

| ID | Severity | Location | Summary |
| --- | --- | --- | --- |
| P1-A1-021 | Low | `src/core/validation/index.ts:L1` | Shared Zod primitives still private; `core/validation` exports only the pipe. |
| P1-A1-022 | Low | `scripts/check-config.ts:L13` | Config scripts deep-import `projectConfigSchema`; depcruise does not cover `scripts/`. |
| P1-A1-023 | Low | `src/domains/projects/infrastructure/project.mapper.ts:L14` | Stored config JSON is cast, not re-parsed. |
| P1-A1-024 | Low | `prisma/schema.prisma:L44-L47` | `LlmUsage` sits under the `core/audit` section comment. |
| P1-A1-025 | Low | `src/app.module.ts:L17` | Throttle ttl/limit are literals, not typed config. |
| P1-A1-026 | Low | `src/worker.module.ts:L7` | Worker has no health/outbox-lag signal. |
| P1-A1-027 | Low | `src/core/config/providers.schema.ts` | Suspected second god-schema for providers. Phase 2 full read. |
| P1-A1-028 | Low | `docs/agent/standards/common/anti-patterns.md` | `relevance` assigned to extraction; only discovery reads it. |
| P1-A1-029 | Low | `src/domains/discovery/adapters/job-api.adapters.ts` | 449-line multi-adapter file. |
| P1-A1-030 | Low | `config/providers.yaml` `crawler.company_jobs` | Jobs limits live under the crawler key. |
| P1-A1-031 | Low | `src/domains/admin-access/infrastructure/prisma-admin-user.repository.ts` | Admin-user rows returned without a mapper. |
| P1-A1-032 | Low | empty G6/connectors modules | Stubs are expected; keep them registered. Pipelines/exports must move before those modules grow. |

---

## Open questions

1. Who owns `relevance`, `segments`, `directed_searches`, and `enterprise_watchlist` after the schema split? Runtime readers are discovery, jobs, and leads; the anti-pattern table is not the runtime map.
2. Should `getConfig` stay a full-document query after the split?
3. Keep region **settings** on Project and move only the EU/UK rule to compliance? (`domain-design.md` currently puts regions on the Project aggregate.)
4. Should location lists stay in `core/config` or move to discovery?
5. Do enrichment, compliance, pipeline, or data-exchange need `WORKER_MODULES` entries when they gain processors?
6. Is send-time eligibility allowed to trust `Company.personalData`, or must it call `decidePolicy` live?
7. Phase 2 should confirm harm on `company-jobs.service.ts`, `drafts.service.ts`, and `prisma-outreach.repository.ts` rather than treating line count as failure.

---

## Counts (deduped)

| Severity | Count |
| --- | --- |
| Critical | 0 |
| High | 10 |
| Medium | 10 |
| Low | 12 |
| **Total** | **32** |

Raw passes recorded more rows; duplicates of the god-schema, `jobAdapterSchema`, closed union, EU/UK refine, `PROCESS_ROLE`, cross-context FKs, and `exports: shared` were merged.

---

## Next

Phase 2 — Design conformance (A2 on G1–G6, two passes, A1 follow-ups). Wait for the owner to say go.
