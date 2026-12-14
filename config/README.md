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

## Onboarding a new project

1. Copy `projects/warehousejobs.yaml` to `projects/<slug>.yaml`; set `slug`, `name`, `connector: none` (or a connector adapter name).
2. Adjust `segments`, `regions`, `search_profiles`, `relevance`, `pipelines`.
3. `npm run config:check` locally, then deploy (or `POST /api/v1/projects/reload` as a super admin).

## Editor support

Add to `.vscode/settings.json`:

```json
{ "yaml.schemas": { "./config/schema/providers.schema.json": "config/providers.yaml", "./config/schema/project.schema.json": "config/projects/*.yaml", "./config/schema/location-list.schema.json": "config/locations/*.yaml" } }
```
