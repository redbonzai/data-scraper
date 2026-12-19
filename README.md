# Lead Engine

Lead Engine finds businesses that are likely to buy what a website sells, gathers their public company and hiring details with a record of where each fact came from, finds the right person to talk to, and helps a person reach out to them one to one. Every website it sells for is a **project**, set up with one YAML file. The first project is **WarehouseJobs.com**, which sells job postings and advertising to employers that hire warehouse and logistics workers.

It is an internal tool: only listed Google accounts can sign in, and nothing is sent to anyone without a person approving it.

**Contents:** [Use cases](#use-cases) · [How it works](#how-it-works) · [What's built](#whats-built) · [Prerequisites](#prerequisites) · [Set up](#set-up) · [Test](#test) · [Operate](#operate) · [Codebase structure](#codebase-structure) · [Onboard a new project](#onboard-a-new-project) · [Integrate a project's website](#integrate-a-projects-website) · [Deploy](#deploy) · [Security and compliance](#security-and-compliance) · [Documentation map](#documentation-map) · [Contributing](#contributing)

---

## Use cases

| Who | Wants to | Lead Engine does |
| --- | --- | --- |
| Sales lead at a job board | Know which employers are hiring right now, near them | Reads named employers' career sites and job feeds for postings from the last 7 days and lists them by company, title and place |
| Sales lead | Reach the person who posted the job, not a generic inbox | Finds the hiring contact: the person the posting names, a recruiter on the company's own site, Apollo (verified work emails only), then the company inbox |
| Sales lead | Write to each contact personally without a day of copy and paste | Drafts one email per contact covering all of that company's fresh jobs, from your template plus an optional short paragraph Claude writes from the posting; you approve each one |
| Sales lead | Call instead of email | Keeps a call list with whom to ask for and talking points; you record how each call went |
| Owner | Know whether the personal paragraph is worth it | Runs an A/B test per campaign (template only vs template plus paragraph) and shows reply rates per variant |
| Researcher | Build a list of companies in a market | Runs saved web searches across metro areas, crawls the sites politely and extracts emails, phones, addresses and hiring signals with evidence |
| Compliance owner | Stay lawful | robots.txt always honoured, EU/UK personal data kept out, a do-not-contact list checked everywhere, an audit log of every change |
| Developer | Sell for a second website | Adds one project file; no code changes for search, crawl, leads or outreach |

---

## How it works

```
 Project file (config/projects/<slug>.yaml): market, regions, searches, target sources, outreach senders
        │
        ├─ Web searches (Serper) ──▶ search hits ──▶ crawl sites (robots.txt) ──▶ extract findings ──▶ companies + contacts
        │
        └─ Directed searches (employer career sites, Jooble API) ──▶ job postings from the last 7 days
                                                                        │
                                       hiring contact per posting ◀─────┘  (posting → company site → Apollo → company inbox)
                                                │
                     outreach campaign ──▶ drafts (eligibility checks, A/B variant, footer) ──▶ a person approves
                                                │                                               │
                                           call list (a person dials)                 send through Gmail (Task 5.5)
```

Every step that talks to the outside world runs in the **worker**, from a queue, with limits and retries. The **API** serves the admin app and never crawls. Steps hand off to each other through **domain events** written in the same database transaction as the change that caused them, so nothing is lost if a process restarts.

---

## What's built

| Phase | What you can use | Status |
| --- | --- | --- |
| 1–2 | Google sign-in for listed admins, access rules, super admins, projects loaded from YAML with version history, audit log | Done |
| 3 | Search profiles and runs (Serper), polite crawling, pages stored in R2 | Done |
| 4 | Extraction of contact details with evidence, companies and contacts, do-not-contact list, EU/UK region policy, Backfill | Done |
| 5.1–5.3 | Directed searches (target sources), job postings from the last 7 days, hiring contact per posting (Apollo) | Done |
| 5.4 | Outreach campaigns, approval queue, call list, A/B test, unsubscribe and media-kit links | Done |
| 5.5 | Sending through each sender's Gmail, replies, bounces, auto-pause; security headers and spend caps | Done (go-live checklist in plan.md) |
| 5.6 | Automatic mode (super admin, after 25 human-approved sends; off by anyone at once), daily summary email to each sender | Done |
| 5.7a | Every search resolves to warehouse jobs tied to an employer: company sites' careers pages and any job board they link to, job-board search results and directed board postings (employer found, then crawled); Apollo's job list on request at a confirmed cost; undated jobs fresh for 7 days from first sight | Done |
| 5.7b–c | Company-first screens with contacts, choosing recipients from the company list | Next |
| 5.8 | Reporting, search and exports | Planned |
| 6–10 | Sales pipelines (kanban), imports, connectors to project websites, more enrichment | Planned |

The full plan, with acceptance criteria for every task, is in [`docs/plan.md`](./docs/plan.md).

---

## Prerequisites

### To run it on your computer

| Tool | Version | Check |
| --- | --- | --- |
| Node.js | 24 (from `.nvmrc`; 22 is the minimum) | `node -v` |
| npm | 10 or newer | `npm -v` |
| Docker with Compose v2 | Docker Desktop 4.30+ or Engine 26+ | `docker compose version` |
| Git | any recent | `git --version` |
| Free ports | 3000 (API), 5173 (admin app), 5432 (Postgres), 6379 (Redis) | |

Nothing else is needed for a first run: searches and Apollo have **fake modes** that cost nothing, and object storage is off unless you configure it.

### Accounts and keys, by feature

Every key goes in `.env` locally and in Railway variables in production. YAML files only **name** the variable. Never paste a key into a file that is committed, a ticket or a chat.

| Feature | You need | Variables |
| --- | --- | --- |
| Signing in (always) | A Google Cloud OAuth client, type *Web application* ([setup](./docs/demo/phase2-demo.md)) and a random secret | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `SUPER_ADMIN_EMAILS` |
| Web searches | Serper account (or `SEARCH_FAKE=true` locally) | `SERPER_API_KEY` |
| Keeping page copies | Cloudflare R2 bucket and token (optional locally) | `S3_*` |
| Job feeds | Jooble API key | `JOOBLE_API_KEY` |
| Hiring contacts | Apollo **Basic** plan API key (or `ENRICHMENT_FAKE=true` locally) | `APOLLO_API_KEY` |
| Personal paragraph in outreach | Anthropic API key and a model name | `ANTHROPIC_API_KEY`, `EXTRACTION_MODEL` |
| Sending email | Google Workspace user mailboxes for the senders; the Gmail redirect URI and the `gmail.send` + `gmail.readonly` scopes on the Google OAuth client; SPF, DKIM and DMARC on the sending domain (or `GMAIL_FAKE=true` locally) | `TOKEN_ENCRYPTION_KEY`; `outreach.gmail.enabled` in providers.yaml |
| Production | Railway (API, worker, Postgres, Redis), Vercel (admin app), GitHub Actions secrets ([list](./docs/ci-cd.md)) | see [Deploy](#deploy) |

`.env.example` lists and explains every variable.

---

## Set up

### Option A: everything in Docker (quickest)

```bash
git clone git@github.com:redbonzai/data-scraper.git && cd data-scraper
cp .env.example .env              # then fill the sign-in variables (see below)
docker compose up --build         # Postgres + Redis → API (applies migrations) → worker
curl localhost:3000/api/health    # {"status":"ok",...}
npm --prefix web install && npm run web:dev    # admin app on http://localhost:5173
```

### Option B: API and worker on your machine (for development)

```bash
docker compose up -d postgres redis   # databases only (also creates the lead_engine_test database)
cp .env.example .env
npm install                           # also generates the Prisma client
npm run db:migrate:dev                # applies migrations to the dev database
npm run start:dev                     # API on :3000, reloads on change
npm run start:worker:dev              # worker in a second terminal: queues, crawls, events
npm run web:install && npm run web:dev    # admin app on :5173 (proxies /api to :3000)
```

### First sign-in

1. Create the Google OAuth client and add the redirect URI `http://localhost:5173/api/v1/auth/google/callback`.
2. In `.env` set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET` (`openssl rand -base64 48`) and `SUPER_ADMIN_EMAILS=<your Google email>`. Restart the API.
3. Open http://localhost:5173 and sign in. Accounts on the domains in `config/providers.yaml` (`auth.allowed_domains`) and in `ADMIN_EMAIL_EXCEPTIONS` can sign in; super admins can add more in **Settings → Access**.

### Free, offline mode for development

Set `SEARCH_FAKE=true`, `ENRICHMENT_FAKE=true` and `GMAIL_FAKE=true` in `.env`. Searches, Apollo and Gmail then answer with made-up data, spend nothing and send nothing. All three are refused in production. Leave `ANTHROPIC_API_KEY` empty and outreach drafts use your template alone.

---

## Test

```bash
docker compose up -d postgres redis      # integration and end-to-end tests need them

npm run format:check && npm run lint && npm run type-check
npm run test:cov                         # unit tests; fails under 90% coverage
npm run test:integration                 # real Postgres + Redis (uses TEST_DATABASE_URL)
npm run test:e2e                         # HTTP tests through the whole app, including the API contract
npm run depcruise                        # bounded-context boundaries
npm run api:validate && npm run config:check

npm --prefix web run lint && npm --prefix web run type-check && npm --prefix web test
npm run build && npm run web:build
```

What each layer covers, and the rules for writing tests, are in [`docs/agent/standards/testing/`](./docs/agent/standards/testing/). No test ever calls a paid service: fakes are forced in every test run. CI runs all of the above on every pull request ([`docs/ci-cd.md`](./docs/ci-cd.md)).

---

## Operate

### The admin app

| Screen | Use it to |
| --- | --- |
| **Dashboard** | System status: database, Redis and object storage |
| **Searches** | Create search profiles (queries × locations), run them, follow a run's progress and cost |
| **Sites** | See every crawled site, its pages and extracted details; **Backfill** brings known sites up to date without searching again |
| **Companies** | Browse companies with their contact points, locations and hiring signals; every value shows its evidence |
| **Directed searches** | Turn target sources on or off, run them, and (super admins) record a terms decision for a restricted site |
| **Job postings** | Fresh postings with their hiring contact; *Find hiring contacts* looks up any that are missing |
| **Outreach** | Campaigns (with sent, replied, bounced and unsubscribed counts), the approval queue (approve, edit, reject, bulk approve; sent emails with replies and bounces), the call list, A/B results, and the switch to automatic mode (super admin; any admin switches back) |
| **Settings** | Access rules, projects (with **Reload**), providers (which are on, which keys are set, Apollo credits), do-not-contact list, **Mailboxes** (connect, test, disconnect each sender), audit log |

Step-by-step walkthroughs for every feature are in [`docs/demo/`](./docs/demo/).

### Background work

The worker runs these queues (in Redis, prefixed by `QUEUE_PREFIX`). Each job retries with backoff and records its last error.

| Queue | Work |
| --- | --- |
| `search-runs` | One web search run, query by query, stopping at the run's budget |
| `site-crawls` | One site per job, one request at a time per domain, robots.txt first |
| `directed-searches` | One target source per job, at most `max_pages_per_directed_run` pages |
| `hiring-contacts` | One posting's hiring-contact lookup (Apollo calls are cached and capped per month) |
| `company-jobs` | One crawled site's jobs (careers page, its job pages, any job board it links to), or one job-board search result's (each job tied to its employer); robots.txt and pacing through the crawler's fetcher |
| `extraction-backfill` | Re-reads stored pages |
| `outreach-drafts` | Creates a campaign's drafts and call list (one job per request); every 30 minutes, one job per campaign in automatic mode |
| `outreach-send` | A tick every minute picks what may be sent now; one job per draft sends it through Gmail; a tick every 15 minutes sends each sender's daily summary once, after 17:00 |
| `outreach-sync` | A tick every few minutes; one job per mailbox reads replies and bounces |
| `domain-events` | Hands work from one context to the next (filled from the outbox table) |

Schedules (cron in a search profile or target source) only run when `discovery.schedules_enabled` is `true` in `config/providers.yaml`, because they spend credits unattended.

### Changing configuration

1. Edit `config/providers.yaml` (global) or `config/projects/<slug>.yaml` (one project).
2. Run `npm run config:check`. It validates every file with the same rules the app uses.
3. Deploy, or as a super admin press **Settings → Projects → Reload**. A project file that fails validation on reload is rejected and the previous version stays active; every version is kept with a diff.

An invalid `providers.yaml` stops the app from starting. That is deliberate: Lead Engine never runs on a guess.

### Costs and limits

| Spend | Limit | Where to see it |
| --- | --- | --- |
| Serper searches | `discovery.max_queries_per_run`; the profile shows searches and credits before you run it | Searches → each run's cost |
| Apollo credits | `enrichment.providers.apollo.credits_per_month` (2,000) and 2 reveals per posting | Settings → Providers → Apollo credits |
| Jooble | Requests per day and per run (`job_feeds.jooble`) | Directed searches |
| Claude | `llm_extraction.monthly_budget_usd`, checked before every call (estimated from the model prices in providers.yaml; every call is recorded in `llm_usage`). Over budget, drafts use the template alone | `llm_usage` table; Anthropic console |
| Email | `outreach.gmail`: per-mailbox daily cap (400) and one email a minute per mailbox; each campaign's own daily cap | Outreach → Campaigns |

### Health and monitoring

- `GET /api/health` checks the database, Redis and object storage. Railway restarts a service that fails it.
- The **Production Health** workflow checks the API, the app and the app's `/api` rewrite every 15 minutes and opens one GitHub issue per incident.
- Logs are JSON (pino) with a request id. Set `LOG_LEVEL=debug` to see more.

### Common problems

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Sign-in says "isn't configured" | `GOOGLE_CLIENT_ID`/`SECRET` empty | Fill them in `.env`, restart the API |
| Sign-in says "isn't on the access list" | Email not allowed | Add it in Settings → Access (super admin) or to `ADMIN_EMAIL_EXCEPTIONS` |
| Nothing happens after starting a run | Worker not running | `npm run start:worker:dev` or check the `worker` container |
| API won't start: config error | A YAML file is invalid | `npm run config:check` shows the field and the reason |
| Admin app shows "Cannot GET /api/…" | API not on :3000 | Start the API; the Vite proxy expects port 3000 |
| Crawls refused in production | `crawler.user_agent` still points at the placeholder | Set it to your public bot page |
| Campaign won't activate | `outreach.postal_address` empty | Add the postal address to the project file and reload |
| Approved emails aren't going out | Sending off, mailbox not connected, outside the send window, or a daily cap reached | Settings → Mailboxes says which; check `outreach.gmail.enabled` and the campaign's days and hours (project time zone) |
| Mailbox shows *Connect again* | Google no longer accepts the permission (password change, revoked, or `TOKEN_ENCRYPTION_KEY` changed) | The mailbox owner connects it again |
| Campaign paused by itself | Bounces over 5%, or a spam complaint was recorded | Read the reason on the campaign; fix the list before activating again |
| Integration tests fail to connect | Postgres or Redis not running | `docker compose up -d postgres redis` |

---

## Codebase structure

```
.
├── src/                          API and worker: one codebase, two entry points
│   ├── main.ts                   API entry (HTTP)           → app.module.ts
│   ├── worker.ts                 Worker entry (queues)      → worker.module.ts
│   ├── domain-modules.ts         Which contexts each process loads
│   ├── core/                     Technical building blocks shared by everyone, no business rules
│   │   ├── auth/                 Google sign-in, sessions, the global guard, @Public / @SuperAdmin
│   │   ├── config/               Env (Zod) and YAML loading; invalid config stops startup
│   │   ├── database/             Prisma, transactions, outbox + relay, @OnDomainEvent
│   │   ├── fetch/                Polite HTTP client: robots.txt, per-host limits, SSRF guard, size caps
│   │   ├── queue/ storage/ llm/  BullMQ, S3/R2, the Claude client
│   │   └── audit/ error/ validation/ logging/ health/ types.ts
│   ├── domains/                  One folder per bounded context (see the table below)
│   ├── cli/                      Command-line tools (run a search, re-read pages)
│   └── generated/prisma/         Generated Prisma client (never edited)
├── prisma/                       schema.prisma + migrations
├── config/                       providers.yaml, projects/<slug>.yaml, locations/, generated JSON schemas
├── web/                          Admin app: React 19, TanStack Router + Query, Tailwind, Vite
│   └── src/routes/<screen>/      One folder per screen, tests next to the code
├── test/                         unit/ (mirrors src/), integration/, e2e/, helpers/
├── docs/                         plan, API contract, decisions, standards, demos, CI/CD
├── docker-compose.yml, Dockerfile, railway*.json, web/vercel.json
├── CLAUDE.md                     The rules (for people and AI agents)
└── AGENTS.md                     How work is planned, built, tested and reviewed
```

### Bounded contexts

Each context owns its tables and rules. Others talk to it only through its `index.ts` (barrel) or through domain events; `npm run depcruise` fails the build otherwise.

| Context | Owns | Built |
| --- | --- | --- |
| `admin-access` | Access rules, admin users | Yes |
| `projects` | Project config, versions, regions | Yes |
| `discovery` | Search profiles and runs, target sources, directed runs | Yes |
| `crawling` | Sites and pages, robots decisions | Yes |
| `extraction` | Findings with evidence and confidence | Yes |
| `leads` | Companies, contacts, contact points, hiring signals | Yes |
| `jobs` | Job postings and their hiring contact | Yes |
| `compliance` | Do-not-contact list, region policy | Yes |
| `enrichment` | Apollo lookups, credit ledger and cache | Yes |
| `outreach` | Campaigns, drafts, call list, A/B results, public links | Yes (sending in 5.5) |
| `pipeline`, `reporting`, `data-exchange`, `connectors` | Kanban pipelines, dashboards, imports/exports, project-site sync | Placeholders |

Inside a context:

```
src/domains/<context>/
├── index.ts                 public surface only
├── <context>.module.ts      Nest module (and <Context>WorkerModule for queue processors)
├── <context>.tokens.ts      DI tokens for repositories and ports
├── controllers/             thin: validate input → call one service → return
├── dto/                     request validation (class-validator)
├── services/                application logic, audit, events, queue processors
├── domain/                  pure TypeScript rules, no framework, easiest to test
├── repositories/            abstract repository classes (the port)
├── infrastructure/          Prisma implementations: the only place that touches the database
└── adapters/                outside services (Serper, Apollo, Jooble…) behind a port, each with a fake
```

### Following one request

`POST /api/v1/outreach/campaigns/{id}/drafts` → global guard checks the session, the CSRF header and the rate limit → `ValidationPipe` checks the DTO → `CampaignsController` calls `DraftsService.generate` → the service reads postings through the `jobs` barrel, checks `compliance`, applies the pure rules in `outreach/domain/`, writes through `OutreachRepository` (Prisma), and records an audit entry → typed errors become `{ error: { code, message } }` responses.

### Where new code goes

| You're adding | Put it in |
| --- | --- |
| A business rule | `domains/<context>/domain/` as a pure function, with unit tests |
| An endpoint | `docs/api/openapi.yaml` first, then a DTO, controller and service |
| A new outside service | A port in the context, an adapter in `adapters/`, a fake for tests and local use |
| Work that calls the internet or takes long | A queue processor in the worker, never in an HTTP request |
| Something two contexts need | Exported from the owning context's barrel; truly shared types go in `core/types.ts` |
| A screen | `web/src/routes/<screen>/` with a `.test.tsx` next to it |

---

## Onboard a new project

A project is one website Lead Engine sells for. Onboarding needs no code: one YAML file, a check, and a reload. Budget about an hour for the file and a day of watching the first runs.

### 1. Decide the basics

Write down, before touching any file:

- **Who buys** (segments, e.g. `smb_employer`, `staffing_agency`) and **where** (countries or regions).
- **How to find them:** web search queries and locations, and/or named employers and job boards to read directly.
- **Who to contact** at each company (job titles, most wanted first).
- **Who sends outreach** (mailboxes on the project's own domain) and the project's **postal address**.
- **Your sales stages** (e.g. New lead → Contacted → Proposal sent → Won / Lost).

### 2. Create the project file

```bash
cp config/projects/warehousejobs.yaml config/projects/<slug>.yaml
```

Edit it section by section. Every field is checked by the schema; editors show hints if you add the JSON schemas ([`config/README.md`](./config/README.md#editor-support)).

| Section | Set | Notes |
| --- | --- | --- |
| `project` | `slug` (2–40 lowercase letters, digits, dashes), `name`, `enabled`, `connector: none` | Use `none` until a website connector exists ([below](#integrate-a-projects-website)) |
| `segments` | At least one segment name | Used to tag companies |
| `regions` | Each region's code, on/off, and `personal_data` | EU and UK must stay `generic_inboxes_only` (Decision 0006); the check refuses anything else |
| `search_profiles` | Queries, a location list (`us_top_100`, `us_top_5`, or explicit places), excluded domains, schedule | Start with one small profile and `schedule: null` |
| `relevance` | Positive and negative keywords, `min_score` | Decides which search hits get crawled |
| `directed_searches` + `target_sources` | Time zone, max age, title keywords and excludes; each source's URL, company and adapter | Leave `adapter` out to let the worker work it out; new sources start `unreviewed` |
| `hiring_contacts.titles` | Who to look for, most wanted first | Only used when a posting names nobody |
| `outreach` | `senders` (email + display name), `postal_address`, `recontact_days` | Campaigns can't be activated without the postal address |
| `pipelines` | Name, card type, stages, won and lost stages, custom fields | Stage names must be unique |
| `exports` | Google Sheets on/off | |

Rules that keep you out of trouble:

- **No secrets in the file.** Anything secret is named with an `*_env` key and set in `.env` / Railway.
- **Only list sources you may read.** Mark a site whose terms forbid automated collection as `terms: { status: restricted, … }`. It is never contacted until a super admin records a basis for clearing it.
- **Keep it small at first:** one search profile, two or three target sources, schedules off.

### 3. Check it

```bash
npm run config:check          # every file, same rules as the app; prints the field and reason on failure
```

### 4. Load it

- **Locally:** restart the API (or press **Settings → Projects → Reload** as a super admin).
- **Production:** merge the change and deploy, or reload as a super admin. The previous version stays active if the new one is invalid, and every version is kept with a diff.

### 5. Give people access

If the project's team signs in with another Google domain, add it to `auth.allowed_domains` in `config/providers.yaml`, or add individual emails in **Settings → Access**.

### 6. Smoke test, in this order

1. **Settings → Projects → \<your project\>**: regions and the active version look right.
2. **Searches**: run your small profile once (try `SEARCH_FAKE=true` locally first). Check the hits, the crawled sites and the companies.
3. **Directed searches**: run each source once; check **Job postings** shows only the last 7 days and only relevant titles. Tune `title_keywords` / `title_excludes`.
4. **Job postings → Find hiring contacts**: check the contacts and the Apollo credits spent.
5. **Outreach**: create a campaign from the project's sender, activate it, create drafts, read a few in the approval queue, open an unsubscribe link in a private window.
6. Only then: turn on schedules (`discovery.schedules_enabled`) and raise limits.

### Onboarding checklist

- [ ] `config/projects/<slug>.yaml` passes `npm run config:check`
- [ ] EU/UK set to `generic_inboxes_only`; regions you don't sell in are `enabled: false`
- [ ] Restricted sources marked `restricted`, with the terms URL
- [ ] Outreach senders are real mailboxes on the project's domain; postal address filled in
- [ ] Team members can sign in
- [ ] One manual search run and one directed run reviewed
- [ ] A test campaign's drafts reviewed, unsubscribe link tested
- [ ] Schedules left off until the manual runs look right

---

## Integrate a project's website

Today a project needs no integration with its website: Lead Engine finds and contacts businesses on its own, and people follow up by hand.

Deeper integration comes through a **connector** (Phase 9), the only place that knows a website's own terms:

- **What it will do:** link a Lead Engine company to the account it becomes on the website, issue checkout links for the website's products, and report paid orders and subscriptions back to the sales pipeline.
- **How it's wired:** `project.connector: <adapter-name>` and `project.connector_config` naming the environment variables for the website's API base URL, a service key and a webhook secret (see `warehousejobs.yaml`).
- **What the website provides:** an HTTPS API with an endpoint per action above, authenticated by a service key, and signed webhooks (HMAC-SHA256) for orders and subscription changes. Keys and webhook secrets are stored hashed and compared in constant time.
- **The rule:** website types never leave `src/domains/connectors/adapters/<site>/`; the rest of Lead Engine speaks only in its own terms (Account, Product, Sale).

Until a connector exists, use `connector: none`.

---

## Deploy

Production only; there is no staging (Decision 0009). Deploys are started by hand from GitHub Actions after CI is green.

| Service | Platform | Config |
| --- | --- | --- |
| API | Railway (Dockerfile) | `railway.json` |
| Worker | Railway (same image, `node dist/worker.js`) | `railway.worker.json` |
| Postgres 16, Redis 7 | Railway | `DATABASE_URL`, `REDIS_URL` |
| Admin app | Vercel (`web/`, rewrites `/api/*` to the Railway API) | `web/vercel.json` |
| Page copies | Cloudflare R2 | `S3_*` |

1. **Actions → Deploy API (Railway)**: checks CI, applies migrations, deploys the API and/or worker, waits for `/api/health`.
2. **Actions → Deploy Admin App (Vercel)**: deploys `web/` and checks the `/api` rewrite.

One-time setup, every secret and the branch rules are in [`docs/ci-cd.md`](./docs/ci-cd.md). Paid services are only created after the owner has seen what will be created and said yes.

---

## Security and compliance

- **Sign-in:** Google only, listed accounts only, checked again on every request; sessions are random tokens stored hashed, in `HttpOnly`, `SameSite=Lax` cookies (`Secure` in production).
- **Every route is private by default.** Public routes (health, sign-in, unsubscribe and media-kit links) are marked `@Public()` with a reason; public links are signed.
- **Changes need the `X-Requested-With: lead-engine` header** (CSRF protection), and every change is written to the audit log.
- **Rate limits:** 120 requests a minute per client, 10 a minute on sign-in.
- **Input:** every request body and query is validated; every config file is validated; errors never show internals.
- **Collection:** robots.txt always, one request at a time per site, a named bot, no logins, no CAPTCHAs, no LinkedIn pages; restricted sites are never read until cleared.
- **People's data:** EU/UK personal data kept out; a do-not-contact list checked before drafting, approving and sending; one-click unsubscribe; every value keeps its source.
- **Outreach:** one-to-one, approved by a person (or, for a campaign a super admin switched to automatic after 25 human-approved sends, by the system under the same rules — Decision 0017), with sender, postal address, reason and one-click unsubscribe in every email (Decision 0013); sent from each sender's own mailbox with only send and read-only access, tokens encrypted (Decision 0016). Opted-in lists only in Mailchimp (Decision 0007).
- **Headers:** the API and the admin app send a Content-Security-Policy, frame denial, `nosniff`, a strict referrer policy and HSTS.

The full rules are in [`CLAUDE.md`](./CLAUDE.md) and [`docs/agent/standards/common/security.md`](./docs/agent/standards/common/security.md). Report a security problem privately to the owner, not in a public issue.

---

## Documentation map

| Need | Read |
| --- | --- |
| The rules | [`CLAUDE.md`](./CLAUDE.md) |
| How work is done (agents and people) | [`AGENTS.md`](./AGENTS.md) |
| What's next, and what "done" means for each task | [`docs/plan.md`](./docs/plan.md) |
| Every endpoint | [`docs/api/openapi.yaml`](./docs/api/openapi.yaml) |
| Why things are the way they are | [`docs/architecture-decisions/`](./docs/architecture-decisions/) |
| Contexts, events and vocabulary | [`docs/agent/analysis/domain-design.md`](./docs/agent/analysis/domain-design.md) |
| Coding, security, scalability and usability standards | [`docs/agent/standards/`](./docs/agent/standards/README.md) |
| Config reference | [`config/README.md`](./config/README.md) |
| CI/CD, deploys and secrets | [`docs/ci-cd.md`](./docs/ci-cd.md) |
| Walkthroughs | [`docs/demo/`](./docs/demo/) |
| Release history | [`CHANGELOG.md`](./CHANGELOG.md) |

`legacy/` holds the code before the rebuild, for reference only; nothing imports it.

---

## Contributing

1. Branch from `main` (`feat/…`, `fix/…`).
2. Read the task in `docs/plan.md`. Change the API contract before the code; add a decision record for a design choice others will ask about.
3. Write the code and its tests; run the [test commands](#test). Every check must pass; none may be skipped.
4. Commit with [Conventional Commits](https://www.conventionalcommits.org/) (`feat(5.4): …`, `fix(crawling): …`). Releases and `CHANGELOG.md` are generated from them.
5. Open a pull request with a list of what it delivers. `main` requires **API CI result** and **Frontend CI result** to pass.
