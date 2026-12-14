# Lead Engine — Master Development Plan

**Product**: Lead Engine (first project: WarehouseJobs.com)
**Stack**: NestJS 11 · TypeScript · Prisma 7 · PostgreSQL · Redis · BullMQ · TanStack Start · Tailwind
**API contract**: [`docs/api/openapi.yaml`](./api/openapi.yaml)
**Spec**: Claude Doc "Lead Engine: phased spec" (architecture, compliance, data model, integration, scaling)
**Testing**: Jest (unit · integration · E2E) at ≥ 90% coverage · Vitest + React Testing Library (web)
**Environments**: local · CI · production (Railway + Vercel). There is no staging environment.

---

## How to read this document

Each phase has an **objective**, a **deliverable**, **tasks** (owner persona, bounded contexts, acceptance criteria) and a **quality gate**. No phase starts until the previous gate is cleared.

**Gates every phase shares**

- Unit coverage ≥ 90% (statements, branches, lines, functions); integration tests on Docker Postgres + Redis
- OpenAPI updated before any endpoint changes (`x-phase`, `x-implemented`)
- No dependency-cruiser boundary violations; lint and type-check clean
- `docs/demo/phase{N}-demo.md` + `scripts/phase{N}-demo.sh` added; every earlier demo still passes
- CHANGELOG entry; CI green

**Owner decisions recorded 2026-12-11**

| # | Decision |
| - | -------- |
| 1 | Mailchimp only for contacts who opted in to marketing email. No cold email planned. |
| 2 | EU/UK: company data and generic inboxes only until counsel signs off. Launch with the Americas. |
| 3 | LinkedIn approach: **open** — conclusion from the WarehouseJobs.com "LinkedIn lead generation tool" conversation pending. Safe default meanwhile: Sales Navigator CSV import, manual entry, extension that never reads linkedin.com pages. |
| 4 | Search provider: **Serper** (SerpApi, Brave as disabled fallbacks). |
| 5 | robots.txt always on. |
| 6 | No staging environment: local + CI + production on Railway/Vercel. Package manager: npm. |

---

# Stage 1: Foundation

## Phase 0 — Documentation, decisions and API contract

**Objective:** settle what gets built before code: repo rules, bounded contexts, API contract, config schema and owner decisions.
**Deliverable:** guidance docs, decision records, OpenAPI contract and config schema in the repo; owner verification.

### Task 0.1 — Repo guidance files
**Owner:** Senior Engineer
`CLAUDE.md`, `AGENTS.md`, `docs/plan.md`, `docs/agent/standards/`, `docs/agent/analysis/domain-design.md`, `.cursor/rules/`, `.cursor/skills/domain-driven-design/SKILL.md`.
**Acceptance:** every cross-link resolves; the context table matches the spec's Domain design section.

### Task 0.2 — Architecture decision records
**Owner:** Senior Engineer
decision records 0001–0010 (rebuild, Prisma, outbox + BullMQ, ports and adapters, robots.txt, EU/UK region policy, Mailchimp opted-in only, Serper, environments).
**Acceptance:** each decision record states context, decision, consequences and rejected alternatives.

### Task 0.3 — OpenAPI 3.0 contract
**Owner:** Senior Engineer
All v1 endpoints across admin-access, projects, discovery, crawling, leads, pipeline, data-exchange, connectors, reporting; `Error` schema; examples; `x-phase` per operation.
**Acceptance:** `npm run api:validate` passes; owner verifies.

### Task 0.4 — YAML config schema
**Owner:** Senior Engineer
JSON Schema for `providers.yaml` and `projects/<slug>.yaml`; example files.
**Acceptance:** example files validate; wrong field types fail with a clear message.

### Task 0.5 — Owner decisions
**Owner:** Owner
Recorded above. Still open: LinkedIn approach; whether Lead Engine takes over warehousejobs' Calendly pipeline (needed by Phase 9).

### Phase 0 quality gate
- [ ] Guidance files, decision records and standards committed and cross-linked
- [ ] OpenAPI validates and is verified by the owner
- [ ] Config schema and example files validate
- [x] Search provider chosen (Serper)

## Phase 1 — Scaffold and core

**Objective:** a running, deployable empty system with every cross-cutting capability in `src/core/`.
**Deliverable:** API, worker and admin app run locally and in CI; production deploy configuration ready.

### Task 1.1 — Retire the old code
**Owner:** Senior Engineer
Move pre-rebuild code to `legacy/` (owner tags `legacy-v0` in git). Untrack `db_data/`, `dist/`, logs. Owner rotates any key that was ever in `.env`.
**Acceptance:** nothing in `src/` or `web/` imports `legacy/`; no database files tracked.

### Task 1.2 — NestJS scaffold
**Owner:** Senior Engineer
NestJS + TypeScript (NodeNext), `@core/*` and `@domains/*` aliases, Prisma 7, a module + barrel per bounded context, dependency-cruiser rules.
**Acceptance:** a deliberate cross-domain import fails `npm run depcruise`.

### Task 1.3 — Core modules
**Owner:** Mid Engineer
`config` (YAML + Zod), `database` (Prisma + outbox + relay), `queue` (BullMQ), `storage` (S3-compatible), `fetch` (robots-aware, per-domain rate limit), `llm`, `google`, `audit`, `error`, `validation`, `logging`, `health`, `types.ts`.
**Acceptance:** unit tests per module; an integration test proves an event in a rolled-back transaction is never published.

### Task 1.4 — Admin app shell
**Owner:** Mid Engineer
TanStack Router single-page app + Tailwind + Radix in `web/` (Decision 0010): layout, navigation, API client, error and empty states.
**Acceptance:** `web` builds; tests pass.

### Task 1.5 — CI/CD and environments
**Owner:** Senior Engineer
GitHub Actions (lint, type-check, unit, integration with Postgres + Redis services, coverage, depcruise, api:validate, web). Railway config for API + worker; Vercel config for web; OpenTelemetry-ready logging. Production services created only with the owner's yes.
**Acceptance:** CI green on the branch; deploy config validated.

### Phase 1 quality gate
- [ ] `GET /api/health` returns 200 with database, Redis and storage checks (local + CI)
- [ ] Outbox relay publishes to BullMQ and survives a worker restart
- [ ] CI green, including the boundary check
- [ ] Core coverage ≥ 90%

## Phase 2 — Admin access and projects

**Objective:** only approved people can sign in, and a project (warehousejobs) exists from its YAML.
**Deliverable:** Google sign-in, access-rules screen, warehousejobs project loaded with its config shown read-only.

### Task 2.1 — Google sign-in
**Owner:** Senior Engineer · **Context:** `core/auth`
Google OIDC (authorization code + PKCE), verified email only, httpOnly session cookie, global admin guard; everything protected unless `@Public()`.
**Acceptance:** an unverified or unlisted account gets 403; sessions expire and refresh.

### Task 2.2 — Access rules
**Owner:** Mid Engineer · **Context:** `admin-access`
AccessRule aggregate (domain or email exception), super-admin screen, seeding from `ADMIN_EMAIL_EXCEPTIONS` / `SUPER_ADMIN_EMAILS`, audit log.
**Acceptance:** adding an exception lets that person in without a deploy; removing it ends their next request's access.

### Task 2.3 — Projects
**Owner:** Mid Engineer · **Context:** `projects`
Project aggregate loaded from `config/projects/*.yaml`, versioned on change, `ProjectConfigChanged` event; Settings shows the active config and the last diff.
**Acceptance:** an invalid project file is rejected without affecting the running config.

### Phase 2 quality gate
- [ ] Owner and exception accounts sign in; others get 403
- [ ] warehousejobs project visible with its config
- [ ] Authorization tests cover every controller

---

# Stage 2: Finding leads

## Phase 3 — Discovery and crawling

**Objective:** find businesses that hire warehouse staff and fetch the pages that carry their contact details, politely and within budget.
**Deliverable:** search profiles and runs, scored hits, crawled sites with pages stored in R2, Searches and Sites screens. Status: **built 2026-12-13** (Decision 0011).

### Task 3.1 — Search profiles and runs
**Context:** `discovery`
Profiles from YAML (mirrored) or the app; named location lists; runs planned per (query × location), resumable, freshness skip, monthly budget stop, retry + fallback; cron schedules behind a master switch.
**Acceptance:** a restarted worker finishes a run without repeating searches; a run stops at the budget.

### Task 3.2 — Search providers
**Context:** `discovery/adapters`
Serper (default), SerpApi and Brave fallbacks, fake provider for development and tests; cost per call recorded.

### Task 3.3 — Triage
**Context:** `discovery/domain`
Keyword scoring with stored reasons; excluded / listing / duplicate / watchlist / threshold decisions; `SearchHitAccepted` for accepted hits.

### Task 3.4 — Polite crawler
**Context:** `crawling`, `core/fetch`
robots.txt first (redirects followed, unreachable = do not crawl), crawl delay, one request per site at a time, home + key pages, backoff on 429/5xx, optional remote headless Chrome, HTML in R2 by content hash, `PageFetched` / `SiteBlocked`.
**Acceptance:** a disallowed site is never fetched; a 429 is retried with backoff.

### Phase 3 quality gate
- [x] Robots and backoff integration tests (local web server: allow, disallow, partial, redirect, 5xx, 429 → retry, last-retry error)
- [x] Restart loses no work (resume after a crash mid-run; recovery of a run whose job was lost)
- [x] 5-metro run end to end with the fake provider: 30 searches, 11 accepted sites, crawl jobs queued and processed
- [ ] 5-metro run with Serper on the owner's machine: hits, pages and cost recorded (`npm run search:run -- "Test run (5 metros)"`)

## Phase 4 — Extraction, leads and compliance
Rule extractors; LLM extraction with evidence quotes; 50-page evaluation set in CI; Company/Contact aggregates with value objects, dedupe and merge; compliance region policy, suppression, retention.
**Gate:** 200-company run at ≥ 90% precision on emails and phones; cost per company recorded.

**4a (rules) — built 2026-12-14** (Decision 0012, `docs/demo/phase4-demo.md`)
- [x] Rule extractors with evidence; evaluation set in CI (no false emails or phones)
- [x] Extraction on `PageFetched`, re-extract endpoint, backfill CLI, Backfill button (re-crawl + read known sites without searching)
- [x] Companies, contact points, locations, hiring signals and people rebuilt per site (idempotent, advisory lock)
- [x] Region policy applied at build time; suppression list with immediate re-flagging
- [x] Admin app: extracted details on sites, Companies list and detail, Settings → Suppressions
- [ ] Check on real crawled pages (owner: run `npm run extract:pages` after the live Serper run and spot-check 20 companies)

**4b (LLM) — next**
- [ ] LLM extraction with evidence quotes beside the rules (`ANTHROPIC_API_KEY`)
- [ ] 50-page evaluation set from real crawls; ≥ 90% precision on emails and phones; cost per company recorded
- [ ] Dedupe and merge of companies across domains; retention policy

## Phase 5 — Data UI, search and exports
Reporting read model; dashboard, Searches, Sites, Companies, Contacts; global search (p95 < 300 ms on 100k companies); CSV/XLSX export.
**Gate:** every dashboard number drills down; exports open cleanly in Sheets and Excel.

# Stage 3: Selling

## Phase 6 — Pipeline
Pipeline and Card aggregates, kanban drag and drop, card detail (notes, tasks, follow-ups, owner, custom fields, activity), pipeline settings.
**Gate:** 10 real companies run from search to Proposal sent.

## Phase 7 — Imports and Google Sheets
CSV + Sales Navigator import with dedupe preview; Sheets push (one-off + nightly sync).
**Gate:** a real Sales Navigator export imports cleanly; nightly sync stable 3 nights.

## Phase 8 — Browser extension
Chrome MV3 "Save lead"; reads non-LinkedIn pages only; LinkedIn = tab URL + typed fields. (Revisit after the LinkedIn decision.)
**Gate:** LinkedIn no-read rule test-enforced.

## Phase 9 — warehousejobs connector
warehousejobs side (lookup, create + invite, admin checkout links, signed webhooks, scoped service key); connector port + ACL; card connector panel; pipeline automation.
**Gate:** test-mode payment moves a card to Won with no manual step.

# Stage 4: Launch

## Phase 10 — Enrichment and outreach
Enrichment providers + email verification; outreach eligibility service; Mailchimp connector (opted-in only); EU/UK enablement after counsel.
**Gate:** no path from a non-opted-in contact to Mailchimp (test-enforced).

## Phase 11 — Hardening and launch
Load test at the Growth tier; security review; operations (alerts, backups, restore drill, runbooks); production acceptance.
**Gate:** 14 consecutive nightly runs with no manual fixes; owner sign-off.

## Dev complete
- [ ] Phases 0–11 gates cleared; every demo script still passes
- [ ] warehousejobs end to end: search → company → card → checkout link → paid order → Won
- [ ] A second project onboarded from YAML + `connector: none` in under a day (dry run)
- [ ] Coverage ≥ 90%, no boundary violations, no open high-severity findings
- [ ] Measured cost per company and throughput published
