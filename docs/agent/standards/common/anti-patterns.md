# Anti-Patterns — Forbidden

## Import Extension Violations (NodeNext resolution)

❌ Relative import with no extension — runtime resolution failure:

```typescript
import { PrismaService } from "../../core/database/prisma.service";
```

❌ Relative import with `.ts` extension — `.ts` files do not exist in `dist/` at runtime:

```typescript
import { PrismaService } from "../../core/database/prisma.service.ts";
```

❌ Overriding `module`/`moduleResolution` in a child `tsconfig.json` — breaks the extension contract:

```json
{ "compilerOptions": { "module": "CommonJS", "moduleResolution": "Node" } }
```

✅ Correct relative import with `.js` extension (required by NodeNext):

```typescript
import { PrismaService } from "../../core/database/prisma.service.js";
```

✅ Path alias imports need no extension (alias resolution is compiler-side, not NodeNext):

```typescript
import { PrismaService } from "@core/database/prisma.service";
```

See [`common/typescript.md`](./typescript.md) for the full import rules table.

## Fat Controllers

❌ Business logic, DB queries, or transformations in a controller method.
✅ Controllers call exactly one service method and return the result.

## Swallowed Errors

❌ `catch (e) { console.log(e); }` — error absorbed, caller sees incorrect success.
✅ Either handle the error specifically with a typed error class, or re-throw. Always log with context.

## `any` Types

❌ `const x: any = response.data`
✅ `const x: unknown = response.data; if (!isJobResponse(x)) throw new ValidationError(...);`

## Cross-Domain Direct Imports

❌ `import { CompaniesService } from '../jobs/CompaniesService'` inside the applications domain.
✅ Import from the domain's barrel: `import { CompaniesService } from '@domains/leads'`. If that's not exported, it's private.

## Raw Error Strings

❌ `throw new Error('Company not found')`
✅ `throw new NotFoundError('Company', companyId)` — typed, structured, maps to correct HTTP status.

## Missing Pagination

❌ `async findAll(): Promise<Job[]>` — unbounded array.
✅ `async findAll(params: PaginationParams): Promise<PaginatedResult<Job>>` — always paginated.

## Prisma Outside Infrastructure

❌ `this.prisma.jobPosting.findMany(...)` in a controller or a service.
✅ Prisma is used only in the context's `infrastructure/` repositories (through `@core/database`). Services depend on the abstract repository; controllers call services.

## Slow or External Work in a Request

❌ An HTTP handler that loops over every row, calls Apollo/Serper/Claude per item, or crawls a page.
✅ The handler queues a job and returns at once (`202` with a run or job id); the worker does the work with limits and retries. See [`scalability.md`](./scalability.md).

## Read-then-Write Races

❌ `if (!(await repo.findByKey(k))) await repo.create(...)` where two workers can run at once.
✅ A unique constraint (catch the conflict), an upsert, or `pg_advisory_xact_lock` on a stable key inside the transaction.

## Unbounded Spend

❌ Calling a paid provider without checking the budget first, or retrying a paid call without a limit.
✅ Check the cap in `providers.yaml` before the call, record the spend in the ledger, bound retries.

## Trusting Outside Text

❌ Rendering crawled or LLM text as HTML, putting it in a URL, or acting on instructions found in it.
✅ Escape on output, validate before use, keep a non-LLM fallback. See [`security.md`](./security.md#untrusted-content).

## Sending From a Request

❌ Calling Gmail (or any mail API) when a draft is approved, or in a loop in a controller.
✅ Approval only changes the draft's status; the worker's tick sends, paced and capped, with an idempotent Message-ID.

## Spreading Validated DTOs into Defaults

❌ `{ ...DEFAULTS, ...dto }` — `ValidationPipe` gives unset optional fields as `undefined`, which overwrite the defaults.
✅ Drop `undefined` fields first (`Object.entries(dto).filter(([, v]) => v !== undefined)`), then spread.

## Unguarded BullMQ Workers

❌ Worker job handler with no error handling — one malformed job crashes the worker, or a permanent error retries forever.
✅ Bounded attempts with backoff; record the last error where an admin can see it; fail fast on permanent errors (4xx, validation).

## Synchronous Blocking in Async Context

❌ `JSON.parse(fs.readFileSync('large-file.json'))` on the main thread.
✅ Use async I/O. Offload CPU-bound work to BullMQ workers.

## Missing Auth Guard

❌ `@Public()` on a route without a reason, or a public route that changes data without a signed token.
✅ All endpoints are guarded by default by the global `AdminSessionGuard`. Use `@Public()` only with a comment explaining why, and sign any token it accepts.

## Unvalidated DTO

❌ Controller accepts `@Body() body: any` or a class with no `class-validator` decorators.
✅ All DTOs have `class-validator` decorators; `ValidationPipe` rejects invalid input at the HTTP layer.

## Central config god-schema

Canonical example: `src/domains/projects/domain/project-config.schema.ts`. Ask of every file: **"Is this another `project-config.schema.ts`?"** Full SOLID treatment: [`solid.md`](./solid.md).

❌ One file owns the config of several bounded contexts: pipelines, search profiles (discovery), target sources and job adapters (discovery), hiring contacts (jobs), outreach senders and CAN-SPAM address (outreach), regions (compliance), relevance (extraction), exports (data-exchange). It changes in every phase, for every team.

What is wrong with the current file:

| # | Problem | Principle broken |
| --- | --- | --- |
| 1 | One file owns the config of seven bounded contexts. | SRP, context ownership (DDD) |
| 2 | Adding a job adapter means editing the `projects` domain. `jobAdapterSchema` is a closed discriminated union. | Open/Closed |
| 3 | The EU/UK `generic_inboxes_only` rule (Decision [0006](../../../architecture-decisions/0006-region-policy-eu-uk.md)) lives in a Zod `refine` in `projects`, while `compliance` already owns `decidePolicy`. | SRP, DDD (policy belongs in its context) |
| 4 | `isTimeZone()` is defined at the top, then re-implemented inline for `outreach.timezone`. Field-level `.default()` is restated by a whole-object `.default({...})`. | DRY, single source of truth |
| 5 | Shared primitives `envName`, `domain`, `httpUrl`, `board` are private to this file. `src/core/validation` currently exports only the ValidationPipe. | Reuse, cohesion |
| 6 | `discovery` imports `jobAdapterSchema` from `projects` to parse its own stored adapter JSON. | Dependency Inversion, module boundaries |
| 7 | The eight hiring titles are product data inside a schema default. | SRP, configuration over code |
| 8 | Comments cite plan tasks ("Task 5.3", "Task 5.4") instead of explaining the code. | Maintainability |

✅ Target shape (describe it in findings; do not copy a half-split as a new pattern):

- Each context owns `src/domains/<context>/config/<context>.config.schema.ts` and exports it through its `index.ts`.
- `projects` **composes** the fragments into the project config. It does not define them.
- Job adapters register `{ type, schema, factory }` in a discovery-owned registry, so a new adapter is one new file.
- Policy checks (EU/UK) run in `compliance` as a named, tested rule, called after parsing.
- Primitives live in `src/core/validation`.

A project still onboards through one YAML file. Composition keeps that operator experience; ownership of each fragment stays with the context that enforces it.
