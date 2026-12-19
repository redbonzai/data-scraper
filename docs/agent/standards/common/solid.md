# SOLID and Single Responsibility

Reviewed in the Definition of Done ([`AGENTS.md`](../../../../AGENTS.md#definition-of-done)). Thresholds below are **flags for review**, not automatic failures: a finding needs evidence of harm, not just a line count. A 300-line file with one cohesive job can be fine; a 120-line file serving three contexts is not.

Ask of every file: **"Is this another `project-config.schema.ts`?"** That file is the named anti-pattern [Central config god-schema](./anti-patterns.md#central-config-god-schema).

Module shape, barrels and NestJS wiring live in [`modules.md`](./modules.md). Bounded-context ownership lives in [`domain-design.md`](../../analysis/domain-design.md).

## SOLID, applied to this codebase

| Principle | What it means here | Flag when |
| --- | --- | --- |
| **S — Single Responsibility** | A class, file or module has one reason to change, owned by one context. | File > 250 lines; class > 7 public methods; constructor > 5 injected deps; a service that both orchestrates *and* does I/O *and* holds rules; one file touched by unrelated plan tasks. |
| **O — Open/Closed** | New providers, adapters, stages or channels are added by adding a file, not editing a switch. | `switch`/`if` chains on a `type` string; closed discriminated unions in shared code; adapter lists maintained by hand. |
| **L — Liskov** | Every adapter behind a port honors the same contract (errors, pagination, empty results, timeouts). | Adapters that throw different error types, return `null` vs `[]`, or ignore a port option. |
| **I — Interface Segregation** | Ports are small and role-specific. | Repository interfaces > ~8 methods; consumers that use a fraction of a port; "manager"/"helper" interfaces. |
| **D — Dependency Inversion** | Domain and services depend on ports (tokens), never on Prisma, HTTP clients, BullMQ or SDKs. | `PrismaService`, `fetch`, Apollo/Serper/Gmail SDKs imported into `domain/` or `services/`; `new` of infrastructure classes inside services. |

Ports and adapters are Decision [0004](../../../architecture-decisions/0004-ports-and-adapters-for-providers.md). Cross-context async work is Decision [0003](../../../architecture-decisions/0003-outbox-and-bullmq-for-domain-events.md).

## Single Responsibility, at three levels

- **Function**: does one thing at one level of abstraction. Flag > 40 lines or > 3 levels of nesting. Names are words, not single letters (`region`, not `r`; `settings`, not `s`), except conventional loop indexes.
- **File**: one exported concept (one aggregate, one service, one adapter, one schema fragment).
- **Module**: one bounded context. A module never owns another context's rules, config or tables.

## Examples from this repo

### Single Responsibility

✅ `src/domains/outreach/domain/eligibility.ts` — `checkEligibility` is one named rule set, owned by `outreach`, with one reason to change.

✅ `src/domains/compliance/domain/region-policy.ts` — `decidePolicy` is the RegionPolicy Decision [0006](../../../architecture-decisions/0006-region-policy-eu-uk.md) assigns to `compliance`.

❌ `src/domains/projects/domain/project-config.schema.ts` — one file owns pipelines, search profiles, target sources, job adapters, hiring contacts, outreach senders, regions, relevance and exports. It changes in every phase. The EU/UK `generic_inboxes_only` rule is a `refine` here, while `compliance` already owns `decidePolicy`.

### Open/Closed

✅ Decision 0004: a new search or job provider is a new adapter file behind a port, plus a fake.

❌ `jobAdapterSchema` in `project-config.schema.ts` is a closed discriminated union. Adding a job adapter means editing the `projects` domain. `JobSourceRegistry.build` then switches on `adapter.type`. Target shape: each adapter registers `{ type, schema, factory }` in a discovery-owned registry, so a new adapter is one new file.

### Liskov

✅ Every adapter behind `JobSourceAdapter` or `SearchProviderPort` should return the same empty-result and error shapes, honor timeouts, and use `PoliteFetchService` when it reads a website (Decision 0014).

❌ An adapter that returns `null` where the port says `[]`, throws a raw `Error` where siblings throw a typed port error, or opens its own HTTP client.

### Interface Segregation

✅ `AccessRuleRepository` lists the operations `admin-access` actually needs.

❌ A repository or port with more than ~8 methods, or a consumer that injects a wide port to call one method. Split by role (read vs write, estimate vs spend).

### Dependency Inversion

✅ `AccessRulesService` takes `AccessRuleRepository` through `ACCESS_RULE_REPOSITORY`. Prisma stays in `infrastructure/`.

❌ `src/domains/discovery/infrastructure/prisma-target-source.repository.ts` imports `jobAdapterSchema` from `@domains/projects` to parse its own JSON column. Discovery then depends on another context's schema to describe discovery data.

```typescript
// ❌ discovery describes its own stored adapter by importing projects
import { jobAdapterSchema } from "@domains/projects";

// ✅ discovery owns the adapter schema; projects composes it
import { jobAdapterSchema } from "../config/discovery.config.schema.js";
```

## Target shape for project config

Describe this in findings; do not treat the current god-schema as the pattern to copy.

- Each context owns `src/domains/<context>/config/<context>.config.schema.ts` and exports it through its `index.ts`.
- `projects` **composes** the fragments into the project config. It does not define them.
- Job adapters register `{ type, schema, factory }` in a discovery-owned registry.
- Policy checks (EU/UK) run in `compliance` as a named, tested rule, called after parsing.
- Shared primitives (`envName`, `domain`, `httpUrl`, `board`, IANA time zone) live in `src/core/validation`.

`domain-design.md` does not yet list a `config/` folder in the per-context layout. Adding that folder is a follow-up to this standard, not a silent layout change.

## Known gaps

| Gap | Effect | Fix | When |
| --- | --- | --- | --- |
| Project YAML is validated by one schema in `projects` | Every new context edits `projects`; discovery parses adapters with a projects schema | Split fragments per context; compose in `projects` | Scalability assessment Phase 6, then a plan task |
| Shared Zod primitives are private to `project-config.schema.ts` | Each context invents its own domain, URL and env-name checks | Move primitives to `src/core/validation` | Same |
| Several services already exceed the line and constructor flags | Review noise until the assessment records which ones actually harm | Phase 2 findings, then plan tasks | After this assessment |
