# A2-G3b — SOLID & SRP: remaining discovery + crawling + connectors (Phase 2 pass B)

**Agent:** A2 SOLID & SRP  
**Group:** G3 pass B — remaining discovery, crawling, connectors  
**Date:** 2026-12-19  
**Mode:** read-only assessment. No `src/` / `prisma/` / `config/` changes.  
**Calibration:** `src/domains/projects/domain/project-config.schema.ts` (255 lines). Ask of every file: **is this another `project-config.schema.ts`?**  
**Standards:** `solid.md`, `modules.md`. Phase 1 map: `phase-1-discovery.md`.  
**Verified:** every finding below is `Suspected` until Phase 5.

Files read (20 listed + calibration + standards):  
`project-config.schema.ts`; `solid.md`; `modules.md`; `phase-1-discovery.md`;  
`discovery/domain/target-source.ts`, `triage.ts`, `rules.ts`;  
`discovery/services/job-source-detector.service.ts`;  
`discovery/repositories/target-source.repository.ts`, `search-run.repository.ts`;  
`discovery/controllers/discovery.controller.ts`, `directed.controller.ts`;  
`discovery/infrastructure/prisma-target-source.repository.ts`;  
`crawling/services/crawler.service.ts` (225), `sites.service.ts`, `page-reader.service.ts`;  
`crawling/crawling.module.ts`, `index.ts`;  
`crawling/repositories/site.repository.ts`;  
`crawling/infrastructure/prisma-site.repository.ts`;  
`crawling/controllers/sites.controller.ts`;  
`crawling/adapters/page-renderer.ts`;  
`connectors/connectors.module.ts`, `index.ts`.  

Supporting greps (not full reads): `process.env` in crawling; single-letter names in the listed files; `SearchRunRepository` / `SiteRepository` / `SitesService` call sites; `NODE_ENV` in `env.schema.ts`; `countryOf` callers; connectors glob (2 files).

Load used for impact: 500–1,000 leads/week and 1 project now; 10,000 leads/week and 10+ projects later.

---

## Checks requested

### Thin controllers

| Controller | Verdict | Evidence |
| --- | --- | --- |
| `SitesController` | Thin | One service. Each handler: DTO/pipe → one `SitesService` call → return (`sites.controller.ts:11-30`). |
| `SearchProfilesController` | Thin | Two services injected (`discovery.controller.ts:17-19`). Handlers call one method. `run` uses `!` on `start()` (`:55`). |
| `SearchRunsController` | Thin | Filter object built from query DTO (`:65-73`); no rules. |
| `DirectedSearchesController` | Thin | Two services (`directed.controller.ts:27-30`). `terms` maps DTO fields (`:76`). `run` uses `!` (`:85`). |

No Prisma, no loops, no business rules in these controllers. `modules.md` rule 9 holds.

### Repository method counts (ISP, flag ~8)

| Port | Methods | Consumers and what they call | ISP? |
| --- | --- | --- | --- |
| `TargetSourceRepository` | **6** (`target-source.repository.ts:16-21`) | `TargetSourcesService` uses all six. Executor/processor use `findById`. | Under flag. `listAll()` is unbounded (scalability, not ISP). |
| `SearchRunRepository` | **15** (`search-run.repository.ts:43-81`) | `SearchRunsService`: `create`, `findById`, `list`, `findActiveForProfile`, `listUnfinishedIds`, `listHits`. `SearchRunExecutor`: `findById`, `markRunning`, `finish`, `pendingExecutions`, `lastExecutedAt`, `spentSince`, `acceptedDomains`, `recordExecution`, `skipExecution`, `failExecution`. Overlap: `findById` only. | **Yes.** HTTP/start vs worker execution vs spend vs hits on one port. |
| `SiteRepository` | **16** (`site.repository.ts:27-51`) | `SitesService`: upsert, finds, list, pages, link, resume ids. `CrawlerService`: `findById`, `markCrawling`, `setRobots`, `markError`, `markDone`, `savePage`, `markBlocked`. Overlap: `findById`. | **Yes.** Query/admin vs crawl writer vs Page store on one port. |

### Crawler SRP

`CrawlerService` is 225 lines (under the 250 file flag). Public methods: `crawl`, `recordFailure` (2). Constructor injects **8**: `SITE_REPOSITORY`, `PoliteFetchService`, `StorageService`, `ProvidersConfigService`, `TransactionRunner`, `OutboxService`, `PAGE_RENDERER`, optional clock (`crawler.service.ts:35-43`). Flag is constructor > 5.

`crawl()` is lines 51–124 (~74 lines, > 40). It decides production identity, walks robots candidates, fetches home + key pages, stores HTML, writes pages, and publishes outbox events. Private `store()` is lines 172–215 (~44 lines). `solid.md` flags a service that orchestrates **and** does I/O **and** holds rules. Domain already owns `parseHtml` / `selectPages` / `needsRendering`; the service still owns fetch-outcome mapping, retry policy, content-hash storage, and event payloads.

Harm (not line count): a robots change, a storage-key change, and a `PageFetched` payload change all edit this class. `PageReader.read` copies the fetch-outcome + HTML + render path (`page-reader.service.ts:31-55` vs `crawler.service.ts:133-170`) with a different error contract (crawler throws `RetryableCrawlError`; reader returns `failed`). Jobs reads pages through `PageReader`; site crawls go through `CrawlerService`. A content-type or render-js fix can land in one path only.

### `process.env` in crawler

Only hit in crawling: `crawler.service.ts:54` `process.env.NODE_ENV === "production"`. `NODE_ENV` is already in `env.schema.ts:10` and read via `ConfigService` in auth/logging. `modules.md` rule 8: no `process.env` outside `core/config`. Crawler already injects `ProvidersConfigService` for `user_agent`. Identity gate mixes typed crawler config with a raw env read. Confirms P1-A1-019 for this file.

### Single-letter names (listed files only)

`solid.md`: names are words, except conventional loop indexes (`i`). Instances:

| File | Lines | Names |
| --- | --- | --- |
| `target-source.ts` | 100, 109, 114, 123, 137 | `s`, `xs`, `x`, `u`, `c` |
| `triage.ts` | 38, 41, 64-65, 77, 85, 101 | `s`, `k`, `w`, `u`, `m`, `n` |
| `job-source-detector.service.ts` | 47-48, 70, 90-92, 96, 99, 102, 111, 123-125, 132-133 | `a`, `e`, `r`, `u`, `b`, `i` (index OK), `x`, `y`, `n`, `p` |
| `discovery.controller.ts` | 64, 84 | `q` |
| `directed.controller.ts` | 89 | `q` |
| `prisma-target-source.repository.ts` | 14, 20, 29, 34 | `r`, `v` |
| `crawler.service.ts` | 66, 99 | `c`, `t` |
| `sites.service.ts` | 47, 92, 99, 116 | `c`, `p` |
| `prisma-site.repository.ts` | 13, 25, 31, 70, 75, 89, 125, 144, 186 | `r`, `s` |
| `sites.controller.ts` | 12, 23 | `q` |
| `page-renderer.ts` | 59 | `b` |
| `rules.ts`, `page-reader.service.ts`, `crawling.module.ts`, `index.ts`, `site.repository.ts`, connectors | — | none |

`triage.ts` and `job-source-detector.service.ts` are the densest. Harm: review and debug of sitemap ranking (`a`/`b`/`u`/`r`) and crawl loops (`c`/`t`) take longer; not a runtime defect.

---

## Another `project-config.schema.ts`?

| File | Verdict |
| --- | --- |
| `project-config.schema.ts` | **Yes.** Canonical god-schema. This pass re-read it as calibration. Discovery still imports `JobAdapterConfig` / `ProjectConfig` / `jobAdapterSchema` from it. |
| `discovery/domain/target-source.ts` | No. One TargetSource rule file, but it also types `DirectedRun` (second aggregate) and imports projects types. |
| `discovery/domain/triage.ts` | No. Cohesive hit scoring. Closest to the `eligibility.ts` good example. |
| `discovery/domain/rules.ts` | No. Two jobs in 45 lines: `triageRules` + `countryOf`. |
| `job-source-detector.service.ts` | No. One detector. Imports `JobAdapterConfig` from projects. |
| `search-run.repository.ts` | Not config. Wide port covering SearchRun + SearchExecution + SearchHit + provider spend. |
| `prisma-target-source.repository.ts` | No. Named DIP example in `solid.md:59`. Still parses adapter JSON with `jobAdapterSchema`. |
| `crawler.service.ts` | No. Crawl orchestrator. Mixed I/O, not a multi-context schema. |
| `sites.service.ts` | No. Wide query/command service (11 public methods). |
| `site.repository.ts` | Not config. Wide port covering Site + Page + crawl state. |
| `crawling/index.ts` | No. Narrow barrel: modules, events, `SitesService`, `PageReader`, types. |
| `page-renderer.ts` | No. Port + two adapters in 70 lines. |
| `connectors/*` | No. Empty Phase 1 stub. YAML `connector` / `connector_config` still live in the god-schema (`project-config.schema.ts:145-146`). |

---

## What is in good shape

- Listed controllers are thin. Sites HTTP is read-only and paginated at the service.
- `TargetSourceRepository` is 6 methods; Prisma stays in infrastructure; token pattern is in place (callers inject `TARGET_SOURCE_REPOSITORY`).
- `triageHit` / `scoreHit` are pure domain rules with one reason to change.
- `PageRenderer` is a port with a token; `NoopRenderer` and `RemoteBrowserRenderer` both return `RenderedPage | null`. Module factory picks the adapter from `BROWSER_WS_ENDPOINT` (`crawling.module.ts:17-22`).
- `CrawlingWorkerModule` keeps `CrawlerService` and the processor off the API module.
- Crawling barrel does not export repository tokens or the crawler. Other contexts import `SitesService` / `PageReader`.
- `PrismaSiteRepository` maps rows field-by-field (`toSite` / `toPage`).
- Connectors remain an empty module + barrel; no premature adapters.

---

## Findings

### P2-A2-G3b-001

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-001 |
| Severity | High |
| Category | DIP |
| Location | `src/domains/discovery/infrastructure/prisma-target-source.repository.ts:4,16`; `src/domains/discovery/domain/target-source.ts:4,19,162-168`; `src/domains/discovery/domain/rules.ts:1,6-7`; `src/domains/discovery/services/job-source-detector.service.ts:5,33` |
| Evidence | Phase 2 re-read confirms P1-A1-002 / P1-A1-G3-002 / G3-007. Repository parses `TargetSource.adapter` with `jobAdapterSchema` from `@domains/projects`. Domain `TargetSource.adapter` is `JobAdapterConfig`. `keywordsFor` takes `Pick<ProjectConfig, "directed_searches" \| "relevance">`. `triageRules` takes `Pick<ProjectConfig, "relevance" \| "enterprise_watchlist">`. Detector return type is `JobAdapterConfig` from projects. Mapper spreads the Prisma row (`...rest`) after peeling `adapter`. |
| Rule broken | `solid.md` DIP example (this repository); `modules.md` barrel-schema gap |
| Impact | Now: discovery cannot load or type its own TargetSource / triage inputs without the projects schema. At 10× adapters, a projects-only union edit fails `jobAdapterSchema.parse` on every stored row and every directed run. |
| Fix | Discovery owns adapter + directed-search + relevance types. Repository parses with that schema. Services map `ProjectsService` views into discovery types. Stop exporting `jobAdapterSchema` from the projects barrel. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3b-002

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-002 |
| Severity | Medium |
| Category | ISP |
| Location | `src/domains/discovery/repositories/search-run.repository.ts:42-81` |
| Evidence | 15 abstract methods: run lifecycle, execution queue, hit list, accepted domains, freshness (`lastExecutedAt`), provider spend (`spentSince`). `SearchRunsService` (`search-runs.service.ts:26`) uses start/list/hits/recover. `SearchRunExecutor` (`search-run-executor.service.ts:48,62-198`) uses execute/record/fail/skip/spend. Shared method: `findById`. |
| Rule broken | `solid.md` ISP: repository > ~8 methods; consumer uses a fraction of the port |
| Impact | Now: HTTP start and worker execution compile against spend and hit APIs they do not call. At 10×, a hits-query change or a budget-query change forces both services and the Prisma class to move together. |
| Fix | Split by role: `SearchRunWriter` (create/status), `SearchRunReader` (list/hits), `SearchExecutionStore` (pending/record/skip/fail), `SearchSpendQuery` (`spentSince` / `lastExecutedAt`). |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3b-003

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-003 |
| Severity | Medium |
| Category | ISP |
| Location | `src/domains/crawling/repositories/site.repository.ts:25-51`; consumers `sites.service.ts:40-113`, `crawler.service.ts:52-220` |
| Evidence | 16 abstract methods mixing Site register/query, Page read/write, company link, crawl-state marks. `CrawlerService` never calls `list` / `listPages` / `findPage` / `allPages` / `linkCompany` / `upsertFromHit`. `SitesService` never calls `markCrawling` / `setRobots` / `markBlocked` / `markError` / `markDone` / `savePage`. Overlap: `findById`. |
| Rule broken | `solid.md` ISP |
| Impact | Now: crawl persistence and admin/query persistence share one fake in tests. At 10× sites, a Page-list change and a crawl-status change edit the same port and Prisma class (193 lines). |
| Fix | Split `SiteQueryRepository`, `SiteCrawlWriter`, `PageRepository`. Keep one Prisma class only if it implements all three tokens; services inject the role they use. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3b-004

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-004 |
| Severity | Medium |
| Category | ISP / SRP |
| Location | `src/domains/crawling/services/sites.service.ts:22-119`; `src/domains/crawling/index.ts:10` |
| Evidence | 11 public methods (flag > 7): `registerFromHit`, `enqueue`, `resumeUnfinished`, `list`, `get`, `findByDomain`, `crawledIds`, `pages`, `page`, `pageSources`, `linkCompany`. Call sites: HTTP uses list/get/pages/page. Extraction uses `enqueue`, `list`, `pageSources`. Jobs uses `findByDomain`, `crawledIds`, `pageSources`, `registerFromHit`. Leads uses `get`, `linkCompany`. Processor uses `resumeUnfinished`, `registerFromHit`. Barrel exports this one class as the crawling query surface. |
| Rule broken | `solid.md` class > 7 public methods; ISP; `modules.md` barrel = query services |
| Impact | Now: leads linking a company depends on crawl-enqueue and extraction HTML-source methods. At 10×, jobs/extraction/leads all recompile when any SitesService role changes. |
| Fix | Export a narrow `SitesQueryService` (get/list/pages/pageSources/crawledIds/findByDomain). Keep register/enqueue/resume and `linkCompany` on command methods or a second service. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3b-005

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-005 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/crawling/services/crawler.service.ts:32-124,133-215` |
| Evidence | Harm confirmed, not the 225-line count. Constructor 8 deps. `crawl()` ~74 lines: production identity, robots candidate loop, home fetch, key-page loop, skip notes, `markDone` + `SiteCrawled`. `fetchPage` maps every `FetchOutcome` and retry statuses. `store()` hashes HTML, writes object storage, saves the page, records `PageFetched`. Domain helpers are used; I/O and event payloads stay in the service. |
| Rule broken | `solid.md` constructor > 5; function > 40 lines; service that orchestrates and does I/O |
| Impact | Now: one class is the unit test surface for robots, retry, storage, and outbox. At 10× crawls/week, a storage or event-payload change risks the robots loop. |
| Fix | Keep `CrawlerService.crawl` as orchestration. Move fetch-outcome mapping + render to the same reader `PageReader` uses. Move hash/storage/page+outbox write to a page-store collaborator. Read `NODE_ENV` from typed config (see 007). |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3b-006

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-006 |
| Severity | Medium |
| Category | SRP / Liskov (same job, two contracts) |
| Location | `src/domains/crawling/services/crawler.service.ts:133-170`; `src/domains/crawling/services/page-reader.service.ts:13-55` |
| Evidence | Both fetch through `PoliteFetchService`, reject non-HTML, then optionally render with `PAGE_RENDERER` using `crawler.render_js`. Crawler throws `RetryableCrawlError` on network/retry HTTP and stores pages. `PageReader` returns `{ kind: "failed" }` and does not persist. Jobs (`company-jobs.service.ts`) uses `PageReader`; site crawls use `CrawlerService`. Comment on `PageReader`: “Reads one page the way the crawler does.” |
| Rule broken | `solid.md` SRP (two implementations of one page-read policy); Liskov if they are meant to honor one read contract |
| Impact | Now: HTML content-type and `render_js` already exist twice. At 10× company-job reads plus site crawls, a robots/render bug can be fixed on one path only. |
| Fix | One page-read function/port used by crawler and `PageReader`. Crawler adds retry + persist; reader maps the same outcomes to `ReadPage`. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3b-007

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-007 |
| Severity | Medium |
| Category | DIP / config |
| Location | `src/domains/crawling/services/crawler.service.ts:54-58`; `src/core/config/env.schema.ts:10` |
| Evidence | Production identity check reads `process.env.NODE_ENV`. Typed `NODE_ENV` already exists and is used through `ConfigService` in `auth.controller.ts` and `logging.module.ts`. Crawler already injects `ProvidersConfigService` for `user_agent`. Grep of `src/domains/crawling` found no other `process.env`. Confirms P1-A1-019 on this file. |
| Rule broken | `modules.md` rule 8 |
| Impact | Now: unit tests must stub `process.env`; typed config and the crawl gate can drift. At 10× worker replicas the check still works if `NODE_ENV` is set, but a missing raw env skips the production identity gate even if boot parsed a default. |
| Fix | Inject typed env (`ConfigService` or a crawling config port). Drop `process.env` from the domain service. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3b-008

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-008 |
| Severity | Low |
| Category | Module encapsulation |
| Location | `src/domains/crawling/crawling.module.ts:14-26,36` |
| Evidence | `exports: shared` includes `SITE_REPOSITORY` and `PAGE_RENDERER`. Grep: those tokens are injected only inside crawling (`sites.service.ts`, `crawler.service.ts`, `page-reader.service.ts`). Other contexts call `SitesService` / `PageReader`. Confirms P1-A1-G3-006 with current call sites. |
| Rule broken | `modules.md` rule 2 |
| Impact | Now: convention holds. At 10× a new consumer of `CrawlingModule` can inject the Prisma-backed repo and write `sites` / `pages`. |
| Fix | Export `SitesService` and `PageReader` only. Keep tokens for the worker module via importing `CrawlingModule` providers, or export the worker-needed services without the repository token. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3b-009

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-009 |
| Severity | Low |
| Category | SRP |
| Location | `src/domains/discovery/domain/rules.ts:5-18,40-45`; `src/domains/discovery/domain/target-source.ts:59-82` |
| Evidence | `rules.ts` maps project relevance into `TriageRules` and also owns `COUNTRY_BY_NAME` + `countryOf` (unknown location → `"US"`). Only caller of `countryOf`: `search-run-executor.service.ts:100`. `target-source.ts` defines TargetSource rules and also `DirectedRun` / `RunCounter` (DirectedRun is its own aggregate in `domain-design.md`). |
| Rule broken | `solid.md` file: one exported concept |
| Impact | Now: small files, easy to follow. At 10×, country-from-location and directed-run counters change for different reasons than TargetSource / triage mapping. |
| Fix | Move `countryOf` next to search-run location handling. Move `DirectedRun` types to `directed-run.ts`. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3b-010

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-010 |
| Severity | Low |
| Category | SRP (naming) |
| Location | Listed files in the single-letter table above; densest: `triage.ts:38-101`, `job-source-detector.service.ts:47-133`, `prisma-site.repository.ts` (`r` row alias) |
| Evidence | Owner kickoff + `solid.md` function SRP: words, not single letters, except loop indexes. Controllers use `q` for query DTOs. Detector uses `a`/`b`/`u`/`r` in sitemap ranking. |
| Rule broken | `solid.md` Names are words |
| Impact | Now: local functions stay short. At 10× adapters and crawl volume, sitemap and crawl loops are harder to review. No runtime fault. |
| Fix | Rename to `source`, `row`, `url`, `query`, `candidate`, `target`, `page`, `browser`. Keep `i` as a loop index. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3b-011

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-011 |
| Severity | Low |
| Category | SRP (file) |
| Location | `src/domains/discovery/controllers/discovery.controller.ts:15-87`; `src/domains/crawling/adapters/page-renderer.ts:10-69`; `src/domains/crawling/services/crawler.service.ts:15-19` |
| Evidence | `discovery.controller.ts` exports two controllers (`SearchProfilesController`, `SearchRunsController`). `page-renderer.ts` exports the port, `NoopRenderer`, and `RemoteBrowserRenderer`. `crawler.service.ts` also exports `RetryableCrawlError`. Line counts are small (88 / 70 / 225). |
| Rule broken | `solid.md` one exported concept per file |
| Impact | Now: little harm. At 10×, renderer connection policy and the port contract share a file; search-profile HTTP and search-run HTTP share a file. |
| Fix | Split when those files next change: one controller per file; port vs adapters; error class beside the processor or in `domain/`. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3b-012

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-012 |
| Severity | Low |
| Category | Mapper / DIP |
| Location | `src/domains/discovery/infrastructure/prisma-target-source.repository.ts:14-16,51` |
| Evidence | `toTargetSource` spreads the Prisma row into the domain type. `create` spreads `NewTargetSource` into Prisma `data`. `PrismaSiteRepository` maps fields explicitly. Extra Prisma columns would leak onto `TargetSource`. Adapter JSON is the only field re-parsed. |
| Rule broken | `modules.md` rule 11: mappers at the boundary; Prisma types never leave infrastructure |
| Impact | Now: column set matches the domain type. At 10× a new Prisma column appears on API/domain objects until someone notices. Combined with 001, a bad adapter JSON throws Zod inside the repository. |
| Fix | Explicit field map like `toSite`. Catch/parse adapter JSON into a typed error. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3b-013

| Field | Content |
| --- | --- |
| ID | P2-A2-G3b-013 |
| Severity | Info |
| Category | Module stub |
| Location | `src/domains/connectors/connectors.module.ts:7-8`; `src/domains/connectors/index.ts:1` |
| Evidence | Glob: two files. Empty `@Module({})`. Barrel exports the module only. No tokens, controllers, adapters, or events. `project.connector` / `connector_config` already exist on the god-schema. Confirms P1-A1-G3-014. |
| Rule broken | None today. Phase 9 must add ports without other contexts importing connector internals (`domain-design.md` anti-corruption layer). |
| Impact | Now: boundary exists. Phase 9 / 10× projects: first connector must not grow a closed `switch` on `project.connector`. |
| Fix | Leave the stub. When built: `connectors.tokens.ts`, `adapters/<site>/`, register `{ slug, factory }`. |
| Effort | — |
| Verified | Suspected |

---

## Open questions (for Phase 2 synthesis)

1. After the schema split, does `JobSourceDetector` return a discovery-owned adapter type, and do jobs keep calling the detector or a jobs port? (P1 barrel leak; this pass only re-read the detector.)
2. Should `SearchRunRepository.spentSince` live on a spend port owned with provider budgets?
3. Is `SitesService.pageSources` (storage keys) allowed on the public crawling query surface for extraction, or should extraction receive HTML through a narrower port?

---

## Counts

| Severity | Count |
| --- | --- |
| Critical | 0 |
| High | 1 |
| Medium | 6 |
| Low | 5 |
| Info | 1 |
| **Total** | **13** |

Controllers in this pass: thin. `TargetSourceRepository`: 6 methods, ISP OK. `SearchRunRepository`: 15. `SiteRepository`: 16. Crawler: SRP harm from mixed I/O and 8 constructor deps, not from 225 lines. `process.env.NODE_ENV` confirmed at `crawler.service.ts:54`.
