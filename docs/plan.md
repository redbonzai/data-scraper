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
| 1 | Mailchimp only for contacts who opted in to marketing email. **Revised 2026-12-14:** one-to-one B2B outreach to hiring contacts of fresh job postings is allowed through Gmail (Phase 5), approved by a person first and automatic only once a super admin switches it on. Mailchimp stays opted-in only. |
| 2 | EU/UK: company data and generic inboxes only until counsel signs off. Launch with the Americas. |
| 3 | LinkedIn approach: **open** — conclusion from the WarehouseJobs.com "LinkedIn lead generation tool" conversation pending. Safe default meanwhile: Sales Navigator CSV import, manual entry, extension that never reads linkedin.com pages. |
| 4 | Search provider: **Serper** (SerpApi, Brave as disabled fallbacks). |
| 5 | robots.txt always on. |
| 6 | No staging environment: local + CI + production on Railway/Vercel. Package manager: npm. |

**Owner decisions recorded 2026-12-14 (directed searches and outreach)**

| # | Decision |
| - | -------- |
| 7 | Directed searches: admins name the employers and job boards to search (e.g. HEB, Target, DHL, FedEx, UPS, Jooble, us.trabajo.org) for warehouse job postings from the last 7 days, today included. |
| 8 | Job listings come from official feeds and APIs where they exist, and otherwise only from pages robots.txt allows. Sources that allow neither are skipped and shown with the reason. |
| 9 | Hiring contact: the contact the posting or the company's own site publishes; otherwise **Apollo** people search (recruiter, HR, talent acquisition, operations titles near the job); otherwise the company's HR inbox. Apollo plan: **Basic** (data and credits only; Apollo's own sequences, dialer and AI features are not used). |
| 10 | Outreach email sent through the **Google Workspace Gmail API** as bstaley@warehousejobs.com or support@warehousejobs.com, replies landing in that inbox. Every email approved by a person until a super admin switches a campaign to automatic sending on a schedule. |
| 11 | Each email is the owner's template with merge fields plus a short personal paragraph Claude writes from that job post. The media kit goes as a hosted link, not an attachment. |

**Owner decisions recorded 2026-12-15 (directed searches)**

| # | Decision |
| - | -------- |
| 12 | Target, FedEx and us.trabajo.org prohibit automated collection in their terms, so their own sites stay off until a super admin records permission or legal sign-off. Target and FedEx openings come through Jooble meanwhile. |
| 13 | Jooble's API is used for lead research; the owner confirmed Jooble agreed. |
| 14 | Directed searches read only the sites on the list, US-wide, with no separate location search. |
| 15 | Outreach is a personal email from a connected Gmail mailbox, drawing on one or more of the company's jobs, **or a call**: contacts with a phone number go on a call list for a person to dial. |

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

## Phase 5 — Directed searches, hiring contacts and outreach; data UI, search and exports

**Objective:** pick the employers and job boards to watch, find their warehouse job postings from the last 7 days (today included), find who is hiring for each, and email them warehousejobs.com's offer (sales copy and media kit, from Brian Staley, CEO) to their publicly available work address: approved by a person first, then automatic on a schedule once it is proven. Then finish the reporting, search and export UI.

**Deliverable:** a *Directed searches* page to manage target sources; a *Job postings* list (fresh postings only) with each posting's hiring contact and where it came from; outreach campaigns with an approval queue, Gmail sending, reply and unsubscribe handling, and an automatic mode with a daily cap and send window; plus the dashboard, Contacts page, global search and exports.

**Compliance rules (built in, test-enforced)**

- CAN-SPAM on every email: the real sender (Brian Staley or Support at warehousejobs.com), an honest subject, the reason for writing ("we saw your opening for <job title> in <city>"), warehousejobs.com's physical postal address, and a working one-click unsubscribe (link plus `List-Unsubscribe` and `List-Unsubscribe-Post` headers). Opt-outs are honoured immediately and permanently (suppression list).
- Only work addresses published by the employer (on the posting or its own site) or returned by Apollo for that company's domain. No personal webmail, no guessed addresses, no LinkedIn scraping (unchanged rule).
- Region policy (Decision 0006) still applies: EU/UK contacts get generic inboxes only, with no named people. Directed searches start with US locations.
- One first email per contact per campaign, at most one email per contact per 30 days across campaigns, and never to suppressed, bounced or unsubscribed contacts, or contacts who already replied.
- Mailchimp is never used for this; it stays opted-in only (Decision 1).
- Sending reputation: low daily caps per mailbox that ramp up over the first weeks; SPF, DKIM and DMARC on warehousejobs.com checked before the first send; sending stops automatically if bounces or complaints go over a threshold.

### Task 5.1 — Target sources and directed searches
**Owner:** backend + admin UI · **Contexts:** discovery, config
- Project config `target_sources`: each has a name, a kind (`employer` or `job_board`), domains, an adapter, a location list, job keywords (default: the project's warehouse keywords) and active on or off. Editable in the app (*Directed searches* page), mirrored from YAML like search profiles.
- **Source survey (first step):** for every named source (HEB, Target, DHL, FedEx, UPS, Jooble, us.trabajo.org and any added later), record its robots.txt stance, its terms, the applicant-tracking system behind its careers site, whether it has an official feed or API, and whether postings carry a posted date. The result is an adapter choice per source, or *unsupported* with the reason shown in the app.
- **Adapters** behind one port: an official job-board API (e.g. Jooble's partner API); public applicant-tracking-system job feeds (Workday, Greenhouse, Lever, iCIMS, SmartRecruiters and others where the employer publishes them); `JobPosting` structured data on pages robots.txt allows; and Serper `site:` searches limited to allowed pages. Each adapter has a fake for tests.
- Runs can be manual or on a schedule (behind `discovery.schedules_enabled`); they are resumable and stay within the monthly provider budget (as in Phase 3).
**Status: built 2026-12-15** (Decision 0014, [survey](./agent/analysis/job-source-survey.md), [demo](./demo/phase5a-demo.md)). Serper `site:` searches were dropped (owner decision 14); Workday and iCIMS have no open feed, so those sites are read through their structured job pages. Jooble's limit is requests per day, not money.
**Acceptance:** each named source shows *supported* (with its adapter) or *unsupported* (with the reason); a run on a supported source returns postings with no disallowed URL fetched (test-enforced against robots.txt).

### Task 5.2 — Job postings (last 7 days)
**Owner:** backend · **Contexts:** new `jobs` context (depends on discovery, crawling, leads)
- `job_postings` table: source, external id, URL, title, company (linked to `companies` by domain), location (city, state, country), posted date, employment type, a short description excerpt, the posting's own contact fields (if any) and provenance. Deduplicated by source and external id, then by canonical URL.
- **Freshness rule:** only postings dated within the last 7 days, today included (in the project's time zone, America/Chicago), count as fresh. Postings without a reliable posted date are kept but flagged and never used for outreach. Postings that go stale drop out of the fresh list automatically.
- Warehouse-relevance filter: the project's keywords and negative keywords applied to the title and excerpt, scored like search hits (Phase 3).
- API: `GET /v1/job-postings` (filters: source, company, location, posted within, has contact, outreach status), `GET /v1/job-postings/{id}`.
**Status: built 2026-12-15**, except the outreach-status filter, which arrives with Task 5.4. Relevance uses the job title only (Decision 0014).
**Acceptance:** an evaluation set of real postings per adapter with known posted dates gives no posting older than 7 days in the fresh list, and today's postings are included.

### Task 5.3 — Hiring contact for each posting
**Owner:** backend · **Contexts:** leads, new `enrichment` adapter (Apollo)
**Status: built 2026-12-15** (Decision 0015, [demo](./demo/phase5b-demo.md)). Apollo's organization search (company name → domain) was left out: it costs credits and every fresh posting has a domain today. Credits are capped per calendar month (2,000; `providers.yaml`).
- Resolution order, recorded on the posting with provenance:
  1. The contact the posting itself names (recruiter or hiring manager, with an email or phone).
  2. The company's own careers or contact pages (Phase 4 extraction): a named HR or recruiting contact, or an HR or recruiting inbox.
  3. **Apollo** people search on the company's domain for recruiter, HR, talent acquisition and warehouse or operations manager titles, nearest to the posting's location (title list in project config). Keep the person's name, title, work email and Apollo's verification status.
  4. Fallback: the company's generic HR or recruiting inbox.
- Apollo is called only for fresh postings with no contact from steps 1–2, cached per company for 30 days, and capped by a monthly credit budget (shown in Settings → Providers like search spend).
- Contacts carry their source (`posting`, `site`, `enrichment`), lawful basis (legitimate interest) and region policy; suppression applies everywhere.
**Acceptance:** each fresh posting shows a contact or a clear reason why none was found; Apollo credits used per run are recorded; the Apollo adapter has a fake for tests and none of its calls run in CI.

### Task 5.4 — Outreach campaigns and drafts
**Owner:** backend + admin UI · **Contexts:** new `outreach` context (depends on jobs, leads, compliance)
- A campaign holds: project; name; sender mailbox (bstaley@ or support@warehousejobs.com); subject and body template with merge fields (contact name, company, job title, city, posted date); the hosted media kit link (on warehousejobs.com or R2, tracked through our own redirect); the sales copy; daily cap; send window (days and hours, America/Chicago); and mode (`approval` or `automatic`).
- **Several jobs, one email:** when a company has more than one fresh posting for the same contact, they go into one draft.
- **Call list:** eligible contacts with a business phone number, with the company's fresh jobs, a short talking-points note and an outcome (spoke, left message, not interested, do not call). A person places every call; nothing is dialed automatically. "Do not call" suppresses the number.
- **Drafts:** one per eligible contact and company. Claude (`ANTHROPIC_API_KEY`) writes one short personal paragraph from that job post: the role, the location, why warehousejobs.com helps fill it. It's grounded in the post's text, makes no claims beyond the sales copy, and stays within a length limit. If Claude is unavailable, the draft falls back to the plain template.
- **Eligibility service** (shared with Phase 10): checks every rule in *Compliance rules* above before a draft is created and again just before sending.
- **Approval queue:** each draft shows the job post (link and posted date), the contact and where they came from, and the rendered email. Approve, edit, reject, or approve in bulk. Every action is audit-logged.
- **Personal paragraph test (A/B):** each campaign splits its contacts at random, half and half: variant A gets the template only, variant B the template plus Claude's personal paragraph. The variant is fixed per contact when the draft is created and shown in the approval queue. Campaign results show sent, replies, media-kit clicks, unsubscribes and bounces per variant, with the reply-rate difference and how many more sends are needed before it's meaningful. A super admin can end the test and send every future draft as the winning variant.
**Acceptance:** no draft can exist for a suppressed, EU/UK personal, already-contacted or replied contact (test-enforced); every rendered email contains the sender, postal address, reason and a working unsubscribe link (test-enforced); the A/B split stays within 45–55% on 1,000 simulated contacts, and each contact keeps its variant across retries (test-enforced).

**Status: built 2026-12-15** (Decision 0013, [demo](./demo/phase5c-demo.md)). The one-click unsubscribe and media-kit links (listed under 5.5) were built here, since every draft needs them. The send window is stored per campaign; the America/Chicago time zone is applied when sending (Task 5.5). The posting list's outreach-status filter moves to Task 5.5, when emails are actually sent.

### Task 5.5 — Gmail sending, replies and unsubscribes
**Owner:** backend · **Contexts:** outreach, new `mail` adapter
- Gmail API through the existing Google Workspace app (audience *Internal* on warehousejobs.com): the mailbox owner connects their mailbox once (scopes: send, plus read-only to detect replies). The refresh token is stored encrypted. No passwords.
- Approved emails are sent as the mailbox through a BullMQ queue, respecting the daily cap, send window and per-mailbox rate. The Gmail message and thread ids are stored.
- Replies are detected (Gmail history polling or push notifications) and mark the contact *replied*, stopping any further email; the reply stays in Brian's or Support's inbox to answer. Bounces mark the address invalid and suppress it.
- One-click unsubscribe endpoint (public, signed token) adds a suppression immediately.
- Metrics per campaign: sent, delivered, bounced, replied, unsubscribed, media-kit clicks.
- **Hardening carried in** (known gaps in the security and scalability standards, needed before real email goes out): security headers on the API (Helmet) and a Content-Security-Policy + HSTS for the admin app; draft generation moved to a queue job per campaign; one-query campaign counts; a Claude usage ledger with the `monthly_budget_usd` cap checked before each call.
**Acceptance:** end-to-end against a fake Gmail; one real test send to an owner-controlled address in production before go-live; sending stops when bounces go over 5% or any spam complaint arrives. The hardening items above are each covered by a test.

**Status: built 2026-12-18** (Decision 0016, [demo](./demo/phase5d-demo.md)), against a fake Gmail; the real test send and go-live wait for the owner (below). Gmail has no per-message spam-complaint signal, so a super admin records complaints on the sent draft; Google Postmaster Tools is watched by hand. Replies are read by history polling every 5 minutes (push notifications would need a public Pub/Sub topic). The posting list's outreach-status filter moved to Task 5.8 (data UI). Hardening: security headers on the API and a CSP/HSTS for the admin app; draft generation is a worker job; campaign counts use grouped queries; Claude calls are checked against `monthly_budget_usd` and recorded in `llm_usage`.

**Go-live checklist (owner):** add the redirect URI `<app URL>/api/v1/outreach/mailboxes/google/callback` and the `gmail.send` + `gmail.readonly` scopes to the Google OAuth client; set `TOKEN_ENCRYPTION_KEY` in Railway (both services); SPF, DKIM and DMARC on warehousejobs.com; fill `outreach.postal_address`; connect both mailboxes and send a test email to yourself; then set `outreach.gmail.enabled: true` and deploy.

### Task 5.6 — Automatic mode and schedule
**Owner:** backend + admin UI · **Contexts:** outreach
- Only a super admin can switch a campaign to `automatic`, and only after it has had at least 25 approved sends. The switch shows the campaign's bounce, reply and unsubscribe rates first.
- In automatic mode, a scheduled job (repeatable BullMQ job) creates drafts for new fresh postings, applies the same eligibility checks, and sends within the window and the daily cap, with no approval step. Switching back to `approval` stops it at once.
- Daily summary to the sender: emails sent, replies and unsubscribes (per A/B variant while the test runs).
**Acceptance:** a scheduled run with a fake clock sends only inside the window, never over the cap, and never to an ineligible contact.

**Status: built 2026-12-18** (Decision 0017, [demo](./demo/phase5e-demo.md)). The acceptance test (`test/integration/outreach-automatic.integration.spec.ts`) runs the real queues' jobs on a fake clock from a Friday morning to the next Wednesday: 8 emails, all inside the window, 3/3/2 a day under a cap of 3, none on the weekend, none to a suppressed domain or an address that had replied; one summary a day; switching back to approval returns the 3 unsent drafts to the queue and nothing more is sent. Only sends a person approved count towards the 25. Switching back is open to every admin; an automatic pause also ends automatic mode. The summary is sent only on days with activity, after `daily_summary_hour` (17:00) local time.

### Task 5.7a — Jobs for every company, from general searches and job boards
**Owner:** backend + admin UI · **Contexts:** extraction, discovery, jobs, enrichment
- The goal of the whole flow is to market warehousejobs.com to companies that publish warehouse jobs, so every company we find must show its jobs (owner, 2026-12-18; Decision 0018).
- When a general search crawls a company's site, the job postings on those pages (schema.org `JobPosting`) and on the company's own careers page become job postings of that company, with title, location, posted date and link. Postings without a posted date are kept and shown, but are never fresh.
- Careers links on the company's site that point to a known job board (Workday, Greenhouse, Lever, iCIMS, SmartRecruiters, Jibe, Ashby) are followed through that board's adapter, within the crawl budget, honouring robots.txt.
- **Find jobs in Apollo** (admin and super admin) on a company where crawling found no jobs: it shows what it will spend before running (Apollo's organization id from the free people search when known, otherwise 1 credit for organization enrichment; then 1 credit for the job list), runs only after the admin confirms, and counts against `credits_per_month`.
- Re-crawls update postings in place (same company + link = same posting) and close the ones that disappeared.
**Acceptance:** a crawl of fixture company sites (JSON-LD job page, careers page linking to a Greenhouse and a Workday board, a site with no jobs) creates the expected postings under each company, deduplicated across runs; the Apollo button refuses without confirmation, shows the cost, and stops at the monthly cap; no test spends credits.

**Status: built 2026-12-19** (Decision 0018 and its addendum, [demo](./demo/phase5f-demo.md)). A crawl's end records `SiteCrawled`; the jobs context then reads the careers page, up to `max_job_pages` job pages it links to, and up to `max_boards` job boards linked from the home or careers page — any board: its published listing API when it has one (Greenhouse, Lever, SmartRecruiters, Ashby, Workday), otherwise its pages through the detector directed searches use, otherwise the page itself. Job pages without structured data still yield a job when they read like one. General-search results on job boards (`listing`) are read too (`JobListingFound`), and directed searches' job-board postings likewise: each job is tied to its employer's website (from the posting, else a company already known by name) or not kept, and the employer's site is crawled next. Undated jobs count as fresh for `max_age_days` from when we first saw them. Only relevant titles are kept; closing needs a complete read. Companies crawled before this change are read with **Read all companies' jobs**. Jobs read this way never start a paid hiring-contact lookup on their own (Task 5.7b's **Find contact in Apollo**); directed postings still look theirs up automatically (Task 5.3) until the owner decides otherwise. Acceptance: `test/integration/company-jobs.integration.spec.ts`.

### Task 5.7b — Company-first screens and contacts
**Owner:** admin UI + backend · **Contexts:** companies, jobs, enrichment, outreach
- **Companies** and **Job postings** list companies; each row opens a closed panel with its jobs (every open job, newest first, the last 7 days marked) and its contacts. Filters: has fresh jobs, has an emailable contact, needs contact, state, source (general or directed search).
- Contacts per company: a main contact plus the other HR and warehouse-hiring people found (titles from `hiring_contacts.titles`), each with name, title, email and whether it is verified, phone and LinkedIn link when known, and where it came from.
- **Emailable** = a named person with a hiring title and an Apollo-verified email at the company's own domain. EU/UK companies keep the generic-inbox exception (Decision 0006): a recruiting inbox (jobs@, careers@, hr@) is their emailable contact.
- A company with no emailable contact shows **Needs contact** and is left out of outreach; **Find contact in Apollo** runs the hiring-contact lookup for it (free people search, then 1 credit per revealed email), with the cost shown and confirmed first.
- **Reveal phone** per contact: 8 Apollo credits when a number is found, shown and confirmed first; Apollo returns it asynchronously, so the result is polled (no public webhook needed) and appears on the contact.
- Every credit-spending action goes through one approval step: the button shows the estimated credits and the month's remaining balance, and the server refuses a spend that was not confirmed or that would pass the cap.
**Acceptance:** company list with panels renders 100k companies with p95 < 300 ms per page; emailable rules (including EU/UK) covered by unit tests; each Apollo action is refused without confirmation and audited with the credits spent; fake Apollo in every test.

### Task 5.7c — Choosing recipients from the company list
**Owner:** admin UI + backend · **Contexts:** outreach, companies
- In the company list an admin ticks companies (their main emailable contact) or individual contacts, then **Add to campaign**. One email per chosen contact, listing that company's fresh jobs; the eligibility rules still run (Decision 0013). Chosen companies without an emailable contact are listed as skipped, with **Find contact in Apollo** beside them.
- Each campaign shows its recipient list: company, contact name, title, email, jobs mentioned, and status (waiting, approved, sent, replied, bounced, unsubscribed, skipped and why).
- Automatic mode drafts only companies with an emailable contact, and its switch panel previews the next recipients.
- The approval queue groups drafts by company.
**Acceptance:** E2E: tick three companies (one without an emailable contact) → two drafts and one skipped with the reason; the campaign recipient list matches the drafts; automatic mode never drafts a company without an emailable contact.

### Task 5.8 — Data UI, search and exports (carried over)
Reporting read model; dashboard (including job postings, contacts found and outreach results), Searches, Sites, Companies, **Contacts** page, job postings; global search (p95 < 300 ms on 100k companies); CSV/XLSX export.

**Owner inputs needed before go-live**
- The sales copy and email template; the media kit PDF (or its URL); warehousejobs.com's physical postal address for the footer.
- Google Workspace: confirm warehousejobs.com mail runs on Google; Brian and Support each connect their mailbox; SPF, DKIM and DMARC records on warehousejobs.com.
- An Apollo account on the **Basic** plan, its API key (`APOLLO_API_KEY`, with People API Search and People Enrichment access), and a monthly credit budget.
- `ANTHROPIC_API_KEY`.
- The final list of target sources, US locations and job keywords.
- ~~A recorded decision (Decision 0013) revising owner decision 1 for one-to-one outreach.~~ Written 2026-12-15.

### Phase 5 quality gate
- Source survey complete; every supported source returns only postings from the last 7 days, today included, with no disallowed URL fetched.
- ≥ 90% of fresh postings in a test run have a hiring contact or a recorded reason for none.
- No path from an ineligible contact to a sent email (test-enforced); every sent email carries sender, postal address, reason and one-click unsubscribe.
- 25 approved emails sent from production with replies and unsubscribes handled, before automatic mode is enabled.
- A/B results visible per campaign: template only vs template plus personal paragraph.
- Every dashboard number drills down; exports open cleanly in Sheets and Excel.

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
More enrichment providers and email verification (Apollo arrives in Phase 5); outreach eligibility service extended to Mailchimp (built in Phase 5); Mailchimp connector (opted-in only); EU/UK enablement after counsel.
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
