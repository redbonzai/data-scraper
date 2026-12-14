---
name: domain-driven-design
description: Apply Lead Engine's bounded contexts, aggregate roots, ubiquitous language, outbox events and module boundaries. Use when creating or changing a domain module, adding a Prisma model, adding a provider adapter, or deciding whether code belongs in src/core or src/domains.
---

# Skill: Domain-Driven Design (Lead Engine)

**Applicable persona:** Senior Engineer

## Preconditions

Must be known before writing code:

- The business concept and which bounded context owns it ([`docs/agent/analysis/domain-design.md`](../../../docs/agent/analysis/domain-design.md))
- Whether it is an aggregate root, an entity inside an aggregate, or a value object
- Which domain events it publishes or consumes

If any is missing: **STOP and ask.**

## Decision tree: core or domain?

```
Does it contain a Lead Engine business rule (companies, cards, searches, compliance)?
├── YES → src/domains/<context>/
└── NO → is it a technical capability another product could reuse unchanged?
         ├── YES → src/core/
         └── UNSURE → ask
```

## Rules

1. **One owner per aggregate.** Only the owning context writes its tables. Others store the ID and read through the owner's exported query service.
2. **Barrels only.** Import another context only from `@domains/<context>`. `npm run depcruise` enforces it.
3. **Layers:** controller/processor (thin) → application service → domain (pure functions, value objects) → abstract repository → Prisma repository + mapper.
4. **Repositories:** `export abstract class CompanyRepository { … }` + `export const COMPANY_REPOSITORY = Symbol("COMPANY_REPOSITORY")`; provide `{ provide: COMPANY_REPOSITORY, useClass: PrismaCompanyRepository }`.
5. **No Prisma types outside `infrastructure/`.** Map rows to domain entities in `*.mapper.ts`.
6. **Value objects are branded types** with a constructor function that validates (`toRegistrableDomain`, `toE164Phone`, `toConfidence`). Canonical ones live in `src/core/types.ts`.
7. **Events through the outbox.** Publish with `OutboxService.record(tx, event)` inside the same `prisma.$transaction` as the state change. Consume with `@OnDomainEvent("Name")`; handlers must be idempotent.
8. **Ports and adapters.** The context that needs a provider defines the port and token; adapters live in `adapters/`; a fake adapter exists for tests.
9. **Anti-corruption layer.** Project-site types (warehousejobs) never leave `connectors/adapters/<site>/`.
10. **Ubiquitous language.** Use the glossary terms in code, docs and UI. "Lead" is a UI word only, never a type name.

## Anti-patterns

| Anti-pattern                       | Fix                                                        |
| ---------------------------------- | ---------------------------------------------------------- |
| Fat service (> 300 lines)          | Split by responsibility; move rules into `domain/`         |
| Two contexts writing one table     | Pick the owner; others hold IDs                            |
| Enqueueing a job inside a transaction | Record an outbox event instead                          |
| Returning Prisma rows from services | Map in the repository                                     |
| Business logic in a queue processor | Processor calls one service method                        |

## Approval gate

Senior Engineer approval before: a new context, moving a model between contexts, promoting a type to `core/`, a new domain event that crosses three or more contexts.

## Checklist for a new or changed context

- [ ] Context named in `domain-design.md`; glossary updated
- [ ] `index.ts` exports only public symbols
- [ ] Repository abstract class + token + Prisma implementation + mapper
- [ ] Events recorded through the outbox; handlers idempotent
- [ ] Unit tests in `test/unit/domains/<context>/` mirroring `src/`
- [ ] OpenAPI updated before the controller
