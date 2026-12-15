# Lead Engine Engineering Constitution

## Purpose

This document defines the **authoritative architectural and operational rules** for AI agents and humans working on Lead Engine.

This file is a **constitution**, not a workflow. It defines **what is allowed**, **what is forbidden**, and **how authority is structured**. Orchestration (which agent does what, handoffs) lives in [`AGENTS.md`](./AGENTS.md).

---

## Repository Intent

Lead Engine is a **reusable lead-finding and sales-pipeline service**. It searches the web for businesses that match a project's target market, crawls their sites politely, extracts company and contact data with provenance, and runs the results through configurable drag-and-drop sales pipelines. Each website Lead Engine sells for is onboarded as a **Project** through one YAML file plus an optional connector. The first project is **WarehouseJobs.com** (`orange-collar-jobs`).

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
data-scraper-marketing/        (Lead Engine)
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
src/core/*  (database + outbox, queue, storage, fetch, llm, google, auth, audit, error, config, logging, health)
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
- Mailchimp receives opted-in contacts only. No cold email is planned (Decision 0007).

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

**STOP** if a build, type-check, test, lint, boundary check or coverage threshold fails, or if an endpoint is implemented without updating the OpenAPI spec first. Agents may not skip gates, bypass CI or merge with known failures.

---

## Approval Gates (Senior Engineer or owner)

- Creating a bounded context, moving a Prisma model between contexts, or promoting a type to `core/`
- Changing the data-collection rules above
- Creating or changing billed production infrastructure
- Any destructive data migration
