# A2-G3a — Discovery hotspots (Phase 2 SOLID & SRP)

**Agent:** A2 SOLID & SRP  
**Group:** G3 Discovery, pass A (hotspots)  
**Date:** 2026-12-19  
**Mode:** read-only. No `src/` / `prisma/` / `config/` changes.  
**Calibration:** `src/domains/projects/domain/project-config.schema.ts` (255 lines). Ask of every file: **is this another `project-config.schema.ts`?**  
**Verified:** every finding below is `Suspected` until Phase 5.

Line counts confirmed with `wc -l`. Flags in `solid.md` are review triggers; each finding below cites harm.

---

## Files read

Required first: `project-config.schema.ts`, `solid.md`, `modules.md`, Decision 0004, Decision 0014, `phase-1-discovery.md`. Also `anti-patterns.md` (god-schema table) and `raw/A1-G3.md` (Phase 1 G3 notes).

Hotspots (line counts confirmed):

| File | Lines |
| --- | --- |
| `src/domains/discovery/adapters/job-api.adapters.ts` | 449 |
| `src/domains/discovery/domain/posting.ts` | 366 |
| `src/domains/discovery/services/target-sources.service.ts` | 331 |
| `src/domains/discovery/services/search-profiles.service.ts` | 298 |
| `src/domains/discovery/services/directed-run-executor.service.ts` | 249 |
| `src/domains/discovery/services/search-run-executor.service.ts` | 234 |
| `src/domains/discovery/adapters/job-source.registry.ts` | 55 |
| `src/domains/discovery/adapters/search-provider.registry.ts` | 81 |
| `src/domains/discovery/adapters/job-source.port.ts` | 73 |
| `src/domains/discovery/adapters/search-provider.port.ts` | 80 |
| `src/domains/discovery/domain/job-boards.ts` | 142 |
| `src/domains/discovery/index.ts` | 39 |
| `src/domains/discovery/discovery.module.ts` | 76 |

LSP skim (counted toward the ~25-file cap): `serper.adapter.ts` (49), `brave.adapter.ts` (46), `jibe.adapter.ts` (102), `job-pages.adapter.ts` (140). Extra skim for the third live search adapter and the fakes: `serpapi.adapter.ts` (55), `fake-search.adapter.ts` (57), `fake-job-source.adapter.ts` (57). Supporting: `discovery.tokens.ts`, `polite-fetch.service.ts` timeout, jobs consumers of the discovery barrel.

Grep: discovery for single-letter names; `@domains/discovery` consumers; `provider.search(`; timeouts / `AbortSignal`.

---

## Answers to the pass goals

### Is `job-api.adapters.ts` another god-file?

**Yes as an adapter packing file; no as a second `project-config.schema.ts`.** It does not own multi-context YAML. It does pack three adapter classes (`JoobleAdapter:69`, `AtsFeedAdapter:216`, `WorkdayAdapter:395`), six vendor Zod bodies, shared `callApi`, and `workdayPostedDay` into 449 lines. `AtsFeedAdapter.load` if-chains `greenhouse` / `lever` / `ashby`, then falls through to SmartRecruiters (`:249-353`). Harm already happened: Ashby landed as another branch in this file (P1-A1-G3-009). A new ATS still edits this file, the closed `jobAdapterSchema` union, `JobSourceRegistry.build`, and `job-boards.ts`.

### Is `posting.ts` one cohesive parser or many jobs?

**Many jobs.** The file is 366 lines and exports HTML decode, URL canonicalisation, country/state/place parsing, title scoring, company-name normalisation, hiring-contact extraction, Decision 0006 contact reduction, schema.org JSON-LD parse, heuristic job-page parse, sitemap parse, and a filter hash. Jobs imports the scoring, contact, and HTML parsers through the discovery barrel (`company-jobs.service.ts:12-29`, `company-jobs.ts:3-12`). A schema.org fix is a discovery change that jobs tests must follow. Closest discovery analogue to the god-schema: one file many features and two contexts touch. It is a parser toolkit, not a config schema.

### Do registries violate OCP?

**Yes.** `JobSourceRegistry.build` switches on `adapter.type` (`:36-53`); `readsWebsite` is a closed `jibe || job_pages` check (`:30-32`). Unknown types fall through to `AtsFeedAdapter`. `SearchProviderRegistry.build` is a nested ternary on `"serper"` / `"serpapi"` / `"brave"` (`:70-77`). A new provider is a registry edit, which Decision 0004 and `solid.md` OCP forbid. Ports have no injection tokens (`discovery.tokens.ts` has repository/queue/clock/HTTP-override tokens only).

### Do adapters honor the same port contract (LSP)?

**Job-source adapters: mostly yes on error type and empty results; website vs API timeout paths differ by design of the fetcher.** All live job adapters throw `JobSourceError`. API adapters share `callApi` with a 30s `AbortSignal.timeout` (`job-api.adapters.ts:19-44`). Jibe and job-pages go through `PoliteFetchService`, which aborts at `crawler.page_timeout_ms` (`polite-fetch.service.ts:170-187`). Empty feeds yield no postings (or end the generator). Job-pages can yield per-page `failed` / `not_a_posting` / `blocked_robots`; API adapters throw on source-level failure. The port allows both.

**Search adapters: same `SearchProviderError` and `results: []`, but timeouts and `num`/`location` are not substitutable.** Live adapters share `requestJson` and return empty arrays when organic results are missing. None set their own timeout. The port’s `signal` is optional; `SearchRunExecutor` calls `provider.search(req)` with no signal (`search-run-executor.service.ts:205`). A hung Serper/Brave/SerpAPI call has no adapter-level abort, unlike job APIs (30s) and website reads (`page_timeout_ms`). Brave silently caps `count` at 20 (`brave.adapter.ts:28`) while the port documents `num` 1–100 and profiles allow up to 100 (`project-config.schema.ts:56`). Brave also folds location into the query text (`:25-27`). Fallback onto Brave is not the same search.

### Constructor / method flags with harm

| Unit | Flag | Harm evidence |
| --- | --- | --- |
| `SearchProfilesService` | 298 lines; constructor 9; 8 public methods | YAML mirror, UI CRUD, location-list expansion, provider-name checks, and schedule `view()` share one class. A reload bug and a UI create bug share a file. |
| `TargetSourcesService` | 331 lines; constructor 6; 10 public methods | YAML mirror, UI CRUD, Decision 0014 terms decisions, and survey writes share one class. Terms-clearing and YAML field mapping have the same change surface. |
| `DirectedRunExecutor` | constructor 8; 249 lines (under 250) | Run loop, Jooble daily budget (`adapter.type !== "jooble"` at `:144`), region policy, contact reduction, and outbox live together. A new metered feed edits the executor. |
| `SearchRunExecutor` | constructor 9; 234 lines | Orchestration plus in-process `nextCallAt` Map (`:45`, `:228-232`) and a `search()` call with no timeout signal. |
| `JobSourceRegistry` / `SearchProviderRegistry` | constructors 4 / 3 | Size is fine; harm is the closed `build` lists, not the constructor count. |

---

## Another `project-config.schema.ts`?

| File | Verdict |
| --- | --- |
| `project-config.schema.ts` | **Yes.** Canonical god-schema. Discovery still imports `JobAdapterConfig` / `ProjectConfig` from it. |
| `job-api.adapters.ts` | **No as config; yes as a multi-provider packing file** that grows whenever a feed is added. |
| `posting.ts` | **No as config; yes as a multi-job toolkit** shared by discovery and jobs. |
| `discovery/index.ts` | **God barrel:** search, directed sources, board detection, HTML parsers, adapter registry. |
| `job-boards.ts` | Closed host/`feedBoard` list. Not a config god-file; OCP cousin of the adapter union. |
| `target-sources.service.ts` / `search-profiles.service.ts` | Fat application services (YAML mirror + app writes), not config schemas. |

---

## What is in good shape

- `JobSourceAdapter` and `SearchProvider` ports are small (ISP holds).
- Live search adapters share `requestJson` → `SearchProviderError`; missing organic results become `[]`.
- Live job API adapters share `callApi` → `JobSourceError` and a 30s timeout.
- Website adapters receive only `PageFetcher` (`JibeAdapter`, `JobPagesAdapter`); registry comment matches Decision 0014.
- Directed-run contact reduction calls `compliance.decidePolicy` rather than copying the EU/UK YAML refine (`directed-run-executor.service.ts:237-248`).
- Worker executors sit on `DiscoveryWorkerModule`; API module does not register them.
- Repositories stay behind Symbol tokens. No `forwardRef()`.

---

## Findings

### P2-A2-G3a-001

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-001 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/discovery/adapters/job-api.adapters.ts:L1-L449` |
| Evidence | 449 lines. Three exported adapters, six vendor schemas, shared `callApi`, Workday date parser. `AtsFeedAdapter.load` branches on four ATS types (`:249-353`). Phase 1 flagged the line count (P1-A1-029 / G3-009); harm is the shared change surface: Jooble key/paging, Greenhouse JSON, and Workday offsets land in one file. |
| Rule broken | `solid.md` SRP file > 250 with harm; one exported concept per file |
| Impact | Now: a Jooble or Workday fix reopens ATS mapping. At 10× boards this file keeps growing. |
| Fix | One adapter file per feed (`jooble`, `greenhouse`, `lever`, `smartrecruiters`, `ashby`, `workday`). Keep `callApi` in a small shared module. |
| Effort | M |
| Verified | Suspected |

**Is this another `project-config.schema.ts`?** No as config. Yes as a packing file that grows with every new provider.

### P2-A2-G3a-002

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-002 |
| Severity | High |
| Category | OCP |
| Location | `src/domains/discovery/adapters/job-api.adapters.ts:L211-L223, L249-L353`; `job-source.registry.ts:L51-L52` |
| Evidence | `Feed` is a closed union of four ATS types. `load` if-chains three, then defaults to SmartRecruiters. Registry `default:` also constructs `AtsFeedAdapter`. Adding Ashby already extended these branches. A new type that is not an ATS feed would be built as `AtsFeedAdapter` until the switch is edited. |
| Rule broken | `solid.md` OCP; Decision 0004 (new provider = new adapter file); Decision 0014 (one adapter per way of reading) |
| Impact | Now: four products share one class. At 10× ATS boards the if-chain and the default become the extension point. |
| Fix | One class per ATS feed. Registry looks up a factory by type; no `default:` adapter. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3a-003

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-003 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/discovery/domain/posting.ts:L1-L366`; barrel `index.ts:L21-L35`; consumers `jobs/services/company-jobs.service.ts:L12-L29`; `jobs/domain/company-jobs.ts:L3-L12` |
| Evidence | 366 lines, ~16 exported functions covering decode, URLs, geo, scoring, contacts, JSON-LD, heuristic page parse, sitemaps, and hashing. Jobs runs `scorePosting`, `jobPostingsFromHtml`, `jobPostingFromPage`, `postingContact`, `canonicalJobUrl`. Phase 1 asked Phase 2 to confirm: this is many jobs, not one parser. |
| Rule broken | `solid.md` SRP; jobs owns `JobPosting` (`domain-design.md`) |
| Impact | Now: a JSON-LD or contact-regex change is a discovery edit that jobs must follow. At 10× company-site volume the shared file is the incident surface. |
| Fix | Split by job: HTML/JSON-LD parse, place parse, title score, contact extract, sitemap. Give jobs a stable posting contract or move company-page parse next to `JobPosting`. Stop exporting parsers from the discovery barrel. |
| Effort | L |
| Verified | Suspected |

**Is this another `project-config.schema.ts`?** Closest discovery analogue. Parser toolkit, not a config schema.

### P2-A2-G3a-004

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-004 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/discovery/domain/posting.ts:L186-L228`; `directed-run-executor.service.ts:L237-L248`; `jobs/domain/company-jobs.ts:L156-L159` |
| Evidence | `postingContact` encodes hiring vs accommodation/privacy/webmail rules. `genericContactOnly` applies Decision 0006 generic-inbox reduction. Both live in the discovery parser file and are reused by jobs. Directed-run executor then calls `decidePolicy` and `genericContactOnly`. |
| Rule broken | `solid.md` SRP; policy belongs in the owning context (`compliance` for region; outreach/jobs for contact keep-rules) |
| Impact | Now: a compliance contact rule change edits a discovery parser. At 10× regions the same helpers stay the hidden policy home. |
| Fix | Keep extraction of emails/phones in a posting helper. Move “may we keep this contact” next to `decidePolicy` or the jobs keep-rules. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3a-005

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-005 |
| Severity | High |
| Category | OCP |
| Location | `src/domains/discovery/adapters/job-source.registry.ts:L30-L53`; `job-source.port.ts:L35`; `project-config.schema.ts:L69-L104` |
| Evidence | `build` switches on eight adapter types. `readsWebsite` hard-codes `jibe` and `job_pages`. Port `type` is `JobAdapterConfig["type"] \| "fake"`. Schema remains a closed `z.discriminatedUnion`. Confirms P1-A1-003 / G3-003 with the live switch and the `default:` fallthrough. |
| Rule broken | `solid.md` OCP; Decision 0004; CLAUDE.md STOP on a new closed type switch |
| Impact | Now: a new adapter edits projects, registry, and often `job-api.adapters.ts` or `job-boards.ts`. At 10× boards the switch and union both grow. |
| Fix | Each adapter registers `{ type, schema, factory, readsWebsite }` in a discovery-owned registry. Port `type` is `string`. |
| Effort | L |
| Verified | Suspected |

### P2-A2-G3a-006

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-006 |
| Severity | Medium |
| Category | OCP |
| Location | `src/domains/discovery/adapters/search-provider.registry.ts:L63-L79`; `discovery.tokens.ts:L1-L13` |
| Evidence | `build` is `name === "serper" ? … : name === "serpapi" ? … : name === "brave"`. Unknown enabled names with a key return `null` and drop out of `chain()`. No `SEARCH_PROVIDER` token. Confirms P1-A1-G3-008. |
| Rule broken | `solid.md` OCP; Decision 0004; `modules.md` ports as tokens |
| Impact | Now: a fourth search vendor edits this registry. At 10× the ternary and the silent `null` hide misnamed providers. |
| Fix | Register search adapters by name from `providers.yaml`. Unknown enabled name fails closed. Inject the port or a factory token. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3a-007

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-007 |
| Severity | Medium |
| Category | OCP |
| Location | `src/domains/discovery/domain/job-boards.ts:L54-L102` |
| Evidence | `feedBoard` if-chains Greenhouse, Lever, SmartRecruiters, Ashby, Workday hosts and constructs `JobAdapterConfig` literals. A new listing-API board edits this domain file plus the schema and registry. |
| Rule broken | `solid.md` OCP; Decision 0018 addendum (any board with a published listing API) |
| Impact | Now: five host families. At 10× boards detection stays a closed list in discovery domain. |
| Fix | Each feed adapter owns `match(url) → JobAdapterConfig \| null`. `detectJobBoard` walks the registered matchers. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3a-008

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-008 |
| Severity | High |
| Category | LSP |
| Location | `search-provider.port.ts:L27, L46-L54`; `serper.adapter.ts:L26-L37`; `brave.adapter.ts:L24-L34`; `serpapi.adapter.ts:L26-L39`; `search-run-executor.service.ts:L205`; contrast `job-api.adapters.ts:L31` and `polite-fetch.service.ts:L170-L172` |
| Evidence | `solid.md` LSP: adapters honor timeouts. Search `requestJson` forwards `init` only; adapters attach `signal` only when the caller passes one. The executor calls `provider.search(req)` with no signal. Job APIs abort at 30s; website reads abort at `page_timeout_ms`. Search calls can hang for the platform fetch default. |
| Rule broken | `solid.md` LSP (honor timeouts); Decision 0004 contract tests against every adapter |
| Impact | Now: one stuck search vendor can stall a worker run. At 10× query volume a hung call holds a BullMQ slot. |
| Fix | Give `requestJson` a timeout (or require the executor to pass `AbortSignal.timeout`). Same abort behaviour on Serper, SerpAPI, Brave, and the fake. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3a-009

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-009 |
| Severity | Medium |
| Category | LSP |
| Location | `search-provider.port.ts:L6-L7`; `brave.adapter.ts:L25-L28`; `project-config.schema.ts:L56`; `search-provider.registry.ts:L56-L60` |
| Evidence | Port: `num` is 1–100; `location` is Google/Serper canonical form. Brave sets `count` to `min(req.num, 20)` and appends city text to `q`. Profiles allow `max_results_per_query` up to 100. `chain()` can fall back to Brave after Serper. |
| Rule broken | `solid.md` LSP (same contract); Decision 0004 |
| Impact | Now: a fallback run can silently return fewer hits and a different location semantics. At 10× profiles that ask for 30–100 results, Brave under-delivers without a typed error. |
| Fix | Document Brave’s cap on the port, or page Brave until `num` is met. Map `location` the same way or refuse Brave when a canonical location is required. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3a-010

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-010 |
| Severity | Low |
| Category | LSP |
| Location | `fake-search.adapter.ts:L19`; `fake-job-source.adapter.ts:L50-L51`; `job-source.port.ts:L32`; `job-pages.adapter.ts:L85-L87` |
| Evidence | Fake search `search(req)` ignores `AbortSignal`. Fake job source returns when `i >= ctx.maxRequests` and does not yield `more_left`. Job-pages yields `more_left` with `remaining`. Tests force `SEARCH_FAKE=true` (`test/helpers/setup-env.ts:18`), so contract gaps in the fakes are the path CI runs. |
| Rule broken | `solid.md` LSP; Decision 0004 (every port has a fake; contract tests against every adapter) |
| Impact | Now: tests cannot see abort or resume-at-limit behaviour. At 10× a fake that diverges hides a live adapter bug. |
| Fix | Fakes honor the same optional signal, empty-result, error type, and `more_left` rules as live adapters. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3a-011

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-011 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/discovery/services/search-profiles.service.ts:L32-L45, L47-L50, L209-L218` |
| Evidence | 298 lines. Constructor injects 9: profiles repo, projects, search registry, location lists, providers config, tx, outbox, audit, clock. Public methods: bootstrap, list, get, require, create, update, syncProject, view. `view()` computes cron `nextRunAt` and `scheduleActive`. Bootstrap reads `process.env.PROCESS_ROLE` (`:49`). |
| Rule broken | `solid.md` constructor > 5, class > 7 public methods, file > 250 — with harm: YAML mirror, UI writes, and schedule projection share one class |
| Impact | Now: a YAML sync bug and a UI create bug share this file. At 10× projects every profile change lands here. |
| Fix | Split config-mirror from app writes. Move schedule projection next to `SearchSchedulesService`. Read role from typed config. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3a-012

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-012 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/discovery/services/target-sources.service.ts:L31-L42, L45-L47, L137-L180, L190-L258` |
| Evidence | 331 lines. Constructor 6. Public methods: bootstrap, list, require, create, update, setTerms, requestSurvey, applySurvey, listAll, syncProject. Terms decisions (Decision 0014: restricted never read until a super admin clears with a note) live beside YAML mirror and CRUD. `applySurvey` is a worker write on the same class. Bootstrap reads `PROCESS_ROLE` (`:46`). |
| Rule broken | `solid.md` file > 250, constructor > 5, class > 7 — harm: terms policy, survey results, and YAML sync share one change surface |
| Impact | Now: a terms-clearing bug and a YAML mapping bug share this file. At 10× sources this is the directed-search admin hotspot. |
| Fix | Split YAML mirror, app CRUD, and terms/survey writes. Keep the Decision 0014 note rule in one named method. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3a-013

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-013 |
| Severity | Medium |
| Category | SRP / OCP |
| Location | `src/domains/discovery/services/directed-run-executor.service.ts:L54-L63, L75-L81, L142-L154` |
| Evidence | Constructor injects 8. File is 249 lines (under the 250 flag). `requestLimit` special-cases `adapter?.type !== "jooble"`. Production identity check reads `process.env.NODE_ENV` and `JobSourceRegistry.readsWebsite`. `save` mixes URL checks, counters, contact policy, and outbox. |
| Rule broken | `solid.md` constructor > 5; OCP (metered feeds named in the executor); `modules.md` rule 8 (`process.env`) |
| Impact | Now: Jooble’s daily cap is an executor branch. At 10× a second metered feed edits this run loop. |
| Fix | Ask the adapter (or registry) for metering and request budget. Keep the executor as run loop + persist. Read env from typed config. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3a-014

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-014 |
| Severity | Medium |
| Category | SRP / LSP |
| Location | `src/domains/discovery/services/search-run-executor.service.ts:L45-L58, L205, L228-L232` |
| Evidence | Constructor injects 9. In-process `nextCallAt` Map paces providers per replica. `provider.search(req)` passes no abort signal (see 008). File is 234 lines; harm is the constructor plus the missing timeout, not the line count. |
| Rule broken | `solid.md` constructor > 5; LSP timeouts; scalability replica-safe pacing (Phase 3 can measure) |
| Impact | Now: one worker, in-process QPS is enough. At 10× replicas each worker keeps its own pace map, and a hung search has no abort. |
| Fix | Pass a timeout signal into `search`. Treat QPS as a shared limit if Phase 3 shows replica overshoot. Keep budget/fallback in the executor. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3a-015

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-015 |
| Severity | High |
| Category | SRP / module |
| Location | `src/domains/discovery/index.ts:L14-L39`; `discovery.module.ts:L32-L44, L60`; `jobs.module.ts` imports `DiscoveryModule`; `company-jobs.service.ts:L12-L29` |
| Evidence | Barrel exports registries, detector, HTML parsers, board detection, and freshness helpers. Module `exports: shared` includes repository tokens and registries. Jobs injects `JobSourceRegistry` and `JobSourceDetector` and runs discovery parsers. Confirms P1-A1-005 / 006 with the live barrel and module lists. |
| Rule broken | `modules.md` barrel = public surface; encapsulation; `solid.md` module SRP |
| Impact | Now: jobs cannot change company-page parse without discovery. At 10× a discovery adapter change is a jobs compile dependency. |
| Fix | Export query services and event types only. Keep registries, detector, and parsers private. Jobs reads postings through a jobs port or a narrow discovery query. |
| Effort | L |
| Verified | Suspected |

**Is this another `project-config.schema.ts`?** `index.ts` is a god barrel, not a config schema.

### P2-A2-G3a-016

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-016 |
| Severity | Medium |
| Category | DIP |
| Location | `job-source.port.ts:L2`; `job-source.registry.ts:L5`; `job-boards.ts:L2`; `search-profiles.service.ts:L7`; `target-sources.service.ts:L5`; `directed-run-executor.service.ts:L5` |
| Evidence | Discovery port, registry, board detection, and services import `JobAdapterConfig` / `ProjectConfig` from `@domains/projects`. Ports have no `SEARCH_PROVIDER` / `JOB_SOURCE_ADAPTER` tokens; registries `new` concrete adapters. Confirms P1-A1-002 at the port/registry edge Phase 2 was asked to read. |
| Rule broken | `solid.md` DIP; Decision 0004 (owning context keeps the port); `modules.md` barrel-schema gap |
| Impact | Now: discovery cannot type its adapters without projects. At 10× a projects schema edit recompiles discovery adapters. |
| Fix | Discovery owns `JobAdapterConfig`. Registries stay the factory; add tokens if tests need to swap the port without `SEARCH_FAKE`. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G3a-017

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-017 |
| Severity | Low |
| Category | SRP (names) |
| Location | Hotspots, representative: `posting.ts:L57, L89, L234-L241, L270`; `job-api.adapters.ts:L85, L112, L250, L308`; `target-sources.service.ts:L47, L56, L80`; `search-profiles.service.ts:L50, L63`; `directed-run-executor.service.ts:L175, L226`; `search-run-executor.service.ts:L127-L128, L196, L229`; `job-boards.ts:L124`; `jibe.adapter.ts:L54`; `job-pages.adapter.ts:L91` |
| Evidence | `solid.md`: names are words, not single letters, except conventional loop indexes. Discovery uses `s` (source/settings), `p` (profile/posting/provider), `r` (row/result/rules), `j` (job), `b` (API body), `u`/`v` (URL/value), `t` (title/text/triage). Loop indexes `i` are fine. `posting.ts:L71-L72` `a`/`b` are char-code loops (borderline conventional). |
| Rule broken | `solid.md` function-level names; progress.md open question 3 |
| Impact | Now: review noise, denser than the rest of the repo. At 10× these hotspots stay the hardest discovery files to read. |
| Fix | Rename locals in the hotspot files when those files are next split (`source`, `profile`, `posting`, `job`, `body`). |
| Effort | S |
| Verified | Suspected |

### P2-A2-G3a-018

| Field | Content |
| --- | --- |
| ID | P2-A2-G3a-018 |
| Severity | Low |
| Category | LSP (job sources — residual) |
| Location | `job-api.adapters.ts:L22-L44`; `jibe.adapter.ts:L52, L94-L101`; `job-pages.adapter.ts:L91-L114`; `job-source.port.ts:L23-L47` |
| Evidence | Live job adapters throw `JobSourceError` and treat empty lists as no postings. Job-pages maps per-page HTTP failures to `failed` / `not_a_posting`; API adapters throw and end the run. Port allows both. Website adapters inherit polite-fetch timeouts; API adapters use 30s. Residual: two timeout homes, and fake job source omits `more_left` (010). |
| Rule broken | None for live error type / empty results. Residual timeout-path split is acceptable if documented on the port. |
| Impact | Now: callers already branch on `JobSourceError` vs item `kind`. At 10× a new adapter that returns `null` or throws raw `Error` would break the executor (`directed-run-executor.service.ts:131-133` rethrows non-`JobSourceError`). |
| Fix | Keep the shared error class. Add a contract test: empty feed, timeout, and thrown type for every adapter including the fake. |
| Effort | S |
| Verified | Suspected |

---

## LSP matrix (skim)

### `SearchProvider`

| Adapter | Error type | Empty results | Timeout | `num` / location |
| --- | --- | --- | --- | --- |
| Serper | `SearchProviderError` via `requestJson` | `organic ?? []` → `[]` | Only caller `signal`; executor passes none | Honors `req.num` and `location` |
| SerpAPI | same; HTTP 200 `error` also `SearchProviderError` | `organic_results ?? []`; “no results” → `[]` | same | Honors `num` and `location` |
| Brave | same | `web.results ?? []` → `[]` | same | Caps at 20; location folded into query |
| Fake | never throws | slices to `req.num` | ignores `signal` | Honors `num` |

### `JobSourceAdapter`

| Adapter | Error type | Empty results | Timeout | Transport |
| --- | --- | --- | --- | --- |
| Jooble / ATS / Workday | `JobSourceError` via `callApi` | empty `jobs` / `jobPostings` ends or yields nothing | 30s `AbortSignal.timeout` | raw `HttpFetch` (published APIs) |
| Jibe | `JobSourceError` via `getOrThrow` / `parseJobs` | empty page ends generator | `page_timeout_ms` | `PageFetcher` only |
| Job pages | `JobSourceError` on sitemap/list; per-page `failed` | `not_a_posting` / empty candidates | `page_timeout_ms` | `PageFetcher` only |
| Fake | never throws | n/a (always yields fixtures) | none | none; omits `more_left` |

---

## Counts

| Severity | Count |
| --- | --- |
| Critical | 0 |
| High | 6 |
| Medium | 9 |
| Low | 3 |
| **Total** | **18** |

High: 001 packing file, 002 ATS if-chain, 003 posting many jobs, 005 job registry OCP, 008 search timeouts, 015 god barrel / module exports.

---

## Open questions for later passes

1. Should Workday’s `/wday/cxs/…` JSON stay on raw `HttpFetch` (schema comment: published listing API) or move to `PoliteFetchService` (Decision 0014 website rule)?
2. Phase 3: does per-replica `nextCallAt` overshoot provider QPS at 10× workers?
3. After the barrel split, does `posting.ts` stay in discovery or move beside jobs’ `JobPosting`?
