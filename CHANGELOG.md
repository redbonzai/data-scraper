# Changelog

## Unreleased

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
