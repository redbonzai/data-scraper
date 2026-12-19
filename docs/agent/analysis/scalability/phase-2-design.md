# Phase 2 — Design conformance

**Date:** 2026-12-19  
**Agents:** A2 SOLID & SRP (G1–G6, split passes) and A1 follow-up (`providers.schema.ts`, `exports: shared` consumers)  
**Raw notes:** [`raw/A2-*.md`](./raw/), [`raw/A1-P2-followup.md`](./raw/A1-P2-followup.md)  
**Prior map:** [`phase-1-discovery.md`](./phase-1-discovery.md)

This phase measures SOLID, Single Responsibility, and NestJS class roles. Line counts are flags; each High finding below cites harm. All findings stay `Verified: Suspected` until Phase 5.

Load: 500–1,000 leads/week and 1 project now; 10,000 leads/week and 10+ projects later.

---

## What is in good shape

- Most HTTP controllers in the passes are thin: validate, one service call, return. Exceptions are listed below.
- Eligibility **rules** still live only in `src/domains/outreach/domain/eligibility.ts`. Create and send call `checkEligibility`. Approval does not (finding P2-A2-012).
- Compliance remains a leaf with a small suppression repository and a thin controller.
- `projects`, `admin-access` (except the policy factory), and core auth’s `ACCESS_POLICY` port match Nest token wiring.
- A1 follow-up: **no other context injects a foreign repository token**. Outreach uses `JobPostingsService`, `LeadsService`, and `SuppressionsService`. Jobs injects discovery’s `JobSourceRegistry` / `JobSourceDetector`, not `TARGET_SOURCE_REPOSITORY`. `exports: shared` is still a latent leak (Phase 1 P1-A1-011), not a live cross-context repo injection.
- Empty stubs (`pipeline`, `reporting`, `data-exchange`, `connectors`) are not god-files.
- Job-source adapters mostly share `JobSourceError`, empty results, and timeouts (30s API / polite-fetch for pages).

---

## Another `project-config.schema.ts`?

| File | Lines | Verdict |
| --- | --- | --- |
| `src/domains/projects/domain/project-config.schema.ts` | 255 | **Yes.** Canonical god-schema. Harm confirmed: JSON Schema and `getConfig` spread the coupling; `domain` regex already drifted from `providers.schema.ts`. |
| `src/core/config/providers.schema.ts` | 224 | **Yes, cousin.** One Zod file owns search, discovery, job feeds, enrichment, LLM, outreach, Google, auth, and crawler/`company_jobs`. Copies `envName` / `domain`. Closed `llm_extraction.provider: anthropic` and `job_feeds.jooble`. |
| `src/domains/discovery/adapters/job-api.adapters.ts` | 449 | Packing file, not config. Jooble + four ATS feeds + Workday. Ashby already landed as another branch. |
| `src/domains/discovery/domain/posting.ts` | 366 | Multi-job parser toolkit shared with jobs through the discovery barrel. |
| `src/domains/jobs/services/company-jobs.service.ts` | 715 | God-service. Twelve jobs in one class (listed under P2-A2-003). |
| `src/domains/outreach/infrastructure/prisma-outreach.repository.ts` | 636 | Two Prisma repositories in one file; mappers inline. |
| `src/domains/leads/infrastructure/prisma-lead.repository.ts` | 536 | Company + contact persistence and mapping in one file. |
| `src/domains/outreach/services/drafts.service.ts` | 429 | Generate, query, edit, review, footer, LLM, policy, grouping. |

---

## NestJS classes that miss their role

| Class | Expected role | What it does |
| --- | --- | --- |
| `PublicLinksController` | Thin controller | Builds HTML/CSS, hard-codes brand copy, uses `@Res()` (`public-links.controller.ts:6-49`) |
| `JobPostingsController.findOne` | One service call | Calls `HiringContactsService.resolve` then `JobPostingsService.get` (`job-postings.controller.ts:42-44`) |
| `LlmClient` | Core port (architecture lists `LlmClient`) | Concrete class: Anthropic HTTP, budget, ledger; exported and injected by outreach (`llm.module.ts:11-16`, `drafts.service.ts:4,87`) |
| `EnrichmentService.finder` | Depend on `ContactFinder` port | `new FakeContactFinder()` / `new ApolloContactFinder()` (`enrichment.service.ts:120-128`) |
| `MailboxesService` | Depend on a cipher port | `new TokenCipher` from infrastructure |
| `AccessPolicyService` | Normal class provider | Factory typed as `PrismaAdminUserRepository` |
| `CompanyJobsService` | Application service | Orchestrates queues, adapters, HTML, Apollo spend, policy, persistence |
| Processors in jobs/outreach/discovery | Thin edge | Mostly thin; company-jobs and outreach processors switch on `job.name` then call one service |

Admin-access still declares `AccessRulesController` and `AdminUsersController` in one file.

---

## Findings

### P2-A2-001

| Field | Content |
| --- | --- |
| ID | P2-A2-001 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/projects/domain/project-config.schema.ts:L1-L255`; `src/domains/projects/services/projects.service.ts:L26-L28`; `config/schema/project.schema.json` |
| Evidence | God-schema still owns seven contexts’ keys. `getConfig` returns the full type. Generated JSON Schema copies the same object, including duplicated outreach defaults. |
| Rule broken | `solid.md` SRP; `anti-patterns.md` Central config god-schema |
| Impact | Now: every YAML key change edits projects, the JSON Schema, and every consumer of `ProjectConfig`. At 10× projects the schema remains the merge hotspot. |
| Fix | Per-context config fragments; projects composes; consumers take fragment types. |
| Effort | L |
| Verified | Suspected |

### P2-A2-002

| Field | Content |
| --- | --- |
| ID | P2-A2-002 |
| Severity | High |
| Category | SRP |
| Location | `src/core/config/providers.schema.ts:L1-L224` |
| Evidence | One file validates search, discovery caps, `job_feeds.jooble`, enrichment prices, `llm_extraction.provider: z.enum(["anthropic"])`, outreach Gmail/automatic, Google OAuth env names, auth allow-lists, and crawler + `company_jobs`. `envName`/`domain` are redefined (L3-5); `domain` is lowercase-only here and case-insensitive in project config. Task comments at L72, L127, L149, L196. |
| Rule broken | `solid.md` “another project-config.schema.ts”; OCP closed provider catalog |
| Impact | Now: adding a search vendor, job feed, or LLM provider edits this file and the registries. At 10× providers this is the second file every phase touches. One `providers.yaml` for operators can stay; the schema should compose fragments. |
| Fix | Split provider-category fragments; compose in `providers.schema.ts`; primitives from `core/validation`. |
| Effort | M |
| Verified | Suspected |

### P2-A2-003

| Field | Content |
| --- | --- |
| ID | P2-A2-003 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/jobs/services/company-jobs.service.ts:L1-L715` |
| Evidence | 715 lines, 14 constructor deps, 10+ public methods. Distinct jobs: enqueue (118-165), listing read (172), board posting (233), site orchestration (246), stored query (286), Apollo estimate/spend (304-395), careers HTML (~399), board adapters (~452), HTML fallback (~512), persist/close (~567), project rules (~641), employer resolve (~663). Injects `JobSourceRegistry` and `JobSourceDetector`. |
| Rule broken | `solid.md` S; Phase 1 P1-A1-010 harm **confirmed** |
| Impact | Now: every company-jobs change lands here and is hard to unit-test. At 10× sites this class is the company-jobs bottleneck. |
| Fix | Split orchestration, careers reader, board reader behind a jobs port, confirmed-spend flow, and persistence. |
| Effort | L |
| Verified | Suspected |

### P2-A2-004

| Field | Content |
| --- | --- |
| ID | P2-A2-004 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/outreach/infrastructure/prisma-outreach.repository.ts:L67-L636` |
| Evidence | `PrismaOutreachRepository` starts at L67; `PrismaMailboxRepository` starts at L572. Ports were already split (`OutreachRepository` vs `MailboxRepository`). Mappers live inline. |
| Rule broken | `solid.md` one exported concept per file |
| Impact | Now: mailbox and draft persistence share one change surface. At 10× mailboxes, a token-storage fix and a draft-claim fix collide in review. |
| Fix | One Prisma class per file, with `*.mapper.ts` at the boundary. |
| Effort | M |
| Verified | Suspected |

### P2-A2-005

| Field | Content |
| --- | --- |
| ID | P2-A2-005 |
| Severity | High |
| Category | ISP |
| Location | `src/domains/outreach/repositories/outreach.repository.ts:L24-L136` |
| Evidence | `OutreachRepository` declares ~35 abstract methods covering campaigns, drafts, send claims, replies, bounces, A/B stats, automatic mode, and calls. Mailboxes are a second port in the same file (L140-165). |
| Rule broken | `solid.md` ISP: repository > ~8 methods |
| Impact | Now: every outreach service depends on the full campaign+draft+send+call port. At 10× features the fake and Prisma class grow together; a send-path change retests campaign CRUD. |
| Fix | Split ports by role: campaigns, drafts, send/claim, calls. Keep mailboxes separate (already done). |
| Effort | M |
| Verified | Suspected |

### P2-A2-006

| Field | Content |
| --- | --- |
| ID | P2-A2-006 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/outreach/services/drafts.service.ts:L79-L428` |
| Evidence | 429 lines, 10 constructor deps. Jobs: generate+calls (92-176), query (178-189), edit (192-215), review (221-264), footer (272-302), LLM/create (304-369), policy (371-386), grouping (388-428). Injects concrete `LlmClient`. |
| Rule broken | `solid.md` S; constructor > 5 |
| Impact | Now: eligibility, LLM, and review share one class. At 10× draft volume, a footer change and a generate change share tests and deploys. |
| Fix | Split generation, review/query, and rendering. Inject an LLM port. |
| Effort | L |
| Verified | Suspected |

### P2-A2-007

| Field | Content |
| --- | --- |
| ID | P2-A2-007 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/leads/infrastructure/prisma-lead.repository.ts:L1-L536`; `src/domains/leads/repositories/lead.repository.ts:L13-L45` |
| Evidence | 536-line Prisma class maps and writes Company and Contact. Port has 9 methods spanning save draft, suppression, company list/get, contact list/get, hiring options, hiring-contact save. Outreach only needs `getCompany`. |
| Rule broken | `solid.md` SRP file / ISP; `LeadsQueryService` missing (Phase 1 P1-A1-017) |
| Impact | Now: a contact-list change and a rebuild change share one repository. At 10× companies the file is the leads persistence hotspot. |
| Fix | Split company vs contact persistence if Phase 3 queries need it; export a leads query service for readers. |
| Effort | M |
| Verified | Suspected |

### P2-A2-008

| Field | Content |
| --- | --- |
| ID | P2-A2-008 |
| Severity | High |
| Category | OCP |
| Location | `src/domains/discovery/adapters/job-api.adapters.ts:L1-L449`; `job-source.registry.ts:L30-L53`; `search-provider.registry.ts:L70-L77` |
| Evidence | Three adapter classes in one file; `AtsFeedAdapter` if-chains greenhouse/lever/ashby then SmartRecruiters. Job registry switches on `adapter.type`. Search registry is a nested ternary on serper/serpapi/brave. Ports have no injection tokens. |
| Rule broken | `solid.md` OCP; Decision 0004 |
| Impact | Now: a new ATS edits the packing file, the closed Zod union, and the registry. At 10× boards this is the adapter tax on every new source. |
| Fix | One file per adapter; registry of `{ type, schema, factory }`; inject ports via tokens. |
| Effort | L |
| Verified | Suspected |

### P2-A2-009

| Field | Content |
| --- | --- |
| ID | P2-A2-009 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/discovery/domain/posting.ts:L1-L366`; `src/domains/jobs/domain/company-jobs.ts:L3-L12` |
| Evidence | One file exports HTML decode, URL canonicalisation, geo parse, title scoring, company-name normalisation, contact extract, JSON-LD parse, heuristic job-page parse, sitemap parse. Jobs domain runs these helpers. |
| Rule broken | `solid.md` file SRP; Phase 1 P1-A1-005 |
| Impact | Now: a schema.org fix is a discovery change jobs must follow. At 10× origins the shared toolkit keeps growing. |
| Fix | Discovery keeps directed-run parse. Jobs owns posting identity/scoring or a jobs port. Split the toolkit by job (URL, score, HTML, JSON-LD). |
| Effort | L |
| Verified | Suspected |

### P2-A2-010

| Field | Content |
| --- | --- |
| ID | P2-A2-010 |
| Severity | High |
| Category | DIP |
| Location | `src/domains/enrichment/services/enrichment.service.ts:L120-L128` |
| Evidence | `finder()` returns `new FakeContactFinder()` or `new ApolloContactFinder(key, this.fetchFn)` and rejects any provider other than `"apollo"`. `ContactFinder` is not a DI token. |
| Rule broken | `solid.md` DIP/OCP; `modules.md` ports as tokens; Decision 0004 |
| Impact | Now: tests stub HTTP. A second enrichment provider edits this service. At 10× paid volume the spend path stays glued to one vendor class. |
| Fix | Register `CONTACT_FINDER` with `useFactory`. New provider = new adapter + registry entry. |
| Effort | M |
| Verified | Suspected |

### P2-A2-011

| Field | Content |
| --- | --- |
| ID | P2-A2-011 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/projects/domain/project-config.schema.ts:L164-L171`; `config/schema/project.schema.json` (no EU/UK refine); `src/domains/compliance/domain/region-policy.ts:L99-L128` |
| Evidence | Runtime YAML load uses Zod, which applies the EU/UK refine. Generated JSON Schema only enumerates `full` \| `generic_inboxes_only` and does not encode the counsel lock. `decidePolicy` still trusts the stored setting. |
| Rule broken | Decision 0006; fail-closed; anti-pattern item 3 |
| Impact | Now: editors that only check JSON Schema can accept EU `full`. At 10× projects, a non-Zod writer can store a lock-breaking config that `decidePolicy` will honour. |
| Fix | Named compliance rule after parse; generate JSON Schema from the composed check or document that JSON Schema is incomplete; clamp in `decidePolicy` until counsel signs off. |
| Effort | S |
| Verified | Suspected |

### P2-A2-012

| Field | Content |
| --- | --- |
| ID | P2-A2-012 |
| Severity | High |
| Category | Maintenance |
| Location | `src/domains/outreach/services/drafts.service.ts:L218-L241` |
| Evidence | `review(..., "approve")` re-checks the do-not-contact list only. It does not call `checkEligibility`. Create (L138) and send (`sending.service.ts`) do. |
| Rule broken | CLAUDE.md Outreach: every contact passes eligibility when a draft is created, **when it is approved**, and immediately before send |
| Impact | Now: a draft can be approved after region policy, recontact window, or “already replied” changed, and only fail at send. At 10× drafts the approval queue can fill with contacts that eligibility would refuse. |
| Fix | Call `checkEligibility` on approve with the same facts as create/send. Keep the suppression cancel path. |
| Effort | S |
| Verified | Suspected |

### P2-A2-013

| Field | Content |
| --- | --- |
| ID | P2-A2-013 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/outreach/domain/render.ts:L105`; `src/domains/outreach/domain/paragraph.ts:L21-L26`; `src/domains/outreach/controllers/public-links.controller.ts:L49` |
| Evidence | Footer, LLM system prompt, and unsubscribe HTML hard-code `WarehouseJobs.com`. |
| Rule broken | Product is multi-project (constitution: each site is a Project). SRP: brand copy belongs in project/campaign config |
| Impact | Now: one project, copy matches. At 10+ projects every other site’s email and unsubscribe page still say WarehouseJobs.com. |
| Fix | Take the project name (and unsubscribe copy) from the campaign’s project, not a literal. |
| Effort | S |
| Verified | Suspected |

### P2-A2-014

| Field | Content |
| --- | --- |
| ID | P2-A2-014 |
| Severity | Medium |
| Category | LSP |
| Location | `src/domains/discovery/adapters/search-provider.port.ts:L27`; `src/domains/discovery/services/search-run-executor.service.ts:L205`; `src/domains/discovery/adapters/brave.adapter.ts:L28` |
| Evidence | Port allows `num` 1-100 and optional `AbortSignal`. Executor calls `provider.search(req)` with no signal. Brave caps `count` at 20 and folds location into the query string. Live adapters share `SearchProviderError` and empty arrays. |
| Rule broken | `solid.md` LSP: adapters honour the same contract |
| Impact | Now: a hung search has no adapter timeout; Brave returns at most 20 hits when a profile asks for 30. At 10× queries, fallback onto Brave is a different search. Phase 3 should size hung-call cost. |
| Fix | Executor passes a timeout signal. Brave honours `num` or the port documents the cap. Location handling matches across adapters. |
| Effort | S |
| Verified | Suspected |

### P2-A2-015

| Field | Content |
| --- | --- |
| ID | P2-A2-015 |
| Severity | Medium |
| Category | LSP |
| Location | `src/domains/outreach/adapters/mail-provider.port.ts:L50-L68`; `src/domains/outreach/services/mailboxes.service.ts:L58,L140` |
| Evidence | `MailProvider` has 8 methods plus `fake`. Callers branch on `provider.fake`. Fake and Gmail differ on history expiry and error types (see raw A2-G5a). |
| Rule broken | `solid.md` LSP / ISP |
| Impact | Now: tests take the fake branch. At 10× mailboxes a second mail vendor cannot drop in without more `fake` checks. |
| Fix | Split connect / send / inbox ports if adapters diverge. Fakes honour the same errors and history contract; drop `fake` from production call paths. |
| Effort | M |
| Verified | Suspected |

### P2-A2-016

| Field | Content |
| --- | --- |
| ID | P2-A2-016 |
| Severity | Medium |
| Category | DIP |
| Location | `src/core/database/prisma.service.ts:L25-L26`; e.g. `src/domains/crawling/services/sites.service.ts:L5,L112` |
| Evidence | `Tx` is `Omit<PrismaClient, …>` and is imported by domain services and repository ports so outbox writes share a transaction. |
| Rule broken | Prisma types never leave `infrastructure/`. The transaction *pattern* matches Decision 0003; the *type* is Prisma. |
| Impact | Now: services compile against Prisma’s client surface. At 10× a Prisma upgrade touches every port that takes `Tx`. |
| Fix | Opaque transaction handle in core; Prisma mapping stays in infrastructure. Keep same-transaction outbox writes. |
| Effort | M |
| Verified | Suspected |

### P2-A2-017

| Field | Content |
| --- | --- |
| ID | P2-A2-017 |
| Severity | Medium |
| Category | Module boundary |
| Location | `src/domains/outreach/controllers/public-links.controller.ts:L1-L49` |
| Evidence | Controller owns HTML templates, CSS, escaping, and `@Res()`. Service returns data; the controller renders pages. |
| Rule broken | `modules.md` thin controllers |
| Impact | Now: unsubscribe copy and brand live in the HTTP edge. At 10+ projects the controller is the wrong place for per-project pages. |
| Fix | Service returns a view model; a renderer builds HTML. Controller stays parse → one call → respond. Public + signed token stays. |
| Effort | S |
| Verified | Suspected |

### P2-A2-018

| Field | Content |
| --- | --- |
| ID | P2-A2-018 |
| Severity | Medium |
| Category | ISP |
| Location | `src/domains/discovery/repositories/search-run.repository.ts`; `src/domains/crawling/repositories/site.repository.ts`; `src/domains/crawling/services/sites.service.ts` |
| Evidence | Search-run port ~15 methods; site port ~16; `SitesService` ~11 public methods. Extraction, jobs, leads, and HTTP each use a subset. |
| Rule broken | `solid.md` ISP |
| Impact | Now: fakes implement the full port. At 10× readers, a crawl-write change retests every SitesService consumer. |
| Fix | Split read vs write ports; export a narrow sites query for other contexts. |
| Effort | M |
| Verified | Suspected |

### P2-A2-019

| Field | Content |
| --- | --- |
| ID | P2-A2-019 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/discovery/services/target-sources.service.ts` (331); `search-profiles.service.ts` (298); `crawler.service.ts` (225, 8 deps) |
| Evidence | Target-sources mixes YAML mirror, CRUD, terms decisions, survey writes. Search-profiles mixes mirror, CRUD, location lists, schedules. Crawler mixes fetch, robots, persist, `process.env.NODE_ENV`. |
| Rule broken | `solid.md` S; harm is mixed jobs, not the line count alone |
| Impact | Now: a terms-clearing bug and a YAML mapping bug share a file. At 10× sources these stay the directed-search change surface. |
| Fix | Split config-mirror from app writes after the schema split. Crawler keeps I/O; identity check reads typed config. |
| Effort | M |
| Verified | Suspected |

### P2-A2-020

| Field | Content |
| --- | --- |
| ID | P2-A2-020 |
| Severity | Medium |
| Category | DIP |
| Location | `src/core/llm/llm.module.ts:L11-L16`; `src/core/llm/llm.client.ts:L42-L48`; `src/domains/outreach/services/drafts.service.ts:L4` |
| Evidence | `LlmModule` exports concrete `LlmClient`. Client talks to Anthropic, checks budget, writes the ledger. Outreach injects the class. Ledger itself is a port (`LlmUsageLedger`). |
| Rule broken | Decision 0004 allows a generic LLM client in core; OCP/DIP still want a port if the provider enum can grow past `anthropic` |
| Impact | Now: one vendor, acceptable as core transport. At a second LLM vendor, outreach and extraction both recompile against Anthropic HTTP. |
| Fix | Keep budget/ledger in core. Put provider HTTP behind an `LlmPort` token. |
| Effort | M |
| Verified | Suspected |

### P2-A2-021

| Field | Content |
| --- | --- |
| ID | P2-A2-021 |
| Severity | Medium |
| Category | Module boundary |
| Location | `src/domains/jobs/controllers/job-postings.controller.ts:L42-L44` |
| Evidence | `findOne` awaits `hiringContacts.resolve` then `postings.get`. |
| Rule broken | Thin controller: one service call |
| Impact | Now: small. At 10× the controller becomes the place extra steps accumulate. |
| Fix | One application method that resolves and returns the posting view. |
| Effort | S |
| Verified | Suspected |

### P2-A2-022

| Field | Content |
| --- | --- |
| ID | P2-A2-022 |
| Severity | Low |
| Category | Maintenance |
| Location | Widespread, e.g. `company-jobs.service.ts:L177` `const s`; `L201` `const r`; `L646` `const d`; `job-postings.service.ts:L69` `const p`; `public-links.controller.ts:L6` `esc = (s: string)` |
| Evidence | Single-letter locals (`s`, `r`, `p`, `d`, `b`, `c`, `f`) appear across jobs, discovery, leads, outreach, and admin-access. Loop indexes `i`/`j`/`k` are fine. |
| Rule broken | `solid.md` function SRP: names are words |
| Impact | Now: slower reading of already-large services. At 10× contributors the large files get harder to review. Harm is real but secondary to the god-services themselves. |
| Fix | Rename to the ubiquitous term (`source`, `read`, `posting`, `draft`). Do this when the god-files are split, not as a drive-by on every line. |
| Effort | S (per file) |
| Verified | Suspected |

### Lower findings kept for Phase 6

| ID | Severity | Location | Summary |
| --- | --- | --- | --- |
| P2-A2-023 | Low | `extraction/domain/contact-extractors.ts`, `structured-extractors.ts` | Each file extracts several kinds. Cohesive as “extract contacts/structured data” unless a kind needs its own change rate. |
| P2-A2-024 | Low | `leads/domain/company-draft.ts` | Mostly one Company-draft fold; `inferCountry` / `splitNameTitle` are extra. |
| P2-A2-025 | Low | `admin-access` | Two controllers in one file; admin-user repo unmapped; policy factory typed to Prisma. |
| P2-A2-026 | Low | `summary.service.ts` | Uses `projects[0]` timezone; 10 constructor deps. |
| P2-A2-027 | Low | `compliance` `matches(type: string)` | Unknown suppression type fail-opens (see raw A2-G5b). Phase 5 should confirm. |
| P2-A2-028 | Low | module `exports: shared` | Tokens exported but not injected across contexts today. Still cut exports to query services. |

---

## Counts (deduped)

| Severity | Count |
| --- | --- |
| Critical | 0 |
| High | 13 |
| Medium | 8 |
| Low | 7 |
| **Total** | **28** |

Raw passes recorded more rows; Phase 1 repeats without new evidence were dropped.

---

## Open questions

1. Approve-time eligibility (P2-A2-012): confirm with a unit test inventory in Phase 5.
2. JSON Schema vs Zod refine (P2-A2-011): is JSON Schema used by any editor in CI besides `config:schema`?
3. `Tx` as Prisma type: treat as accepted Decision 0003 implementation, or require an opaque handle?
4. Single-letter rename: fold into the god-file splits in Phase 6 rather than a separate style pass?

---

## Next

Phase 3 — Scalability bottlenecks (A3 on G1–G6). Wait for the owner to say go.
