# Agent Orchestration Model — Lead Engine

**Project**: Lead Engine (NestJS · TypeScript · Prisma · PostgreSQL · Redis · BullMQ · TanStack Start)

| Document                                           | Role                                         |
| -------------------------------------------------- | -------------------------------------------- |
| [`CLAUDE.md`](./CLAUDE.md)                         | **Constitution**: what is allowed            |
| **`AGENTS.md`** (this file)                        | **Orchestration**: how work is performed     |
| [`docs/plan.md`](./docs/plan.md)                   | **Work breakdown**: phases, tasks, gates     |
| [`docs/api/openapi.yaml`](./docs/api/openapi.yaml) | **API contract**                             |

If conflicts exist, **`CLAUDE.md` prevails**.

---

## Documentation Map (read first)

| Need                          | Go to                                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------ |
| What phase/task is active?    | [`docs/plan.md`](./docs/plan.md)                                                           |
| Which bounded context?        | [`docs/agent/analysis/domain-design.md`](./docs/agent/analysis/domain-design.md)           |
| What endpoints exist?         | [`docs/api/openapi.yaml`](./docs/api/openapi.yaml)                                         |
| Why was X decided?            | [`docs/architecture-decisions/`](./docs/architecture-decisions/)                                                                 |
| Coding rules                  | [`docs/agent/standards/README.md`](./docs/agent/standards/README.md)                       |
| Config format                 | [`config/README.md`](./config/README.md)                                                   |
| DDD reasoning workflow        | [`.cursor/skills/domain-driven-design/SKILL.md`](./.cursor/skills/domain-driven-design/SKILL.md) |

---

## Agent Selection

```
What work needs to be done?

├── Designing a context, aggregate, port or endpoint
│     → Agent 1: Architecture & Contracts (Senior Engineer)
│     → Skills: domain-driven-design → OpenAPI first → canonical types

├── Implementing services, controllers, repositories, processors, web screens
│     → Agent 2: Implementation (Mid Engineer; Senior reviews contracts)

├── Writing or fixing tests (unit / integration / E2E / web)
│     → Agent 3: QA & Testing (QA Tester)

├── CI failed
│     → Agent 4: CI Monitor (one command per invocation; read the log, fix the cause, never skip)

└── Review / PR
      → Agent 5: Review (checks the STOP conditions in CLAUDE.md)
```

---

## Collaboration Pattern: a new context feature

```
Agent 1  → reads plan.md task + domain-design.md
         → updates openapi.yaml (x-phase) and, if needed, a decision record
         → defines aggregate, value objects, repository abstract class + token, events
         → GATE: contract reviewed
Agent 2  → domain functions (pure) → repository (Prisma + mapper) → service → controller/processor
         → unit tests in test/unit/ mirroring src/
Agent 3  → integration tests (real Postgres/Redis), E2E for HTTP, coverage report
         → GATE: plan.md phase gate
```

## Collaboration Pattern: a cross-context flow

```
Producer context  → writes state + OutboxEvent in ONE Prisma transaction
core/database     → OutboxRelay publishes to BullMQ queue `domain-events`
Consumer context  → @OnDomainEvent('<EventName>') handler, idempotent by event id
```

---

## Agent Boundaries

- Agents never commit secrets, never disable a quality gate, never weaken robots.txt or region rules.
- Agents never create, change or delete billed production infrastructure without the owner's explicit yes in the current task.
- Agents never import from `legacy/`.
- Agents stop and ask when a task's acceptance criteria are unclear.

## Personas

| Persona         | Owns                                                                  |
| --------------- | --------------------------------------------------------------------- |
| Senior Engineer | Contexts, aggregates, contracts, decision records, security-sensitive code, CI/CD |
| Mid Engineer    | Services, repositories, controllers, processors, web screens          |
| QA Tester       | Test strategy, integration/E2E, evaluation sets, coverage             |
| Owner           | Decisions in plan.md, contract approval, production infrastructure    |
