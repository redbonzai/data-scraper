# Changelog

## Unreleased

### Phase 5.7a — Every search resolves to warehouse jobs tied to an employer (2026-12-19)

- **Company jobs** (Decision 0018 and addendum): when a site crawl finishes (new `SiteCrawled` event), the company's jobs are read from its careers page, the job pages it links to, and any job board its careers links point at (up to `max_boards`). Boards with a published listing API (Greenhouse, Lever, SmartRecruiters, Ashby, Workday) are read through it; any other board through the same detector directed searches use (job sitemap, job links, job pages), then the page itself. LinkedIn and social networks are never read; robots.txt and pacing always apply.
- **Job pages without structured data** still give a job when they read like one (a heading and a call to apply), for directed searches too.
- **Job-board search results** (triage `listing`) are read for jobs (`JobListingFound`) instead of being dropped. Each job, and each job-board posting from a directed search, is tied to its employer's website (from the posting, else a company already known by name) and the employer's site is crawled next; a job whose employer can't be found is not kept, and the read says how many were skipped.
- **Freshness**: a job with no posted date counts as fresh for `max_age_days` from when it was first seen, so undated open jobs are leads.
- **Find jobs in Apollo**, on a company with none found: shows the credits it will spend (1 to learn Apollo's company id, 1 for the job list; nothing again the same day) and the month's balance, runs only when an admin confirms, refuses a stale confirmation (409) or one past the monthly cap, and is audited.
- **Admin app**: a Jobs card on each company (open jobs, where each source got to, *Read jobs again*, Apollo with its cost); Job postings gains a *Found on* filter and *Read all companies' jobs* for companies crawled before this change.
- `JobSourceDetector` (discovery) is shared by target-source checks and company jobs; Ashby and Workday are also target-source adapters.
- API: `GET /v1/company-jobs`, `POST /v1/company-jobs/read`, `POST /v1/company-jobs/read-all`, `GET /v1/company-jobs/apollo-estimate`, `POST /v1/company-jobs/apollo`; job postings gain `origin`, `closedAt` (nullable `sourceId`, `runId`) and the `origin`, `companyDomain`, `status` filters (closed postings are hidden by default).
- Database: `job_postings.origin`, `closed_at`, nullable `source_id`/`run_id`, index on (`company_domain`, `origin`); new `company_job_reads` (migration `20261219050344_phase5_company_jobs`, additive). Config: `crawler.company_jobs` (incl. `max_boards`), `enrichment.credit_prices`.

### Phase 5e — Automatic mode and the daily summary (2026-12-18)

- **Automatic mode** (Decision 0017): a super admin can switch an active campaign to automatic once it has 25 sent emails that a person approved, a bounce rate under the limit, sending on and the mailbox connected. The campaign card shows those conditions and the bounce, reply and unsubscribe rates first; the server checks them again at the switch. In automatic mode the worker drafts new fresh postings every 30 minutes and the system approves them; sending keeps the window, caps, pacing and eligibility checks.
- **Switching back** is open to every admin and immediate: unsent drafts the system approved return to the approval queue, and the sender refuses any it had already picked up. An automatic pause (bounces, spam complaint) also ends automatic mode.
- **Daily summary** to each sender, from and to their own mailbox, after 17:00 local time on days with activity: sent, replies, unsubscribes and bounces per campaign, per A/B variant while the test runs, and what is waiting for approval. Sent once per day across replicas.
- API: `GET /v1/outreach/campaigns/{id}/automatic`, `POST /v1/outreach/campaigns/{id}/mode`; `GenerateDraftsResult.autoApproved`; campaigns gain `automaticSince`, `automaticBy`; mailboxes gain `lastSummaryDay`.
- Database: `outreach_campaigns.automatic_since`, `automatic_by`, `outreach_mailboxes.last_summary_day` (migration `20261219004149_phase5_automatic_mode`, additive). Config: `outreach.automatic` and `outreach.gmail.daily_summary_hour` in providers.yaml.
- Tests no longer read `ANTHROPIC_API_KEY` or `EXTRACTION_MODEL` from `.env`, so no test can make a paid Claude call. Fake-clock acceptance test for the schedule.

### Phase 5d — Sending through Gmail, replies and bounces (2026-12-18)

- **Mailboxes** (Decision 0016): each sender connects their own Gmail mailbox from Settings → Mailboxes (OAuth + PKCE, `gmail.send` and `gmail.readonly` only). Only configured senders can be connected, only by signing in to that mailbox. Refresh tokens are encrypted at rest (AES-256-GCM, `TOKEN_ENCRYPTION_KEY`) and revoked on disconnect. Test email to yourself; *Connect again* when Google refuses the token. `GMAIL_FAKE` for development and tests (refused in production).
- **Sending**, off until `outreach.gmail.enabled` is true: a worker tick every minute sends at most one approved draft per mailbox, inside the campaign's window (project `outreach.timezone`), under the campaign and mailbox daily caps and at least a minute apart. Eligibility is checked again just before sending. Each email carries our Message-ID (no double sends on retry) and one-click unsubscribe headers (RFC 8058).
- **Replies and bounces**: every 5 minutes each mailbox's new mail is read. Replies mark the draft *replied* (no more email to that address); out-of-office answers are ignored; bounces mark it *bounced* and suppress the address. A campaign pauses itself over 5% bounces (after 20 sends) or when a super admin records a spam complaint.
- **Campaign metrics**: sent, replied, opened the media kit, bounced, unsubscribed, failed. Draft statuses *sending* and *failed* with the reason.
- **Hardening**: security headers on every API response (Helmet: CSP, frame deny, nosniff, no referrer, HSTS in production); CSP, HSTS and a permissions policy for the admin app; draft creation runs as a worker job (`POST …/drafts` returns 202, the campaign shows progress); campaign counts in grouped queries; Claude calls checked against `monthly_budget_usd` before each call and recorded in `llm_usage`, with a 30 s timeout.
- API: `/v1/outreach/mailboxes` (list, connect, google/callback, `{id}/disconnect`, `{id}/test`), `POST /v1/outreach/drafts/{id}/complaint`; `POST /v1/outreach/campaigns/{id}/drafts` now 202.
- Database: `outreach_mailboxes`, `llm_usage`; drafts gain `message_id_header`, `send_attempts`, `last_error`, `complained_at`; campaigns gain `paused_reason`, `generation` (migration `20261218232755_phase5_gmail_sending`, additive). Config: `outreach.gmail` and `llm_extraction` prices in providers.yaml; `outreach.timezone` per project.

### Docs — README, agent rules and standards brought up to date (2026-12-18)

- README rewritten: use cases, how it works, what's built, prerequisites by feature, setup (Docker and local), testing, day-to-day operation (screens, queues, config changes, costs, health, common problems), codebase structure, a step-by-step guide and checklist for onboarding a new project, connector integration, deployment, security summary.
- `CLAUDE.md`: new hard rules for outreach, scalability and usability; least-privilege keys, signed public links and untrusted outside content added to security; repository operations; stale statements removed.
- `AGENTS.md`: how a task runs from contract to hand-off, a Definition of Done with security, scalability and usability checklists, the hand-off format, and agent boundaries for secrets, spend and outside text.
- New standards: `scalability.md`, `usability.md`. Security, anti-patterns, TypeScript, architecture and testing standards corrected to match the code. Each standard lists its known gaps; the ones needed before real email are now part of Task 5.5.
- Domain design: the `outreach` context, its links to other contexts, and its vocabulary.
- Outreach: two non-null assertions removed (a company whose record can't be read is treated as generic-inboxes-only).

### Phase 5c — Outreach campaigns, drafts and the call list (2026-12-15)

- New `outreach` context (Decision 0013: one-to-one B2B email to hiring contacts, approved by a person). Campaigns hold the sender (from the project's `outreach.senders`), subject and body templates with merge fields, sales copy, media kit link, daily cap and send window; a campaign can't be activated until `outreach.postal_address` is set in the project config.
- Drafts: one per contact per company with all of its fresh jobs; the eligibility rules (do-not-contact list, EU/UK generic inboxes only, already in the campaign, emailed within `recontact_days`, ever replied) run when drafts are created and again on approval. Every email ends with a footer the template can't remove: sender, postal address, reason and a one-click unsubscribe link.
- A/B test per campaign: variant A is the template only, B adds a short paragraph from Claude, grounded in the posting and the sales copy and checked before use (no links, addresses, phone numbers, greetings or made-up numbers; otherwise the template is used alone). The variant is fixed per contact. Results per variant with the reply-rate difference and the sends still needed; a super admin ends the test.
- Call list for contacts with a business phone, with talking points and outcomes; *do not call* suppresses the number.
- Public links (no sign-in, signed with `SESSION_SECRET`): unsubscribe page and RFC 8058 one-click (`/v1/o/u/{token}`), tracked media-kit redirect (`/v1/o/m/{token}`).
- API: `/v1/outreach/campaigns` (list, create, get, update, activate, pause, drafts, results, ab-test/end), `/v1/outreach/drafts` (list, get, edit, review), `/v1/outreach/calls` (list, record). Every change is audit-logged.
- Admin app: **Outreach** with Campaigns, Approval queue and Call list.
- Database: `outreach_campaigns`, `outreach_drafts`, `outreach_calls` (migration `20261215225903_phase5_outreach`). Project config: `outreach` (senders, postal_address, recontact_days).

### Phase 5b — Hiring contact for each posting (2026-12-15)

- Every fresh posting gets a hiring contact, found in order: the person the posting names; a recruiting person or inbox on the company's own site; **Apollo** near the job (city, then state, then anywhere; verified work emails at the company's domain only); the company's general inbox or main phone. Each step tried is shown, with the reason when nothing is found (Decision 0015).
- New `enrichment` context: Apollo adapter (People API Search, People Enrichment by id; never personal emails or phones), a fake for development and tests (`ENRICHMENT_FAKE`, refused in production), and `enrichment_lookups`, the cache and ledger of credits. Reveals stop at the monthly cap (`enrichment.providers.apollo.credits_per_month`, 2,000).
- Found contacts become Lead Engine contacts (`source` posting or enrichment) under the region policy and suppression list; suppressing an email, phone or domain clears matching hiring contacts at once.
- API: `POST /v1/job-postings/{id}/hiring-contact`, `POST /v1/job-postings/hiring-contacts`, `GET /v1/enrichment/usage`; `hiringContact` on every posting and a `hiringContact` filter. Fixed: `hasContact=false` was read as true.
- Admin app: Hiring contact column with source, credits and the steps tried, *Find contact* / *Find hiring contacts*, a filter, and Apollo credits on Settings → Providers.

### Phase 5a — Directed searches and job postings (2026-12-15)

- Target sources (YAML or app), checked by the worker before they can run; sites whose terms prohibit collection are never contacted until a super admin clears them.
- Adapters: Jooble, Greenhouse, Lever and SmartRecruiters APIs; iCIMS Jibe job lists; job pages with schema.org data.
- Job postings from the last 7 days with the contact each posting publishes; new `jobs` context, API and admin pages.

### Phase 4a follow-up — Backfill (2026-12-14)
- **Backfill** on the Sites page (`GET`/`POST /v1/backfill`): brings every known site up to date without searching again. Sites with a failed crawl, no pages or pages without stored HTML are re-crawled; sites whose stored pages were never read are read; robots.txt-blocked sites and crawls in progress are left alone. Shows a preview first, refuses re-crawls while object storage is off (409), and is audit-logged. Companies fill in as the worker gets through the queue.
- Pages recorded as *skipped* (no HTML at the time) are read again once a re-crawl stores their HTML.
- CI: the config check and unit tests no longer need `DATABASE_URL` (they never connect).

### Phase 4a — Extraction, leads and compliance (2026-12-14)
- Rule-based extraction from stored pages (Decision 0012): JSON-LD and microdata, mailto/tel links, emails (including "name [at] domain [dot] com"), phones in E.164 (fax marked), US street addresses, social profiles, company name and description, open roles, staffing-agency hints. Every finding keeps its evidence, method, confidence and source pages.
- Extraction runs in the worker on `PageFetched` and emits `FindingsExtracted`; unchanged pages are not re-read. `GET /v1/sites/{id}/findings`, `POST /v1/sites/{id}/extract`, `npm run extract:pages` backfill.
- Evaluation set of 8 real page shapes in CI: fails on any false email or phone.
- Leads: companies with contact points, locations, hiring signals and people, rebuilt per site (idempotent, serialised per domain). `GET /v1/companies`, `/v1/companies/{id}`, `/v1/companies/{id}/contacts`, `/v1/contacts`, `/v1/contacts/{id}`.
- Compliance: region policy applied when companies are built (EU/UK and unknown countries keep generic inboxes only, Decision 0006); suppression list (`GET/POST /v1/suppressions`, audited) that re-flags existing contact points immediately.
- Admin app: *Extracted details* on each site with evidence and Re-extract; Companies list (filters) and detail; Settings → Suppressions.
- 305 unit (98.7% statements, 94% branches), 25 integration, 34 E2E, 58 web tests.

### CI/CD (2026-12-14)
- API CI and Frontend CI split into parallel jobs (format, lint, types, boundaries/spec/config, unit, integration, e2e + contract, Docker; web lint, types, tests, build) with cached node_modules and one required result check each.
- Manual production deploys: Railway (green-CI gate, Prisma migrations from Actions, api + worker, health check) and Vercel (green-CI gate, `/api` rewrite to Railway, smoke check).
- Semantic release, OpenAPI publishing to SwaggerHub, 15-minute production health check with incident issues, PR failure digest.
- Latest action majors (checkout v7, setup-node v7, cache v6, upload-artifact v7, github-script v9, buildx v4, build-push v7); `.nvmrc` = 24. See `docs/ci-cd.md`.

### Phase 3 — Discovery and crawling (2026-12-13)
- Search profiles from project YAML (mirrored, toggle-only in the app) or created in the app; queries × named location lists (`config/locations/us_top_100.yaml`, `us_top_5.yaml`) or custom locations.
- Search runs: planned per (query × location), resumable after restarts, freshness skip, per-provider monthly budget stop, retry + fallback (Serper → SerpApi → Brave), cost recorded per call (Decision 0011). Offline fake provider for development (`SEARCH_FAKE=true`, refused in production).
- Hit triage with explainable scores: excluded / job board or directory / duplicate / enterprise watchlist / threshold. Accepted hits emit `SearchHitAccepted`.
- Polite crawler: robots.txt first (redirects followed per RFC 9309; unreachable = do not crawl), crawl delay, one request per site at a time, home + up to 5 key pages, backoff and retries on 429/5xx/timeouts, optional remote headless Chrome for script-only pages, raw HTML in R2 by content hash with short-lived signed links. Emits `PageFetched` / `SiteBlocked`.
- Cron schedules per profile behind a master switch (off by default).
- Admin app: Searches (profiles, cost-confirmed runs, live progress, results by decision), profile form, Sites and site detail.
- `npm run search:run -- "<profile>"` CLI for gate runs (also `node dist/cli/run-search.js` in the image).
- 182 unit (98% statements, 95% branches), 17 integration, 31 E2E, 49 web tests.

### Phase 2 — Sign-in, access and projects (2026-12-11)
- Google sign-in (OIDC + PKCE, signed state cookie, opaque server-side sessions with idle and absolute expiry); every request re-checks access, so a removed admin is signed out on their next request.
- Access rules by domain or email, seeded from providers.yaml and `ADMIN_EMAIL_EXCEPTIONS` / `SUPER_ADMIN_EMAILS`; super admins manage them in the app. The last super admin can't be removed. Every change and every denied sign-in is audited.
- Projects loaded from `config/projects/*.yaml`: strict at boot, versioned with diffs, safe reload (invalid files are rejected and the previous version stays active). EU/UK must be company-data-only.
- Admin app: sign-in page, session guard, user menu, Settings (projects, providers, access, audit log).
- 124 unit tests (95% branch coverage), 21 E2E tests including the contract check, 32 web tests.

### Phase 1 — Scaffold and core (2026-12-11)
- Rebuilt on NestJS 11 + Prisma 7 + BullMQ; legacy code moved to `legacy/` (Decision 0001).
- Core modules: config (env + providers.yaml with Zod), database + transactional outbox + relay + idempotent event dispatch (Decision 0003), queue, storage (R2-ready, off locally), robots-aware polite fetch with SSRF guard (Decision 0005), LLM client, audit, logging, health, validation, typed errors.
- Empty modules + barrels for all 12 bounded contexts; dependency-cruiser boundary rules in CI.
- Dockerfile + entrypoint modeled on openclaw-pilot; docker compose (Postgres, Redis, API, worker); Railway configs.
- Admin app shell in `web/` (TanStack Router SPA, Decision 0010).
- CI: format, lint, types, boundaries, OpenAPI, config, unit (≥ 90%), integration, E2E, web, Docker build.

### Phase 0 — Documentation and contract (2026-12-11)
- CLAUDE.md, AGENTS.md, plan, standards, DDD skill, architecture decisions 0001–0009, OpenAPI contract (72 operations), config schema.
