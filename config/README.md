# Configuration

| File | Scope | Loaded by |
| ---- | ----- | --------- |
| `providers.yaml` | Global: search, LLM, enrichment, outreach, Google, auth, crawler | `src/core/config` at startup |
| `projects/<slug>.yaml` | One onboarded site | `projects` context at startup and on `POST /api/v1/projects/reload` |
| `locations/<name>.yaml` | Named search location lists (`us_top_100`, `us_top_5`), Serper/Google format | `src/core/config` at startup |
| `schema/*.schema.json` | JSON Schema for editors (generated from the Zod schemas in `src/core/config/schemas`) | editors, CI |

## Rules

- **No secrets.** Keys ending in `_env` name an environment variable; the value lives in `.env` / Railway variables.
- **Fail closed.** An invalid `providers.yaml` stops startup. An invalid project file stops startup on boot; on reload it is rejected and the previous version stays active.
- `crawler.respect_robots_txt` must be `true` (Decision 0005).
- `outreach.mailchimp.opted_in_only` must be `true` (Decision 0007).
- `discovery.schedules_enabled` turns cron schedules on for every search profile (off by default; schedules spend credits unattended).
- `crawler.user_agent` must point at a real page about the bot before crawling in production.

## Search profiles

`search_profiles` in a project file are mirrored into the database on startup and reload. The app can switch them active/inactive; every other change is made in the file. Profiles created in the app are fully editable there.

```yaml
search_profiles:
  - name: Warehouse staffing leaders
    queries: ["warehouse staffing manager", "forklift operator jobs"]
    locations: { source: metro_list, list: us_top_100 }   # or { source: explicit, values: ["Houston, Texas, United States"] }
    exclude_domains: [indeed.com]
    schedule: "0 3 * * *"        # cron in UTC; null = on demand
    max_results_per_query: 30     # 11-100 costs 2 credits per search on Serper
    freshness_days: 7             # skip a (query, location) searched within 7 days; 0 = always search
```

Results are scored with `relevance.keywords_positive` / `keywords_negative` and kept when the score reaches `relevance.min_score`; `enterprise_watchlist` domains are always kept.

## Directed searches

`target_sources` are the employers and job boards read directly (Decision 0014). Like search profiles they are mirrored into the database; the app can only switch them on or off and, for super admins, record a terms decision. Sites can also be added in the app (*Directed searches → Add site*), where the worker finds out how to read them.

```yaml
directed_searches:
  timezone: America/Chicago
  max_age_days: 7                 # calendar days, today included
  title_keywords: [warehouse, forklift, order picker]   # the job title must name one of these
  title_excludes: [pharmacist, sales]                   # and none of these
target_sources:
  - name: UPS
    kind: employer                # employer | job_board
    url: https://www.jobs-ups.com/us/en
    company: { name: UPS, domain: ups.com }
    adapter: { type: job_pages, sitemaps: ["https://www.jobs-ups.com/us/en/sitemap_index.xml"], url_contains: "/job/" }   # omit to auto-detect
    countries: [US]               # default
    locations: []                 # states or cities; empty = everywhere in `countries`
    schedule: "0 11 * * *"        # cron in UTC; needs discovery.schedules_enabled
    terms: { status: unreviewed, url: null, note: null }   # restricted = never read until cleared in the app
```

Limits live in `providers.yaml`: `discovery.max_pages_per_directed_run` and `job_feeds.jooble` (requests per day and per run).

`hiring_contacts.titles` (per project) lists who to look for at an employer when a posting names no contact, most wanted first. Apollo settings live in `providers.yaml`: `enrichment.providers.apollo` (on/off, key variable `APOLLO_API_KEY`, `credits_per_month` cap) and `enrichment.hiring_contacts` (`cache_days`, `max_reveals_per_posting`). Set `ENRICHMENT_FAKE=true` locally to use a fake Apollo that spends nothing. `enrichment.credit_prices` holds what each paid Apollo action costs (as Apollo publishes it); the admin app shows that cost, and the month's balance, before any spend an admin starts, and the server refuses a spend that wasn't confirmed at the current price (Decision 0018).

`crawler.company_jobs` (Task 5.7a) controls reading each crawled company's jobs after its crawl, and the jobs on job-board search results: `enabled`, `max_job_pages` (job pages opened on the company's own site per read), `max_boards` (job boards on other sites read per company — any board its careers links point at), `max_board_requests` (result pages per board) and `concurrency`. Boards that draw their jobs with JavaScript are read only when a headless browser is configured (`BROWSER_WS_ENDPOINT`, `crawler.render_js`); otherwise the company's read says so. Only jobs whose title passes the project's `directed_searches.title_keywords` / `title_excludes` are kept; all of them, fresh or not.

## Outreach

`outreach` (per project, Task 5.4, Decision 0013) lists who may send and what every email must carry:

```yaml
outreach:
  senders:                          # mailboxes on the project's own domain; campaigns pick one
    - { email: bstaley@warehousejobs.com, name: "Brian Staley, CEO" }
  postal_address: "…"               # required before any campaign can be activated (in every email's footer)
  recontact_days: 30                # don't email the same address again within this many days (7–365)
  timezone: America/Chicago         # campaign send windows and daily caps
```

Sending itself is set in `providers.yaml` (Task 5.5, Decision 0016):

```yaml
outreach:
  gmail:
    enabled: false                  # nothing is sent until true
    per_mailbox_daily_cap: 400      # Google allows 2,000/day per Workspace user
    min_seconds_between_sends: 60   # one email a minute per mailbox
    sync_every_minutes: 5           # replies and bounces
    bounce_pause_rate: 0.05         # pause a campaign over 5% bounces …
    bounce_pause_min_sent: 20       # … once it has sent at least 20
    daily_summary_hour: 17          # local hour after which each sender gets the day's summary (only on days with activity)
  automatic:                        # Task 5.6, Decision 0017
    min_approved_sends: 25          # emails a person approved and sent before a super admin can switch a campaign to automatic
    draft_every_minutes: 30         # how often automatic campaigns draft new fresh postings
```

Each sender connects their mailbox in Settings → Mailboxes (needs `TOKEN_ENCRYPTION_KEY` and the Gmail redirect URI and scopes on the Google OAuth client; `GMAIL_FAKE=true` locally).

The Claude paragraph for A/B variant B uses `llm_extraction` in `providers.yaml` (`ANTHROPIC_API_KEY`, `EXTRACTION_MODEL`); without them the template is sent alone. `outreach.mailchimp` in `providers.yaml` stays opted-in only (Decision 0007).

## Onboarding a new project

The full walkthrough, with a section-by-section table and a checklist, is in the [README](../README.md#onboard-a-new-project). In short:

1. Copy `projects/warehousejobs.yaml` to `projects/<slug>.yaml`; set `slug`, `name`, `connector: none` (or a connector adapter name).
2. Adjust `segments`, `regions`, `search_profiles`, `relevance`, `directed_searches`, `target_sources`, `hiring_contacts`, `outreach`, `pipelines`.
3. `npm run config:check` locally, then deploy (or press **Settings → Projects → Reload** as a super admin).

After changing a Zod schema, regenerate the editor schemas with `npm run config:schema`.

## Editor support

Add to `.vscode/settings.json`:

```json
{ "yaml.schemas": { "./config/schema/providers.schema.json": "config/providers.yaml", "./config/schema/project.schema.json": "config/projects/*.yaml", "./config/schema/location-list.schema.json": "config/locations/*.yaml" } }
```
