# Decision 0011: Planned, resumable search runs with a budget stop

**Status:** Accepted · **Date:** 2026-12-13

## Context

A search profile multiplies queries by locations (6 queries × 100 metros = 600 paid searches). Runs take minutes, workers restart, providers rate-limit, and nobody watches a nightly run.

## Decision

- Starting a run writes one `search_executions` row per (query × location) in the same transaction as the run. The worker works through the pending rows; each finished call is saved together with its hits and their `SearchHitAccepted` outbox events. A restarted worker resumes the remaining rows, and the run id is the BullMQ job id, so a run is never executed twice in parallel. Worker start re-queues runs left queued or running.
- A (query, location) searched successfully within the profile's `freshness_days` is skipped, not paid for again.
- Before each call the provider's spend this calendar month (UTC) is checked against `monthly_budget_usd`; at the limit the run stops as `stopped_budget`. Cost is recorded per call from the provider's billed credits × `cost_per_credit_usd`.
- Transient provider errors are retried once, then the next configured fallback is tried. Three consecutive failed searches end the run as `failed`.
- Profiles in project YAML are mirrored into the database; the app may only toggle `active` on them. Profiles created in the app are fully editable.
- Cron schedules exist per profile but only fire when `discovery.schedules_enabled` is true in providers.yaml (off by default), so nothing spends credits unattended until an admin has reviewed a manual run.
- Hits are scored from where the project's relevance keywords appear (title, snippet, URL) and triaged in a fixed order: unusable → excluded by profile → job board/directory → duplicate in this run → enterprise watchlist → score threshold. Only accepted hits are crawled.

## Consequences

Interrupted runs lose at most the one in-flight call (which may be paid twice). Budget is enforced per provider per month across all projects. Scoring is explainable (each hit stores its reasons) and tunable in YAML.

## Alternatives rejected

One job per search call (harder to cap, report and stop as a unit); trusting the provider dashboard for spend (no automatic stop); an LLM to judge every search result (cost per hit, and the crawl + extraction in Phase 4 already filter further).
