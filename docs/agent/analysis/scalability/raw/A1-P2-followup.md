# A1-P2 follow-up — providers schema + `exports: shared` consumers

Agent: A1 Module & Architecture. Phase 2 follow-up of P1-A1-027 and P1-A1-011. Read-only except this file.

Calibration: `src/domains/projects/domain/project-config.schema.ts` (256 lines). Ask of every file: **is this another `project-config.schema.ts`?**

Every finding: **Verified: Suspected**.

---

## Files read

- `src/core/config/providers.schema.ts` (full, 224 lines)
- `src/domains/projects/domain/project-config.schema.ts` (primitives L3–4; remainder for calibration)
- `src/core/config/providers-config.service.ts`
- `src/core/config/config.module.ts` (exports)
- `src/domains/discovery/discovery.module.ts`
- `src/domains/crawling/crawling.module.ts`
- `src/domains/jobs/jobs.module.ts`
- `src/domains/extraction/extraction.module.ts`
- `src/domains/leads/leads.module.ts`
- `src/domains/enrichment/enrichment.module.ts`
- `src/domains/compliance/compliance.module.ts`
- `src/domains/outreach/outreach.module.ts`
- Barrels: `discovery/index.ts`, `jobs/index.ts`, `crawling/index.ts`
- Cross-context injectors (constructors): `jobs/services/company-jobs.service.ts`, `job-postings.service.ts`, `hiring-contacts.service.ts`; `outreach/services/drafts.service.ts`, `sending.service.ts`, `calls.service.ts`, `public-links.service.ts`; `leads/services/leads.service.ts`; `extraction/services/extraction.service.ts`, `backfill.service.ts`
- Config readers listed in the key table below
- Contrast modules (not `exports: shared`): `projects.module.ts` exports `ProjectsService` only; `admin-access.module.ts` exports `ACCESS_POLICY` only

Greps: repository Symbol tokens and `@Inject(...)` across `src/` and `test/`; `SearchProviderRegistry` / `JobSourceRegistry` / `JobSourceDetector` / `PageReader`; `providers.config.<top-level>`; `from "@domains/<listed context>"`; `exports: shared`.

---

## God-schema check: `providers.schema.ts`

**Yes. Cousin of `project-config.schema.ts`, not a clone.**

| Anti-pattern item (`anti-patterns.md`) | `project-config.schema.ts` | `providers.schema.ts` after full read |
| --- | --- | --- |
| 1. One file owns several contexts' config | Yes (seven contexts) | **Yes.** One Zod object owns search, discovery, job feeds, enrichment, LLM, outreach, Google, auth, and crawler. Nine top-level keys; at least eight runtime owners (table below). |
| 2. Closed union; adding an adapter edits this file | Yes (`jobAdapterSchema`) | Partial. `search.providers` and `enrichment.providers` are `z.record`. `llm_extraction.provider` is `z.enum(["anthropic"])` (`providers.schema.ts:99`). `job_feeds` is a closed `jooble` object (`:56-66`). Adding Jooble-like feeds or a second LLM vendor edits this file. Runtime search adapters still switch on name in `search-provider.registry.ts:70-77` (out of this file). |
| 3. Policy in a Zod `refine` owned by the wrong context | Yes (EU/UK) | Weaker. `crawler.respect_robots_txt: z.literal(true)` (`:179`) and `outreach.mailchimp.opted_in_only: z.literal(true)` (`:117`) lock Decisions 0005 and 0007 at parse time. No runtime reader of `respect_robots_txt`; `PoliteFetchService` always consults robots. |
| 4. Duplicated defaults | Yes | `gmail` field defaults plus whole-object `.default({...})` (`:137-147`); same for `hiring_contacts`, `credit_prices`, `company_jobs`. |
| 5. Private `envName` / `domain` | Yes (`:3-4`) | **Yes.** Copied at `providers.schema.ts:3-5`. `domain` here is lowercase-only; project-config `domain` is case-insensitive (`/i`). `auth.allowed_domains` inlines a third copy of the case-insensitive regex (`:170`) instead of using local `domain`. |
| 6. Another context imports this schema to parse its own data | Yes (`jobAdapterSchema`) | No. Consumers read `ProvidersConfigService.config`. |
| 7. Product data in schema defaults | Yes (hiring titles) | Mild. Defaults name `"apollo"` (`:80`) and Gmail/automatic numbers (`:141-157`). |
| 8. Plan-task comments | Yes | Yes. "Task 5.3" (`:72`), "Task 5.5" (`:127`), "Task 5.6" (`:149`), "Task 5.7a" (`:195`). |

Line count 224 is under the 250 flag. The harm is ownership, not length: every provider-category change edits `core/config`. `core/` is allowed to load YAML; it is not the owner of discovery, jobs, crawling, enrichment, outreach, or admin-access rules.

**Duplicated primitives vs `project-config.schema.ts`**

| Primitive | `providers.schema.ts` | `project-config.schema.ts` | Drift |
| --- | --- | --- | --- |
| `envName` | L3: `/^[A-Z][A-Z0-9_]*$/` | L3: same regex | Same today; two copies. |
| `domain` | L5: lowercase, message `"must be a lowercase domain like example.com"` | L4: same charset with `/i`, message `"must be a domain"` | Case rule already differs. |
| `auth.allowed_domains` | L170: inline `/i` regex, not local `domain` | n/a | Third copy inside the same file. |

`src/core/validation` still exports only the ValidationPipe (P1-A1-021 / P1-A1-G1-010). Full read confirms the Phase 1 suspicion.

---

## Providers key table

Top-level keys of `providersConfigSchema` (`providers.schema.ts:24-220`). `version: z.literal(1)` is document metadata, owned by `core/config`.

| Top-level key | Lines | Canonical owner | Runtime consumers (who reads `providers.config.<key>`) | Notes |
| --- | --- | --- | --- | --- |
| `version` | 25 | `core/config` | Loader / schema only | Fail-closed document version. |
| `search` | 26-42 | **discovery** | `discovery/adapters/search-provider.registry.ts:39-66`; status in `providers-config.service.ts:38-46` | `default`, `fallbacks`, per-provider `enabled`, `api_key_env`, `max_qps`, `monthly_budget_usd`, `cost_per_credit_usd`. |
| `discovery` | 43-54 | **discovery** (limits); `listing_domains` also read by **jobs** | discovery: `search-run-executor.service.ts:83`, `search-runs.service.ts:45`, `search-profiles.service.ts:211`, `search-schedules.service.ts:45,80`, `directed-searches.processor.ts:118`, `directed-run-executor.service.ts:145`. jobs: `company-jobs.service.ts:672` (`listing_domains`) | Jobs reads a discovery key. |
| `job_feeds` | 55-67 | **discovery** | `discovery/adapters/job-source.registry.ts:42-45`; `directed-run-executor.service.ts:146-152`; status `:47-53` | Closed `jooble` object. |
| `enrichment` | 68-95 | **enrichment**; `hiring_contacts.cache_days` also read by **jobs** | `enrichment/services/enrichment.service.ts:110-151` (`providers`, `hiring_contacts`, `credit_prices`, `credits_per_month`). jobs: `hiring-contacts.service.ts:43` (`hiring_contacts.cache_days`) | `email_verification` (`:71`) has **no** `src/` reader. |
| `llm_extraction` | 96-109 | **core/llm** (client + budget); outreach uses `LlmClient` | `core/llm/llm.client.ts:51-93`; status `:64-68` | `max_pages_per_company` (`:102`) has **no** `src/` reader. Extraction context does not import `LlmClient`. |
| `outreach` | 110-160 | **outreach** | `outreach/services/sending.service.ts:62-68,211`; `summary.service.ts:63`; `outreach.processors.ts:80-81`; `automatic.service.ts:36,101` | `mailchimp` (`:112-118`) only in status (`providers-config.service.ts:71-76`). `cold_email` (`:120-126`) has **no** `src/` reader. |
| `google` | 161-167 | **core/auth** + **outreach** (OAuth); `sheets_service_account_env` → **data-exchange** (Phase 5–8, module empty) | Status checks `oauth_client_id_env` / `oauth_client_secret_env` names (`providers-config.service.ts:82`). Runtime OAuth reads `ConfigService` `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (`google-oidc.client.ts:30-31`, `outreach.module.ts:56-57`), not `providers.config.google`. | `sheets_service_account_env` has **no** `src/` reader. YAML names can drift from `env.schema.ts`. |
| `auth` | 168-176 | **admin-access** (`allowed_domains`, email lists); **core/auth** (session TTL) | `admin-access/services/access-rules.service.ts:61` (`allowed_domains` only). `core/auth/session.service.ts:32,36` (session hours/days). | `allowed_emails_env` / `super_admins_env` (`:171-172`) are **not** read via `providers.config`. `access-rules.service.ts:53,59` uses `ConfigService` `SUPER_ADMIN_EMAILS` / `ADMIN_EMAIL_EXCEPTIONS`. |
| `crawler` | 177-220 | **crawling** + **core/fetch**; nested `company_jobs` → **jobs** | crawling: `crawler.service.ts:47`, `sites.service.ts:41-47`, `page-reader.service.ts:28,49`, `site-crawls.processor.ts:26`. fetch: `polite-fetch.service.ts:75-79,93,106`. discovery: `directed-run-executor.service.ts:77` (`user_agent`). jobs: `company-jobs.service.ts:114`, `company-jobs.processor.ts:27` (`crawler.company_jobs`) | `respect_robots_txt` (`:179`) has **no** runtime reader. `company_jobs` under `crawler` is P1-A1-030. |

Cross-key reads (owner leak, not a second schema): jobs reads `discovery.listing_domains` and `crawler.company_jobs`; jobs also reads `enrichment.hiring_contacts.cache_days`.

---

## Export-consumer table

Question: for each module that does `exports: shared` (or exports repository tokens), who **outside the owning context** injects those tokens or registries?

Grep of every listed Symbol token: every `@Inject(*_REPOSITORY)` and `@Inject(PAGE_RENDERER)` sits in the owning context. **No other context injects a foreign repository token.** Outreach does **not** inject `JOB_POSTING_REPOSITORY`, `HIRING_CONTACT_REPOSITORY`, `COMPANY_JOB_READ_REPOSITORY`, `LEAD_REPOSITORY`, or `SUPPRESSION_REPOSITORY`.

| Module | `exports` | Repository / port tokens in `shared` | Registries / extra | Cross-context token injectors | Cross-context service / registry injectors |
| --- | --- | --- | --- | --- | --- |
| `discovery.module.ts:32-60` | `exports: shared` | `SEARCH_PROFILE_REPOSITORY`, `SEARCH_RUN_REPOSITORY`, `TARGET_SOURCE_REPOSITORY`, `DIRECTED_RUN_REPOSITORY` | `SearchProviderRegistry`, `JobSourceRegistry`, `JobSourceDetector`; services: profiles, runs, target sources, directed runs | **None.** All four tokens injected only under `src/domains/discovery/`. | **jobs** `CompanyJobsService` injects `JobSourceRegistry` and `JobSourceDetector` (`company-jobs.service.ts:102-103`). `SearchProviderRegistry` is Nest-exported but **not** on `discovery/index.ts`; no foreign injector. No foreign injector of `SearchProfilesService` / `SearchRunsService` / `TargetSourcesService` / `DirectedRunsService` (CLI `run-search.ts` uses profiles/runs). |
| `crawling.module.ts:14-36` | `exports: shared` | `SITE_REPOSITORY`, `PAGE_RENDERER` | `SitesService`, `PageReader` | **None.** `SITE_REPOSITORY` only in crawling services. `PAGE_RENDERER` only in `page-reader.service.ts` and `crawler.service.ts`. | **extraction** `ExtractionService` and `BackfillService` inject `SitesService`. **leads** `LeadsService` injects `SitesService`. **jobs** `CompanyJobsService` injects `SitesService` and `PageReader`. CLI `extract-pages.ts` gets `SitesService`. |
| `jobs.module.ts:28-54` | `exports: shared` | `JOB_POSTING_REPOSITORY`, `HIRING_CONTACT_REPOSITORY`, `COMPANY_JOB_READ_REPOSITORY` | `JobPostingsService`, `HiringContactsService`, `CompanyJobsService` | **None.** All three tokens injected only under `src/domains/jobs/`. | **outreach** `DraftsService` injects `JobPostingsService` only (`drafts.service.ts:82`). No outreach (or other) injector of `HiringContactsService` or `CompanyJobsService`. |
| `extraction.module.ts:13-28` | `exports: shared` | `EXTRACTION_REPOSITORY` | `ExtractionService`, `BackfillService` | **None.** Token only in extraction services. | **leads** `LeadsService` injects `ExtractionService` (`leads.service.ts:28`). No foreign injector of `BackfillService`. CLI gets `ExtractionService`. |
| `leads.module.ts:12-23` | `exports: shared` | `LEAD_REPOSITORY` | `LeadsService` | **None.** Token only in `leads.service.ts:27`. | **jobs** `JobPostingsService`, `HiringContactsService`, `CompanyJobsService`. **outreach** `DraftsService`, `SendingService`. |
| `enrichment.module.ts:7-16` | `exports: shared` | `ENRICHMENT_LOOKUP_REPOSITORY` | `EnrichmentService` | **None.** Token only in `enrichment.service.ts:102`. | **jobs** `HiringContactsService`, `CompanyJobsService`. |
| `compliance.module.ts:7-16` | `exports: shared` | `SUPPRESSION_REPOSITORY` | `SuppressionsService` | **None.** Token only in `suppressions.service.ts:20`. | **leads** `LeadsService`. **jobs** `JobPostingsService`. **outreach** `DraftsService`, `SendingService`, `CallsService`, `PublicLinksService`. |
| `outreach.module.ts:66-104` | `exports: [...shared, BullModule]` | `OUTREACH_REPOSITORY`, `MAILBOX_REPOSITORY`, `OUTREACH_CLOCK`, `MAIL_PROVIDER` | Every outreach service in `shared` | **None** outside outreach. Tokens injected only under `src/domains/outreach/`. | **No other context** injects an outreach service. Worker companion needs queues; comment says `BullModule` is for ticks (`outreach.module.ts:103`). |

### Task 3 confirmation

| Token | Owning module exports it? | Injected by outreach? | Injected by any other context? |
| --- | --- | --- | --- |
| `JOB_POSTING_REPOSITORY` | yes (`jobs.module.ts:29,54`) | **No.** Outreach uses `JobPostingsService`. | **No.** |
| `TARGET_SOURCE_REPOSITORY` | yes (`discovery.module.ts:38,60`) | **No.** | **No.** Jobs uses `JobSourceRegistry` / `JobSourceDetector`, not this token. |
| `SITE_REPOSITORY` | yes (`crawling.module.ts:15,36`) | **No.** | **No.** Other contexts use `SitesService` / `PageReader`. |
| `LEAD_REPOSITORY` | yes (`leads.module.ts:12,23`) | **No.** Outreach uses `LeadsService`. | **No.** |
| `HIRING_CONTACT_REPOSITORY` | yes | **No.** | **No.** |
| `COMPANY_JOB_READ_REPOSITORY` | yes | **No.** | **No.** |
| `EXTRACTION_REPOSITORY` | yes | **No.** | **No.** |
| `ENRICHMENT_LOOKUP_REPOSITORY` | yes | **No.** | **No.** |
| `SUPPRESSION_REPOSITORY` | yes | **No.** | **No.** |
| `SEARCH_*` / `DIRECTED_RUN_REPOSITORY` | yes | **No.** | **No.** |
| `PAGE_RENDERER` | yes | **No.** | **No.** |
| `OUTREACH_REPOSITORY` / `MAILBOX_REPOSITORY` | yes | owning context only | **No.** |

Convention holds today. Nest still publishes the tokens to every importer of the module (`modules.md` rule 2). Barrels hide the tokens from TypeScript imports; they do not hide Nest providers.

Contrast: `ProjectsModule` exports only `ProjectsService`. `AdminAccessModule` exports only `ACCESS_POLICY`. Those two already follow rule 2.

---

## Findings

### P2-A1-001

| Field | Content |
| --- | --- |
| ID | P2-A1-001 |
| Severity | Medium |
| Category | SRP |
| Location | `src/core/config/providers.schema.ts:L1-L224` |
| Evidence | Full read: one Zod object owns `search`, `discovery`, `job_feeds`, `enrichment`, `llm_extraction`, `outreach`, `google`, `auth`, `crawler`. Runtime readers sit in discovery, jobs, crawling, enrichment, outreach, admin-access, core/auth, core/fetch, core/llm. Copies `envName`/`domain` (L3-5). Closed bits: `llm_extraction.provider` enum (L99), `job_feeds.jooble` (L56-66). Task comments L72, L127, L149, L195. Confirms P1-A1-027 / P1-A1-G1-013. |
| Rule broken | `anti-patterns.md` Central config god-schema item 1 (and 5, 8); `solid.md` SRP / “another `project-config.schema.ts`?” |
| Impact | Now: a discovery limit, a Gmail cap, or a crawler delay all edit `core/config`. At 10× providers and 10+ projects this is the second merge hotspot after project YAML. |
| Fix | Keep one `providers.yaml` for operators. Split Zod fragments by owning context (`discovery`, `jobs`, `crawling`, `enrichment`, `outreach`, `admin-access`) plus core (`llm`, fetch/crawler transport). Compose in `providers.schema.ts`. Move `envName`/`domain` to `core/validation`. |
| Effort | M |
| Verified | Suspected |

### P2-A1-002

| Field | Content |
| --- | --- |
| ID | P2-A1-002 |
| Severity | Low |
| Category | DRY |
| Location | `src/core/config/providers.schema.ts:L3-L5`, `:L170`; `src/domains/projects/domain/project-config.schema.ts:L3-L4` |
| Evidence | `envName` regex is copied verbatim. `domain` already drifted: providers requires lowercase; project-config allows any case (`/i`). `auth.allowed_domains` inlines a third `/i` copy instead of local `domain`. |
| Rule broken | `anti-patterns.md` item 5; `solid.md` target shape (primitives in `core/validation`) |
| Impact | Now: the same host string can pass one schema and fail the other. At 10× each new fragment copies a fourth regex. |
| Fix | Export one `envName` and one `domain` from `src/core/validation`. Point both schemas at that barrel. Pick one case rule and document it. |
| Effort | S |
| Verified | Suspected |

### P2-A1-003

| Field | Content |
| --- | --- |
| ID | P2-A1-003 |
| Severity | Medium |
| Category | Module boundary |
| Location | `discovery.module.ts:L60`; `crawling.module.ts:L36`; `jobs.module.ts:L54`; `extraction.module.ts:L28`; `leads.module.ts:L23`; `enrichment.module.ts:L16`; `compliance.module.ts:L16`; `outreach.module.ts:L103` |
| Evidence | All eight modules `exports: shared`, which includes every repository token (and crawling `PAGE_RENDERER`, outreach clocks/mail provider, discovery registries). Grep: **zero** cross-context `@Inject` of those tokens. Outreach injects `JobPostingsService`, `LeadsService`, `SuppressionsService` only. Jobs injects discovery **registries**, not `TARGET_SOURCE_REPOSITORY`. Confirms P1-A1-011 with consumer proof. |
| Rule broken | `modules.md` rule 2 (export only what other contexts need) |
| Impact | Now: convention keeps owners intact. At 10× a new consumer can inject `JOB_POSTING_REPOSITORY` from `JobsModule` and skip freshness, suppression, and audit rules. |
| Fix | Export only the services (and registries) other contexts call. Keep repository tokens on `providers`, not `exports`. Outreach: export the worker queues without exporting every outreach service if nothing else injects them. |
| Effort | S |
| Verified | Suspected |

### P2-A1-004

| Field | Content |
| --- | --- |
| ID | P2-A1-004 |
| Severity | Medium |
| Category | DIP |
| Location | `src/domains/jobs/services/company-jobs.service.ts:L102-L103`; `src/domains/discovery/index.ts:L37-L38`; `src/domains/discovery/discovery.module.ts:L40-L41` |
| Evidence | Jobs injects concrete `JobSourceRegistry` and `JobSourceDetector` from `@domains/discovery`. Those classes are on the barrel, so depcruise allows it. They are adapter factories, not a query service. `SearchProviderRegistry` is Nest-exported and unused outside discovery. |
| Rule broken | `domain-design.md` “Synchronous reads go through the owner's exported query service”; `modules.md` rule 2; `solid.md` DIP (depend on a port, not a concrete registry) |
| Impact | Now: company-job reads compile against discovery internals-as-classes. At 10× jobs stays coupled to discovery adapter construction. |
| Fix | Discovery exports a narrow query/port (detect board, read source) implemented by the registry. Jobs injects that port. Stop exporting the concrete registry unless a second context must construct adapters. |
| Effort | M |
| Verified | Suspected |

### P2-A1-005

| Field | Content |
| --- | --- |
| ID | P2-A1-005 |
| Severity | Low |
| Category | Config ownership |
| Location | `providers.schema.ts:L68-L95`, `:L177-L220`; `company-jobs.service.ts:L114`, `:L672`; `hiring-contacts.service.ts:L43`; `company-jobs.processor.ts:L27` |
| Evidence | Jobs reads `crawler.company_jobs`, `discovery.listing_domains`, and `enrichment.hiring_contacts.cache_days`. `crawler.company_jobs` is jobs work nested under the crawler key (P1-A1-030). |
| Rule broken | `solid.md` module SRP (a module never owns another context's config); anti-pattern item 1 |
| Impact | Now: changing company-job page caps edits the crawler section. At 10× jobs cannot version its own limits without a crawler YAML change. |
| Fix | Move `company_jobs` to a `jobs` (or `company_jobs`) key owned by jobs. Jobs asks discovery for listing-domain classification through a discovery query, or discovery publishes the list as a documented shared read. Hiring-contact cache stays enrichment-owned; jobs calls `EnrichmentService`. |
| Effort | S |
| Verified | Suspected |

### P2-A1-006

| Field | Content |
| --- | --- |
| ID | P2-A1-006 |
| Severity | Low |
| Category | Config ownership |
| Location | `providers.schema.ts:L71`, `:L102`, `:L112-L126`, `:L161-L172`, `:L179` |
| Evidence | No `src/` reader: `enrichment.email_verification`, `llm_extraction.max_pages_per_company`, `outreach.cold_email`, `google.sheets_service_account_env`. Status-only: `outreach.mailchimp`. Parse-only: `crawler.respect_robots_txt`. `google.oauth_*_env` and `auth.allowed_emails_env` / `super_admins_env` name env vars that runtime reads as `ConfigService` literals, not via `providers.config`. |
| Rule broken | Fail-closed config (`CLAUDE.md`): YAML keys that do not drive runtime can drift from `env.schema.ts` and from the code that actually reads secrets. |
| Impact | Now: rotating the Google client env name in YAML does not change OIDC or Gmail. At 10× unused keys look like live switches. |
| Fix | Runtime readers use the `*_env` names from `providers.config`. Drop or implement unused keys. Keep `respect_robots_txt` as a lock, and have fetch assert it, or stop implying a switch. |
| Effort | S |
| Verified | Suspected |

---

## Hand-off notes

- P1-A1-027: **confirmed cousin**, not dropped. Severity raised from Low to Medium because the full file owns nine keys across eight runtime owners.
- P1-A1-011: **confirmed**. Tokens are exported; no foreign injector exists today. The leak is capability, not a current bypass.
- Outreach does **not** inject `JOB_POSTING_REPOSITORY` or any other foreign repository token.
- Application code unchanged. No commit.
