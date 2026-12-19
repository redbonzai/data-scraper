# Scalability assessment — progress

Resume a new session with: *"Continue the scalability assessment. Read `docs/agent/analysis/scalability/progress.md` and run the next phase."*

This is an **assessment, not a refactor**. Do not change `src/`, `web/`, `test/`, `prisma/`, `config/` or CI files. Write only under `docs/agent/analysis/scalability/` (and, in Phase 0, the standards listed in the prompt). The owner manages git.

## Prompt

The assessment prompt was pasted into the orchestrator session on 2026-12-19. It is not stored as a separate file in the repo. Standards written in Phase 0 are the durable form of §2 and §3:

- [`docs/agent/standards/common/solid.md`](../../standards/common/solid.md)
- [`docs/agent/standards/common/modules.md`](../../standards/common/modules.md)
- [`docs/agent/standards/common/anti-patterns.md`](../../standards/common/anti-patterns.md) — Central config god-schema
- [`docs/agent/standards/common/scalability.md`](../../standards/common/scalability.md)

## Load numbers

| Metric | Now | Plan for |
| --- | --- | --- |
| Leads per week | 500–1,000 | 10× (10,000) |
| Onboarded projects | 1 (warehousejobs) | 10+ (one YAML each) |
| Regions | US, Americas, EU/UK (generic inboxes only) | same |
| Environments | local, CI, production (Railway/Vercel) | same |

## Phases

| Phase | Status | Report |
| --- | --- | --- |
| 0 — Standards | Done (2026-12-19) | this file + the standards above |
| 1 — Discovery | Done (2026-12-19) | [phase-1-discovery.md](./phase-1-discovery.md) |
| 2 — Design conformance | Done (2026-12-19) | [phase-2-design.md](./phase-2-design.md) |
| 3 — Scalability bottlenecks | Done (2026-12-19) | [phase-3-scalability.md](./phase-3-scalability.md) |
| 4 — Debuggability & maintenance | Done (2026-12-19) | [phase-4-debug-maintenance.md](./phase-4-debug-maintenance.md) |
| 5 — Verification | Not started | updates `Verified` on phases 2–4 |
| 6 — Recommendations | Not started | [phase-6-recommendations.md](./phase-6-recommendations.md) |

Raw agent notes go in [`raw/`](./raw/).

## Open questions

1. **Phase 4 auth/security depth.** Owner said yes on 2026-12-19 to run Phase 4. A5 auth pass may read auth/security code in depth; never print secrets.
2. **`domain-design.md` layout.** The target shape adds `src/domains/<context>/config/`. That folder is not in the current per-context layout. Phase 6 should propose the doc change; Phase 0 did not edit `domain-design.md`.
3. **Single-letter names.** The owner's kickoff asked to flag single-letter variables. Phase 0 recorded that under function-level SRP in `solid.md`. Later phases should cite instances with file and line.
4. **Finding IDs vs existing god files.** Several services already exceed 250 lines (`company-jobs.service.ts` and others). Phase 2 must confirm harm, not treat line count as an automatic failure.
5. **Config ownership after the split.** Runtime readers: `relevance` and `segments` → discovery; `directed_searches` → discovery and jobs; `enterprise_watchlist` → discovery and leads; `hiring_contacts` → jobs. The anti-pattern table’s assignment of `relevance` to extraction does not match the code.
6. **Region settings vs counsel lock.** Keep `regions` on the Project aggregate and move only the EU/UK rule to compliance?

## Next phase

**Phase 5 — Verification.** Not started. Wait for the owner to say go.

Re-open every High/Critical finding from phases 2–4 at the cited file and line. Confirm or reject. Update `Verified` on those findings.

Phase 3 leftovers still for Phase 5: replica counts; Prisma 5s outbox timeout; send-tick pacing under Gmail delay; stuck `sending`; `EXPLAIN` on fresh-job lists; failed BullMQ `jobId` reuse.

Phase 4 leftovers for Phase 5: live pino-http OAuth callback log (serializer source says query `code` is copied); Prisma 7 runtime vs CLI reachability of `effect` GHSA-7589-6fvf-x4pw; public vs private health surface; Node `engines` floor; Nest 12 / Prisma 8 / BullMQ 6 scope.

Calibration file every agent reads first: `src/domains/projects/domain/project-config.schema.ts`.

## Reports

- Phase 0 standards: listed above
- [Phase 1 discovery](./phase-1-discovery.md)
- [Phase 2 design](./phase-2-design.md)
- [Phase 3 scalability](./phase-3-scalability.md)
- [Phase 4 debuggability & maintenance](./phase-4-debug-maintenance.md)
- Phase 5–6 reports: not written yet
- Raw notes: [`raw/`](./raw/)
