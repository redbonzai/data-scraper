# A2-G1a — Core & composition (Phase 2 Design conformance, pass A)

**Agent:** A2 SOLID & SRP  
**Scope:** G1 Core & composition. Confirm harm, not line count.  
**Read-only** except this file.  
**Calibration:** `src/domains/projects/domain/project-config.schema.ts` remains the named god-schema (P1-A1-001). This pass does not re-open that file except as the comparison baseline.  
**Phase 1:** findings are not repeated unless this pass has **new** SOLID/SRP evidence.  
**Load:** 500–1,000 leads/week and 1 project now; 10,000 leads/week and 10+ projects later.  
**Verified:** every finding below is `Suspected` until Phase 5.

---

## Files read

Calibration and standards:

- `src/domains/projects/domain/project-config.schema.ts`
- `docs/agent/standards/common/solid.md`
- `docs/agent/standards/common/modules.md`
- `docs/agent/standards/common/anti-patterns.md` (Central config god-schema)
- `docs/agent/analysis/scalability/phase-1-discovery.md`
- `docs/agent/analysis/scalability/raw/A1-G1.md` (to avoid re-reporting)
- `docs/agent/analysis/scalability/progress.md`

G1 assigned:

- `src/core/config/providers.schema.ts` (full; Phase 1 left this Suspected)
- `src/core/config/env.schema.ts`
- `src/core/config/providers-config.service.ts`
- `src/core/config/yaml-loader.ts`
- `src/core/config/config.module.ts`
- `src/core/validation/index.ts`
- `src/core/validation/validation-pipe.ts`
- `src/core/fetch/polite-fetch.service.ts`
- `src/core/fetch/host-scheduler.ts`
- `src/core/database/prisma.service.ts`
- `src/core/database/outbox.service.ts`
- `src/core/database/outbox-relay.service.ts`
- `src/core/database/domain-event-dispatcher.service.ts`
- `src/core/database/database.module.ts`
- `src/app.module.ts`
- `src/worker.module.ts`
- `src/configure-app.ts`
- `src/core/types.ts`

Extra reads needed to confirm NestJS roles, `Tx` leakage, and consumer coupling (still G1):

- `src/core/core.module.ts`, `src/domain-modules.ts`, `src/core/database/events.module.ts`
- `src/core/config/providers.controller.ts`, `src/core/config/index.ts`, `src/core/config/location-lists.service.ts`
- `src/core/database/index.ts`, `src/core/database/transaction-runner.ts`, `src/core/database/domain-event.processor.ts`, `src/core/database/domain-event.ts`, `src/core/database/on-domain-event.decorator.ts`
- `src/core/fetch/fetch.module.ts`, `src/core/fetch/ip-guard.ts`
- `src/domains/discovery/services/target-sources.service.ts` (import lines only)
- `src/domains/crawling/services/sites.service.ts` (import lines only)
- `config/providers.yaml` (first 40 lines, operator document shape)

Greps: single-letter names in assigned files; `Tx` in `src/`; `ProvidersConfigService` / `providers.config`; `type Tx` in domain services; `job_feeds.jooble`; `llm_extraction.provider`.

---

## Calibration: is `project-config.schema.ts` still a god-schema?

**Yes.** Unchanged from Phase 1. One 256-line file still owns pipelines, search profiles, target sources, the closed `jobAdapterSchema` union, hiring contacts, outreach senders, regions (including the EU/UK `refine`), relevance, and exports. Shared primitives `envName` / `domain` are still private. This pass uses that file only as the named anti-pattern to compare G1 files against.

---

## Another `project-config.schema.ts`?

| File | Verdict |
| --- | --- |
| `src/domains/projects/domain/project-config.schema.ts` | **Yes.** Canonical. Calibration only. |
| `src/core/config/providers.schema.ts` | **Yes. Confirmed cousin.** Phase 1 P1-A1-027 / P1-A1-G1-013 was Suspected. Full read: one Zod file owns search, discovery listing rules, job feeds, enrichment (including Task 5.3 hiring contacts and Decision 0018 prices), LLM, outreach (Mailchimp, Gmail, automatic mode), Google, auth, and crawler (including Task 5.7a `company_jobs`). Copies `envName` and `domain`. Closed `job_feeds.jooble` and `llm_extraction.provider: z.enum(["anthropic"])`. Policy literals for Decisions 0005 and 0007. Task comments 5.3 / 5.5 / 5.6 / 5.7a. See P2-A2-G1a-001. |
| `src/core/config/env.schema.ts` | **Partial cousin, not the same anti-pattern.** One process-environment document is the right home for `DATABASE_URL`, `REDIS_URL`, `PORT`. It also owns context-specific keys (`SEARCH_FAKE`, `ENRICHMENT_FAKE`, `GMAIL_FAKE`, `TOKEN_ENCRYPTION_KEY`, `BROWSER_WS_ENDPOINT`) and production-required auth names. Harm is lower than `providers.schema.ts` because env is process-scoped. See P2-A2-G1a-009. |
| `src/core/types.ts` | **No as a config schema.** It is a grab-bag of unrelated core types (brands, pagination, email, domain, confidence, country). Different SRP smell. See P2-A2-G1a-008. |
| `src/core/config/config.module.ts` | No. 50-line composition of env + YAML + location lists. |
| `src/core/validation/index.ts` | No. Empty counterpart: still exports only the pipe. |
| `src/app.module.ts` / `src/worker.module.ts` / `src/configure-app.ts` | No. Composition / HTTP bootstrap. |
| `src/core/fetch/polite-fetch.service.ts` | No. One fetch capability, over the 250-line flag. Harm is function-level, not god-schema. |
| Database / outbox / relay / dispatcher files | No. |

**Answer for the orchestrator:** `providers.schema.ts` **is** another `project-config.schema.ts`.

---

## NestJS classes that do not match their role

| Class / file | Expected role | Actual | Finding |
| --- | --- | --- | --- |
| `WorkerModule` (`src/worker.module.ts`) | Worker composition: core + `EventsModule` + `WORKER_MODULES`. Comment: “No HTTP.” | Imports every HTTP `DOMAIN_MODULES` entry, including controllers. | P2-A2-G1a-012 (new NestJS-role evidence on P1-A1-007) |
| `ProvidersConfigService` | Read-only typed view of `providers.yaml`. | Also a secret reader (`process.env`) and a hand-maintained provider catalog (`status()`). | P2-A2-G1a-005 |
| `PrismaService` | Core infrastructure client. | Extends `PrismaClient`, so the Nest “service” **is** the ORM. Acceptable inside `core/database`. Harm is the global export plus `Tx` on domain services. | P2-A2-G1a-006 |
| `OutboxRelayService` | Core relay: claim outbox rows, publish, mark. | Also reads untyped `process.env.OUTBOX_RELAY_DISABLED` (Phase 1). `publishBatch` mixes claim, map, publish, mark, and retry. | P2-A2-G1a-013 |
| `DomainEventDispatcher` | Discover handlers and dispatch once. | Also writes the `processed_events` ledger through `PrismaService`. Acceptable in core; handler success and ledger write are not one unit. | noted, not a separate finding (core may use Prisma) |
| `config.module.ts` | One module class per file. | Declares `CoreConfigModule` and `ConfigHttpModule`. Controllers live in `providers.controller.ts`. | P2-A2-G1a-010 |
| `providers.controller.ts` | One controller per file. | Two thin controllers (`ProvidersController`, `LocationListsController`). Both match the thin-controller role. | listed under 010 as file SRP, not fat controllers |
| `AppModule` | API composition root. | Matches. Throttle literals are Phase 1 P1-A1-025. | — |
| `CoreModule` | Import shared `@Global` core modules. | Matches. | — |
| `DatabaseModule` | Global database capability. | Matches as a core module; export surface is the DIP issue. | 006 |
| `EventsModule` | Worker-only relay + dispatcher. | Matches. | — |
| `DomainEventProcessor` | Thin processor: one dispatcher call. | Matches. | — |
| `FetchModule` | Wire `PoliteFetchService`. | Matches. `useFactory` exists because the constructor’s extra args are test seams, not Nest tokens. | — |
| `ConfigHttpModule` | API-only HTTP for config. | Matches. | — |
| `PoliteFetchService` | Core I/O service for polite HTTP. | Matches role. File is 288 lines; public methods = 4. | P2-A2-G1a-007 |
| `HostScheduler` | Per-host pacing helper. | Matches. In-process state is a Phase 3 scalability topic. | — |
| `LocationListsService` | Read named location lists. | Matches. Ownership vs discovery remains Phase 1 open question 1. | — |
| `TransactionRunner` / `OutboxService` | Small core ports for transactions and outbox writes. | Match. The leak is the `Tx` type they expose. | 006 |

No constructor in the assigned G1 files injects more than 5 collaborators. No assigned class has more than 7 public methods. `DomainEventDispatcher` injects 4. `PoliteFetchService` Nest-injects 1 (`FetchModule` factory).

---

## What is in good shape

- `yaml-loader.ts` has one job: read/parse/validate YAML into `LoadedYaml`. Fail-closed `ConfigError`.
- `validation-pipe.ts` is a single factory for the global DTO pipe.
- `HostScheduler` is a small, cohesive pacing class (44 lines, 1 public method).
- `OutboxService.record` is one method and documents the same-transaction rule.
- `DomainEventProcessor.process` is a thin edge.
- `AppModule` and `CoreModule` stay composition roots.
- `FetchTransport` is a real test seam; `PoliteFetchService` does not hard-wire `fetch` in the request path.
- Core still does not import `domains/`.
- Controllers in `providers.controller.ts` call one service method (location list maps count; still thin).

---

## Flags checked (assigned files)

| Flag | Result |
| --- | --- |
| File > 250 lines | `polite-fetch.service.ts` 288. Harm confirmed at function level (`robotsFor`), not as automatic file failure. `providers.schema.ts` 224 is under 250 and still a god-schema. |
| Class > 7 public methods | None in assigned files. |
| Constructor > 5 deps | None in assigned files. |
| Function > 40 lines | `ProvidersConfigService.status` 52; `PoliteFetchService.robotsFor` 49; `OutboxRelayService.publishBatch` 41. |
| Nesting > 3 | None confirmed in assigned functions (`get` reaches 3). |
| Closed type switch / union | `job_feeds` is a closed object with only `jooble`. `llm_extraction.provider` is `z.enum(["anthropic"])`. `status()` is a hand-written catalog. Search/enrichment providers use `z.record` (open). |
| DIP Prisma/fetch/SDK in domain/services | G1 core may use Prisma. **New:** domain services import Prisma `Tx`. |
| Duplicated rules | `envName` / `domain` copied; `auth.allowed_domains` restates a third domain regex. |

---

## Single-letter names (assigned files)

Conventional loop indexes `i` / `j` / `k` / `hop` omitted. `solid.md`: names are words, not single letters.

| Location | Names |
| --- | --- |
| `providers.schema.ts:34-40` | `s`, `f` |
| `env.schema.ts:6,31,41,46,51,66,75` | `v`, `i`, `k` |
| `providers-config.service.ts:30,35,38,54` | `v`, `c`, `p` |
| `yaml-loader.ts:28` | `i` |
| `polite-fetch.service.ts:202,247,257` | `t`, `a`, `u` |
| `host-scheduler.ts:11,16,28,38` | `r`, `s` |
| `outbox.service.ts:15` | `e` |
| `domain-event-dispatcher.service.ts:48` | `h` |
| `configure-app.ts:39` | `s` |
| `types.ts:35,86,103` | `p`, `n`, `s` |
| `fetch.module.ts:11` (extra) | `p` |
| `ip-guard.ts:5,7,22` (extra) | `v`, `a`, `b`, `x` |

See P2-A2-G1a-011.

---

## Findings

Phase 1 items **not** re-opened here: `process.env` in `configure-app.ts` / relay (P1-A1-019), throttle literals (P1-A1-025), empty validation barrel as a standalone Low (P1-A1-021; primitive copies are folded into 001/003), worker health (P1-A1-026), location-list ownership (P1-A1-G1-014).

### P2-A2-G1a-001

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-001 |
| Severity | High |
| Category | SRP |
| Location | `src/core/config/providers.schema.ts:L1-L224` |
| Evidence | One file validates search providers, `discovery.listing_domains` and run caps, `job_feeds.jooble`, enrichment providers + hiring-contact cache + credit prices, `llm_extraction`, outreach Mailchimp/Gmail/automatic, Google env names, auth allowlists and session TTLs, and the full crawler block including `company_jobs`. Private `envName` (L3) and `domain` (L5). Comments cite Task 5.3 (L72), 5.5 (L127), 5.6 (L149), 5.7a (L195). Product defaults sit in the schema (Gmail L140-148, credit prices L93, company_jobs L212-217). Anti-pattern items 1, 2, 5, 7, 8 match. |
| Rule broken | `solid.md` S; `anti-patterns.md` Central config god-schema; `solid.md` “Is this another `project-config.schema.ts`?” |
| Impact now and 10x | Now: every providers.yaml key change, across crawling, discovery, enrichment, outreach, LLM, auth, and jobs, edits this one file. Jobs already reads `crawler.company_jobs` and `discovery.listing_domains` from the same document. At 10x providers and 10+ projects the file is the second merge hotspot after project config. |
| Fix | Keep one `providers.yaml` for operators. Split category fragments owned by the context that enforces them (crawler, discovery, enrichment, outreach, llm, auth). `core/config` composes and validates. Move primitives to `src/core/validation`. |
| Effort | L |
| Verified | Suspected |

### P2-A2-G1a-002

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-002 |
| Severity | High |
| Category | OCP |
| Location | `src/core/config/providers.schema.ts:L55-L67`; `L99`; `src/core/config/providers-config.service.ts:L47-L53`; `src/domains/discovery/adapters/job-source.registry.ts:L42`; `src/domains/discovery/services/directed-run-executor.service.ts:L146` |
| Evidence | `job_feeds` is a closed object with a single `jooble` key, not a `z.record` like `search.providers`. `llm_extraction.provider` is `z.enum(["anthropic"])`. `status()` pushes a hardcoded Jooble row. Discovery registry and directed-run executor read `job_feeds.jooble` by name. Search already adds a provider by adding a YAML key; job feeds and LLM providers cannot. |
| Rule broken | `solid.md` OCP; Decision 0004 (new provider = new adapter, not a shared-schema edit); CLAUDE.md STOP on a new closed type switch |
| Impact now and 10x | Now: a second job-feed API or a second LLM vendor edits the core schema, `status()`, and every Jooble-named reader. At 10x boards and providers those closed names become a core bottleneck even after discovery’s adapter registry is opened. |
| Fix | Make `job_feeds` a record of feed configs keyed by adapter type, same shape as search. Let each LLM adapter declare its config fragment. Build `status()` from the loaded records instead of a handwritten list. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G1a-003

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-003 |
| Severity | Medium |
| Category | Maintenance |
| Location | `src/core/config/providers.schema.ts:L3-L5`; `L170`; `src/domains/projects/domain/project-config.schema.ts:L3-L4`; `src/core/validation/index.ts:L1` |
| Evidence | `envName` is copied from project config. `domain` here is lowercase-only (`L5`); project config’s `domain` is case-insensitive; `auth.allowed_domains` restates a third regex, case-insensitive (`L170`). `core/validation` still exports only the pipe. Phase 1 recorded the empty barrel (P1-A1-021). New evidence: the providers schema is the second copy, and auth already drifted from the local `domain` primitive in the same file. |
| Rule broken | `solid.md` target shape (primitives in `src/core/validation`); DRY / single source of truth |
| Impact now and 10x | Now: three domain checks can accept different strings. An allowlisted `Example.com` can pass auth YAML and fail a project `domain` field, or the reverse. At 10x config fragments, each new schema will copy a fourth regex unless the barrel exists first. |
| Fix | Put `envName`, `domain`, `httpUrl`, and IANA time zone in `src/core/validation`. Point providers, auth, and the future per-context fragments at that barrel. Pick one domain case rule and document it. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1a-004

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-004 |
| Severity | Medium |
| Category | ISP |
| Location | `src/core/config/providers-config.service.ts:L20-L22`; `src/core/config/index.ts:L3-L4`; consumers e.g. `src/domains/jobs/services/company-jobs.service.ts:L114,L672`; `src/domains/outreach/services/sending.service.ts:L62-L68` |
| Evidence | `get config()` returns the full `ProvidersConfig`. The core barrel exports that type. Jobs reads crawler company-job limits **and** discovery listing domains. Outreach reads Gmail caps. Crawling, discovery, enrichment, and LLM each take a slice of the same god type. Same ISP/DIP shape as `ProjectsService.getConfig` (P1-A1-015), on the providers document. |
| Rule broken | `solid.md` ISP; `solid.md` target: consumers depend on the fragment they enforce |
| Impact now and 10x | Now: an outreach Gmail cap change recompiles jobs and crawling because they import `ProvidersConfig` through the service. At 10x keys, every consumer is coupled to unrelated provider-schema edits. |
| Fix | After the fragment split, expose narrow readers (`crawler()`, `outreachGmail()`, `discovery()`) or fragment types. Keep `config` only for the composer and the status endpoint. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G1a-005

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-005 |
| Severity | Medium |
| Category | SRP |
| Location | `src/core/config/providers-config.service.ts:L17-L85` |
| Evidence | The class comment says read access to `providers.yaml`. Public surface is `config`, `hash`, `secret`, `status`. `secret` defaults to `process.env` (allowed in `core/config`, but it is a second job). `status()` is 52 lines and hand-lists search, Jooble, enrichment, LLM, Mailchimp, and Google. It omits Gmail, cold email, and crawler. Single-letter locals `v`, `c`, `p`. NestJS role: config reader mixed with secret I/O and a status catalog. |
| Rule broken | `solid.md` S at class and function level (function > 40 lines); NestJS service = one application job |
| Impact now and 10x | Now: the admin provider list can disagree with YAML because a new category is added to the schema and forgotten in `status()`. Gmail can be enabled while the status page never mentions it. At 10x providers the method grows linearly and stays a closed catalog. |
| Fix | Keep secret lookup on this service or a tiny env-secret helper. Build status by walking the composed provider records. Drop categories the admin page does not show, or add them in the same walk. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1a-006

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-006 |
| Severity | High |
| Category | DIP |
| Location | `src/core/database/prisma.service.ts:L25-L26`; `src/core/database/database.module.ts:L6-L10`; `src/core/database/index.ts:L3`; `src/core/database/transaction-runner.ts:L9-L10`; `src/domains/discovery/services/target-sources.service.ts:L3,L261`; `src/domains/crawling/services/sites.service.ts:L5,L112` |
| Evidence | Phase 1 P1-A1-012 treated `PrismaService` export as latent: no domain **service** injected the client. New evidence: `Tx` is `Omit<PrismaClient, …>` and is part of the `@core/database` barrel. `TransactionRunner.run` hands that Prisma client to callers. Domain **services** import `Tx` (`TargetSourcesService`, `SitesService`). Repositories across crawling, discovery, and leads take `tx?: Tx` on the abstract port, so the domain port is a Prisma type. |
| Rule broken | `solid.md` D (domain and services depend on ports, never Prisma); `modules.md` rule 11 (Prisma types never leave infrastructure); anti-pattern “Prisma Outside Infrastructure” |
| Impact now and 10x | Now: application services and repository ports already compile against Prisma’s transaction client. Mapping and table ownership can be bypassed without injecting `PrismaService`. At 10x contexts the first service that calls `tx.company.update` inside a `TransactionRunner` callback will type-check, and depcruise will not fail. |
| Fix | Replace `Tx` on domain ports with an opaque unit-of-work token owned by core. Keep the Prisma transaction client inside `infrastructure/` and `core/database`. Stop exporting `PrismaService` and `Tx` on the surface domain services import. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G1a-007

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-007 |
| Severity | Medium |
| Category | SRP |
| Location | `src/core/fetch/polite-fetch.service.ts:L64-L238` |
| Evidence | File is 288 lines (flag). Public methods: `get`, `isAllowed`, `sitemaps`, `robotsStatus` (under 7). Nest constructor deps: 1. The class still has one capability (polite HTTP). Harm is inside `robotsFor` (L190-238, 49 lines): redirect following, SSRF re-check, scheduling, RFC 9309 status mapping, body cancel, parse, and cache write in one function. `get` (38 lines) repeats hop/SSRF/robots/schedule. Locals `t`, `u`. Line count alone would not be a finding; the mixed robots function is. |
| Rule broken | `solid.md` function > 40 lines; function does one thing at one level of abstraction |
| Impact now and 10x | Now: a robots-cache or redirect-policy change requires reading the whole fetch path; tests must stub DNS, robots, and HTTP together. At 10x crawl volume a robots bug is a site-wide politeness incident, and the function is the hardest unit to change safely. |
| Fix | Keep one `PoliteFetchService` as the public capability. Extract robots fetch/cache/RFC mapping, and keep `get` as redirect + schedule + capped read. Leave SSRF in a small guard used by both. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G1a-008

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-008 |
| Severity | Medium |
| Category | SRP |
| Location | `src/core/types.ts:L1-L110` |
| Evidence | One file exports ID brands, pagination helpers, email/domain/confidence/country value objects, and `parseEmailList`. A crawling service that needs `paginate` also compiles email and country parsers. Locals `p`, `n`, `s`. `solid.md` file rule: one exported concept. |
| Rule broken | `solid.md` S at file level (one exported concept) |
| Impact now and 10x | Now: unrelated edits (page-size cap vs email validation) share one review surface. At 10x value objects this becomes the core grab-bag every context imports. |
| Fix | Split brands, pagination, and value-object parsers into separate core files. Re-export through a barrel if callers need a single import path. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1a-009

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-009 |
| Severity | Low |
| Category | SRP |
| Location | `src/core/config/env.schema.ts:L9-L85` |
| Evidence | Process env must be validated in one place. The same schema also owns search/enrichment/Gmail fake flags, mailbox `TOKEN_ENCRYPTION_KEY`, and `BROWSER_WS_ENDPOINT`. `validateEnv` hardcodes production-required Google/session/super-admin names (L69-76). `OUTBOX_RELAY_DISABLED` and `PROCESS_ROLE` remain absent (Phase 1). Not a full god-schema: env is process-scoped. It is the env cousin of 001. |
| Rule broken | `solid.md` S if adding a context fake or secret always edits the process schema; `modules.md` rule 8 |
| Impact now and 10x | Now: a new paid adapter’s fake flag and production secret list land in this file. At 10x providers the production-required list and fake flags become a second closed catalog. |
| Fix | Keep process-wide keys here. Let each core capability or context register its env fragment (fake flag, secret names, production requirements) for `validateEnv` to compose. Add the missing relay and role keys when those Phase 1 fixes land. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G1a-010

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-010 |
| Severity | Low |
| Category | SRP |
| Location | `src/core/config/config.module.ts:L13-L49`; `src/core/config/providers.controller.ts:L5-L30` |
| Evidence | `config.module.ts` declares two Nest modules: global `CoreConfigModule` and API-only `ConfigHttpModule`. `providers.controller.ts` declares two controllers. Each class matches its Nest role (module vs thin controller). The files do not. `CoreConfigModule` also reads `process.env.NODE_ENV` for `ignoreEnvFile` (L21); that read is inside `core/config`, so modules.md rule 8 is not the issue. |
| Rule broken | `solid.md` file = one exported concept |
| Impact now and 10x | Now: HTTP config wiring and global config loading share a review. At 10x HTTP config endpoints the module file grows a second job. |
| Fix | One module class per file. One controller per file. Keep `ConfigHttpModule` API-only. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1a-011

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-011 |
| Severity | Low |
| Category | Maintenance |
| Location | assigned G1 files listed in the single-letter table above |
| Evidence | Single-letter locals appear in schema refines (`s`, `f`), env transforms (`v`), provider status (`c`, `p`), fetch (`t`, `u`, `a`), scheduler state (`s`), outbox map (`e`), dispatcher map (`h`), CORS split (`s`), and pagination (`p`). None are loop indexes. |
| Rule broken | `solid.md` function-level SRP: names are words, not single letters |
| Impact now and 10x | Now: `s` means search config, scheduler state, or a CORS origin depending on the file. At 10x readers the names hide which document or host is in hand. |
| Fix | Rename to the concept (`search`, `hostState`, `origin`, `provider`, `issue`). Leave `i`/`j`/`k` only as loop indexes. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1a-012

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-012 |
| Severity | Medium |
| Category | Module boundary |
| Location | `src/worker.module.ts:L6-L7`; `src/domain-modules.ts:L16-L32` |
| Evidence | Phase 1 P1-A1-007 recorded the worker importing HTTP modules. New Phase 2 evidence is NestJS class role: the class comment says the worker runs relay, dispatch, and processors, “No HTTP.” The module decorator still spreads `DOMAIN_MODULES`, documented as “registered by both the API and the worker.” `WorkerModule` therefore does not match the worker composition role in `modules.md` rules 1 and 12. |
| Rule broken | `modules.md` NestJS module design 1 and 12; NestJS class role (composition root must match the process) |
| Impact now and 10x | Now: the worker constructs HTTP controllers. Role is enforced later by `PROCESS_ROLE` checks (P1-A1-008). At 10x a new controller or bootstrap loader is live on the worker unless someone remembers the flag. |
| Fix | Make `WorkerModule` import core, `EventsModule`, and worker modules only. Keep HTTP modules on `AppModule`. Align the class comment with the imports. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G1a-013

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-013 |
| Severity | Medium |
| Category | SRP |
| Location | `src/core/database/outbox-relay.service.ts:L46-L86` |
| Evidence | `publishBatch` is 41 lines. Inside one Prisma transaction it claims rows, maps them to `DomainEvent`, publishes to BullMQ, marks published, and on failure increments attempts and stores `lastError`. Core may use Prisma and BullMQ. The function still mixes four jobs. `tick` is a separate drain loop (good). Untyped disable flag is Phase 1, not repeated. |
| Rule broken | `solid.md` function > 40 lines; function does one thing at one level of abstraction |
| Impact now and 10x | Now: a change to retry accounting requires editing the publish path; a BullMQ error policy change sits next to SQL claim. At 10x event volume this is the function every outbox incident starts in. |
| Fix | Keep claim in the transaction. Map the row, publish, and record success or failure as named steps the batch loop calls. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1a-014

| Field | Content |
| --- | --- |
| ID | P2-A2-G1a-014 |
| Severity | Low |
| Category | SRP |
| Location | `src/core/config/providers.schema.ts:L177-L219` |
| Evidence | Phase 1 P1-A1-030 noted `crawler.company_jobs` as a YAML key placement issue. New SOLID evidence: the crawler fragment owns jobs-owned limits (`max_job_pages`, `max_board_requests`, `max_boards`, jobs `concurrency`). Jobs services read `providers.config.crawler.company_jobs`. The schema file’s crawler object therefore changes when jobs read-limits change. |
| Rule broken | `solid.md` S / module ownership: a fragment should change for one context’s reasons |
| Impact now and 10x | Now: a jobs concurrency change edits the crawler schema and the crawler YAML block. At 10x company-job volume, crawler politeness and jobs read caps stay one config object with two owners. |
| Fix | Move company-job read limits to a jobs-owned providers fragment. Keep crawler politeness (`per_domain_concurrency`, `min_delay_ms`, robots, user agent) in the crawler fragment. |
| Effort | S |
| Verified | Suspected |

---

## Open questions

1. After the providers split, does `core/config` remain the composer, or does each context load its own YAML fragment from the same `providers.yaml`?
2. Should `Tx` become an opaque token in Phase 6, or is a branded unit-of-work enough for repository ports?
3. Location-list ownership (Phase 1 open question 1) is still unanswered; this pass did not re-audit discovery.
4. `DomainEventDispatcher.dispatch` records `processed_events` **after** the handler returns. If the handler committed side effects and the ledger write fails, the job retry re-runs the handler. That is idempotency/correctness for Phase 3/5, not scored here as SOLID.

---

## Counts

| Severity | Count | IDs |
| --- | --- | --- |
| Critical | 0 | — |
| High | 3 | 001, 002, 006 |
| Medium | 7 | 003, 004, 005, 007, 008, 012, 013 |
| Low | 4 | 009, 010, 011, 014 |
| **Total** | **14** | |

God-schema verdict: `src/core/config/providers.schema.ts` **is** another `project-config.schema.ts`.
