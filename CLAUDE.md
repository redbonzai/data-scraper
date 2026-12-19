# Lead Engine Engineering Constitution

## Purpose

This document defines the **authoritative architectural and operational rules** for AI agents and humans working on Lead Engine.

This file is a **constitution**, not a workflow. It defines **what is allowed**, **what is forbidden**, and **how authority is structured**. Orchestration (which agent does what, handoffs) lives in [`AGENTS.md`](./AGENTS.md).

---

## Repository Intent

Lead Engine is a **reusable lead-finding, outreach and sales-pipeline service**. It searches the web and named job sources for businesses that match a project's target market, crawls their sites politely, extracts company and contact data with provenance, finds the hiring contact for each fresh posting, drafts one-to-one outreach that a person approves, and runs the results through configurable drag-and-drop sales pipelines. Each website Lead Engine sells for is onboarded as a **Project** through one YAML file plus an optional connector. The first project is **WarehouseJobs.com** (`orange-collar-jobs`).

### Technology Stack

- **API + workers**: NestJS 11 · Node 24 (Docker) · TypeScript (NodeNext) · Prisma 7 · PostgreSQL 16 · Redis 7 · BullMQ
- **Admin app**: React 19 · TanStack Router (SPA, Decision 0010) · TanStack Query · Vite · Tailwind CSS · Radix — lives in `web/`
- **Storage**: Cloudflare R2 (production, from Phase 3); disabled locally unless `S3_BUCKET` is set
- **Auth**: Google OpenID Connect, admins only, allowlist by domain + email exceptions
- **Hosting**: Railway (API, worker, Postgres, Redis) · Vercel (admin app). Environments: local, CI, production
- **Package manager**: npm
- **Testing**: Jest (unit, integration, E2E) · Vitest + React Testing Library (web)

### Repository Structure

```
data-scraper/                  (Lead Engine)
├── src/                       ← NestJS API + worker (one codebase, two entry points)
│   ├── core/                  ← @Global cross-cutting infrastructure, no business rules
│   └── domains/               ← one folder per bounded context
├── prisma/                    ← schema + migrations
├── test/                      ← unit/ (mirrors src/), integration/, e2e/, helpers/
├── web/                       ← admin app (self-contained package)
├── config/                    ← providers.yaml + projects/<slug>.yaml (no secrets)
├── docs/
│   ├── api/openapi.yaml       ← API contract (source of truth)
│   ├── plan.md                ← phase plan (tasks, acceptance criteria, gates)
│   ├── architecture-decisions/ ← why each major design choice was made
│   └── agent/                 ← standards + analysis
├── legacy/                    ← pre-rebuild code, reference only, never imported
├── CLAUDE.md                  ← this file
└── AGENTS.md                  ← agent orchestration
```

This repository prioritizes:

- Correctness over speed
- Security, scalability and usability as acceptance criteria, not afterthoughts (see the three standards below)
- Explicit contracts (OpenAPI, YAML config schema, port interfaces) before implementation
- Typed errors, audit trails and fail-closed guards
- Bounded contexts with hard boundaries (domain-driven design)
- Polite, lawful data collection: robots.txt, rate limits, provenance, region rules

---

## Authoritative Sources & Precedence

| Order | Source                                                      | Role                                     |
| ----- | ----------------------------------------------------------- | ---------------------------------------- |
| 1     | This `CLAUDE.md`                                            | Constitution: boundaries and authority   |
| 2     | [`AGENTS.md`](./AGENTS.md)                                  | Agent orchestration                      |
| 3     | [`docs/plan.md`](./docs/plan.md)                            | Phase tasks, deliverables, quality gates |
| 4     | [`docs/api/openapi.yaml`](./docs/api/openapi.yaml)          | API contract                             |
| 5     | [`docs/architecture-decisions/`](./docs/architecture-decisions/)                                  | Architecture decisions                   |
| 6     | [`docs/agent/standards/`](./docs/agent/standards/)          | Coding and process standards             |
| 7     | [`.cursor/skills/`](./.cursor/skills/)                      | Reusable reasoning workflows             |
| 8     | [`docs/agent/analysis/`](./docs/agent/analysis/)            | Architecture and domain design           |

**Rules**

- If required sources are missing from context, **STOP and ask**. Do not infer requirements.
- If sources conflict, higher-precedence documents win.
- The OpenAPI contract is the source of truth for every endpoint signature, request/response shape and error code. No implementation may deviate without updating the spec first.
- This repository operates under a **fail-closed** principle: unknown config, unknown caller or unknown region means deny.

---

## Architecture (Hard Boundaries)

### Layer model

```
HTTP controllers / queue processors   (thin: validate → call one service → map result)
        ↓
Application services                  (orchestrate, enforce rules, publish domain events)
        ↓
Domain                                (pure TypeScript: entities, value objects, state machines)
        ↓
Repositories (abstract) ← Infrastructure (Prisma implementations + mappers)
        ↓
src/core/*  (database + outbox, queue, storage, fetch, llm, auth, audit, error, config, validation, logging, health)
```

### Directory rules

| Path                         | Contains                                       | Must NOT contain                                    |
| ---------------------------- | ---------------------------------------------- | --------------------------------------------------- |
| `src/core/`                  | Cross-cutting technical capabilities, `@Global` | Domain concepts (Company, Card, SearchRun, …)        |
| `src/domains/{context}/`     | One bounded context                            | Imports of another context's internal files         |
| `legacy/`                    | Pre-rebuild code                               | Anything imported by `src/` or `web/`               |
| `test/unit/`                 | Unit specs mirroring `src/`                    | Real DB, Redis or HTTP                               |
| `test/integration/`          | Real Postgres + Redis                          | Live external API calls                             |
| `test/e2e/`                  | Supertest HTTP tests                           | Unguarded data mutations                            |

**Rules**

- `core/` never imports from `domains/`. Only `core/` modules are `@Global()`.
- A context is imported only through its barrel (`@domains/<context>`). dependency-cruiser fails CI on violations.
- Each aggregate is written only by its owning context. Other contexts hold IDs and read through the owner's exported query service.
- Repositories are abstract classes with a `Symbol` DI token; Prisma implementations live in the context's `infrastructure/`.
- Services return domain types, never Prisma types.
- Cross-context async work uses domain events written to the **outbox** in the same transaction as the state change.

Full design: [`docs/agent/analysis/domain-design.md`](./docs/agent/analysis/domain-design.md).

---

## API Contract Rule (Hard Rule)

- No endpoint is implemented without first appearing in `docs/api/openapi.yaml`.
- Every endpoint is versioned (`/api/v1/...`) and requires an admin session unless the spec marks it public.
- Each operation carries `x-phase` (the phase that delivers it). An implemented operation also carries `x-implemented: true`; `npm run contract:check` compares routes to the spec.
- `npm run api:validate` must pass before merge.

---

## Configuration Rule (Hard Rule)

- `config/providers.yaml` and `config/projects/*.yaml` are validated by Zod at startup. **Invalid config stops startup.**
- YAML never holds secrets; it names environment variables (`*_env` keys).
- A project file that fails validation at runtime reload is rejected and the previous version stays active.

---

## Data Collection Rule (Hard Rule)

- robots.txt and `Crawl-delay` are always honored. There is no global off switch.
- The crawler identifies itself (`LeadEngineBot`) and caps requests per domain.
- No CAPTCHA solving, no login walls, no LinkedIn page reading.
- Directed searches read only named target sources. A source whose terms prohibit automated collection is never contacted until a super admin records a basis for clearing it (Decision 0014).
- Every stored value records its source page and confidence.
- Region policy is checked before storing personal data. EU/UK: company data and generic inboxes only until counsel signs off (Decision 0006).
- Mailchimp receives opted-in contacts only (Decision 0007).

---

## Outreach Rule (Hard Rule)

- One-to-one email to the hiring contact of a fresh posting only, from a mailbox listed in the project's `outreach.senders` (Decision 0013). Never bulk, never to a bought or scraped list.
- Every contact passes the eligibility rules in `outreach/domain/eligibility.ts` when a draft is created, when it is approved and immediately before it is sent. A new rule goes there, nowhere else.
- A person approves every email until a super admin switches a campaign to automatic mode, which requires the conditions in plan.md Task 5.6 and Decision 0017 (checked again server-side at the switch). Only sends a person approved count towards readiness. System approvals carry `reviewedBy = system:automatic` (`AUTOMATIC_REVIEWER`); when a campaign leaves automatic mode (switched off or auto-paused) every unsent system-approved draft goes back to pending, and the sender refuses one whose campaign is no longer automatic. Switching off must stay open to every admin and take effect at once.
- Anything sent on a schedule (automatic drafts, the daily summary) must be idempotent across worker replicas: a job id per time slot, or a conditional claim in the database before the side effect.
- Every email carries the footer the template cannot remove: sender, postal address, reason, one-click unsubscribe. An unsubscribe takes effect before the next draft.
- LLM-written text is untrusted: it is checked (`acceptParagraph`) and falls back to the template; it may only state facts from the posting and the campaign's sales copy.
- A person places every phone call. Nothing dials automatically.
- Every Apollo spend an admin starts goes through a free estimate and a confirmed amount (`EnrichmentService.companyJobsEstimate` / `companyJobs`): the server refuses a confirmation that differs from the current estimate (409) or would pass `credits_per_month`, records each call's credits in `enrichment_lookups`, and the action is audited. New paid actions follow the same pattern; prices live in `enrichment.credit_prices`, never in code (Decision 0018).
- Every search must resolve to warehouse jobs tied to an employer website (Decision 0018 addendum). No job board is excluded by name except LinkedIn and social networks: any board is read through its published listing API when it has one, otherwise through `JobSourceDetector` and its pages, always through `PoliteFetchService` (robots.txt, pacing) and within the per-read limits. A job whose employer website can't be found is not kept; say how many were skipped and why.
- A job with no posted date counts as fresh for `max_age_days` from `firstSeenAt` (`jobWindow` / `freshWhere`); use those, never `postedOn` alone, when selecting fresh jobs.

---

## Testing Requirements (Non-Negotiable)

| Layer       | Location                          | Standard                                                              |
| ----------- | --------------------------------- | --------------------------------------------------------------------- |
| Unit        | `test/unit/**/*.spec.ts`          | [`standards/testing/unit.md`](./docs/agent/standards/testing/unit.md) |
| Integration | `test/integration/**/*.spec.ts`   | [`standards/testing/integration.md`](./docs/agent/standards/testing/integration.md) |
| E2E         | `test/e2e/**/*.e2e-spec.ts`       | [`standards/testing/e2e.md`](./docs/agent/standards/testing/e2e.md)   |
| Web         | `web/src/**/*.test.{ts,tsx}`      | [`standards/testing/frontend.md`](./docs/agent/standards/testing/frontend.md) |

- Coverage ≥ **90%** on statements, branches, lines and functions before a phase gate.
- Integration tests use Docker Compose Postgres + Redis and truncate tables in `beforeEach`.
- No real external HTTP calls in unit or integration tests.
- **Phase backwards compatibility:** prior phases' endpoints, tests and demo scripts keep passing.

---

## Security-by-Default (Hard Rule)

Standards: [`docs/agent/standards/common/security.md`](./docs/agent/standards/common/security.md)

- Secrets only in environment variables; `.env.example` documents every variable.
- Every route requires an admin session unless marked `@Public()` with a reason.
- Access is decided by AccessRule (domain allowlist + email exceptions); every change is audit-logged.
- DTOs validated with `class-validator`; config validated with Zod.
- Typed errors from `src/core/error/`; no stack traces or internals in responses.
- Service keys and webhook secrets are stored hashed and compared in constant time.
- Public links (unsubscribe, tracking) are HMAC-signed, verified in constant time, and reveal nothing for a bad token.
- Anything read from outside (crawled HTML, API responses, LLM output, uploaded files) is untrusted data: validated, size-capped, escaped on output, never executed or obeyed.
- Least privilege for every key: the narrowest scope the provider offers, one key per environment, rotated when exposed.

---

## Scalability-by-Default (Hard Rule)

Standards: [`docs/agent/standards/common/scalability.md`](./docs/agent/standards/common/scalability.md)

- The API and the worker are stateless and safe to run as several replicas: no in-process state that must be shared (locks, counters, schedules, caches) unless it is only an optimisation.
- Anything that calls an outside service, touches more than one page of rows or can take more than a couple of seconds runs in a queue job, never inside an HTTP request.
- Every list endpoint and repository query is paginated or bounded; every loop over data is batched.
- Every job is idempotent and retry-safe; concurrent writers are serialised with a database lock or a unique constraint, never with a read-then-write.
- Every outside call has a timeout, a retry limit with backoff, and a spend cap where it costs money.
- New queries that filter or sort have an index; migrations are backwards compatible with the running code.

---

## Usability-by-Default (Hard Rule)

Standards: [`docs/agent/standards/common/usability.md`](./docs/agent/standards/common/usability.md)

- Every screen has loading, empty, error and success states, and says what to do next in plain words.
- Every refusal explains why and how to fix it (the field, the rule, the setting). Error messages are written for the admin, not the developer.
- Anything that spends money, contacts people or cannot be undone shows what will happen first and needs a deliberate action.
- Accessible by default: labelled controls, keyboard operable, readable contrast; tests find elements by role and label.

---

## Quality Gates (Non-Negotiable)

After every change, for every surface touched:

```bash
npm run format && npm run lint && npm run type-check && npm test
npm run test:integration     # when DB/Redis/queue code is touched
npm run test:cov             # ≥ 90% global
npm run depcruise            # bounded-context boundaries
npm run api:validate         # OpenAPI
npm --prefix web run lint && npm --prefix web run type-check && npm --prefix web test   # when web/ is touched
```

A change is **done** only when it also meets the Definition of Done in [`AGENTS.md`](./AGENTS.md#definition-of-done): security, scalability and usability checklists, docs updated, and a hand-off with a conventional commit message and a list of deliverables.

**STOP** if a build, type-check, test, lint, boundary check or coverage threshold fails, or if an endpoint is implemented without updating the OpenAPI spec first. Agents may not skip gates, bypass CI or merge with known failures.

**STOP** and ask the owner before introducing any of the following. Existing instances are assessment findings, not a licence to copy them. Standards: [`docs/agent/standards/common/solid.md`](./docs/agent/standards/common/solid.md), [`modules.md`](./docs/agent/standards/common/modules.md).

- A new cross-context deep import (anything other than `@domains/<context>`).
- A new `forwardRef()`.
- A new closed `type` switch or closed discriminated union for providers or adapters.
- A file that grows past 250 lines without a note in the PR explaining why the file still has one reason to change.

---

## Approval Gates (Senior Engineer or owner)

- Creating a bounded context, moving a Prisma model between contexts, or promoting a type to `core/`
- Changing the data-collection rules above
- Creating or changing billed production infrastructure
- Any destructive data migration
- Turning on anything that contacts people or spends money unattended (schedules, automatic outreach)

## Repository Operations

- Agents do not commit, push, merge or deploy unless the owner asks in the current task; they hand over a commit message and a deliverables list.
- Agents never delete files on the owner's machine without permission; never print, paste or echo secrets, not even part of one.
