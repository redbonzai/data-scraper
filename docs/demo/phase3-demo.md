# Phase 3 demo: searching and crawling

What this phase delivers: search profiles (from project YAML or the app) run queries in every location through Serper, score each result, and send accepted sites to a polite crawler that reads robots.txt, fetches the home page and up to five key pages (contact, about, careers, team, locations), and keeps the HTML in Cloudflare R2.

## Before a real run (owner)

| What | Where | Why |
| --- | --- | --- |
| `SERPER_API_KEY` | `.env` (Railway variable in production) | Paid search. Without it, runs fail with a clear message. |
| R2 bucket + key (optional locally) | `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Keeps a copy of each fetched page for extraction (Phase 4) and "View HTML". |
| Crawler identity page | `crawler.user_agent` in `config/providers.yaml` | Site owners see `LeadEngineBot/1.0 (+<url>)`. Production refuses to crawl until the placeholder URL is replaced with a real page saying who you are and how to opt out. |
| `BROWSER_WS_ENDPOINT` (optional) | `.env` | Remote headless Chrome (e.g. Browserless) for sites that only render with JavaScript. Without it, those pages are stored as fetched. |

Costs at Serper's $50 pack ($0.001/credit): a search of up to 10 results costs 1 credit, 11–100 results cost 2. The **Test run (5 metros)** profile is 6 queries × 5 metros × 2 credits = 60 credits ≈ **$0.06**. The nightly **Warehouse staffing leaders** profile is 600 searches ≈ $1.20 per full run, and its 7-day freshness window skips repeats within the week. Each provider stops at `monthly_budget_usd` (50 by default).

## Walk-through

1. Start everything: `docker compose up --build` (or API + worker + `npm --prefix web run dev`), sign in.
2. **Searches**: two profiles from `config/projects/warehousejobs.yaml`. Schedules show **off** (`discovery.schedules_enabled: false`).
3. On **Test run (5 metros)** click **Run**. The confirmation shows "30 searches, up to 60 credits". Confirm.
4. **Recent runs** updates live. Open the run: searches done, results, accepted sites and cost. Filter results by decision. Each result lists why it was kept or dropped (`+warehouse, +forklift`, "job board or directory", "enterprise watchlist", "score below 0.6").
5. **Sites**: every accepted domain appears, then moves from pending → crawling → done / blocked / error. A site whose robots.txt disallows us shows **blocked** and was never fetched.
6. Open a site: robots decision and crawl delay, the pages fetched (home, contact, about, careers…), and **View HTML** for the stored copy (needs R2).
7. **New profile**: pick a location list or type custom locations (one per line), see the cost estimate update, save, run.
8. Edit `freshness_days`/queries in the YAML, **Settings → Projects → Reload**: the YAML profile updates (the app can only toggle it active/inactive).
9. When a manual run looks right, set `discovery.schedules_enabled: true` and restart the worker: the nightly profile shows **on** with its next run time (cron is UTC).

## Command line (the Phase 3 gate run)

```bash
# worker running (docker compose up, or npm run start:worker:dev)
npm run search:run -- "Test run (5 metros)"
# in production: railway run node dist/cli/run-search.js "Test run (5 metros)"
```

Prints searches, results, accepted sites and cost, then waits for the crawls and prints each site's status, robots decision and page count.

## Restart safety

Stop the worker in the middle of a run and start it again: the run continues from the next unsearched (query, location), without repeating finished searches or duplicating results. Sites that were pending or mid-crawl are queued again.
