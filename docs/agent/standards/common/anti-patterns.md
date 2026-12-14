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

## Prisma Outside Services

❌ `this.prisma.job.findMany(...)` in a controller.
✅ Prisma calls inside service methods only. Controllers call services.

## Unguarded BullMQ Workers

❌ Worker job handler with no error handling — one malformed job crashes the worker.
✅ `try/catch` on every job; move to dead-letter queue after `MAX_RETRY_ATTEMPTS`.

## Synchronous Blocking in Async Context

❌ `JSON.parse(fs.readFileSync('large-file.json'))` on the main thread.
✅ Use async I/O. Offload CPU-bound work to BullMQ workers.

## Missing Auth Guard

❌ Controller method without `@UseGuards(AdminSessionGuard)` that returns private data.
✅ All endpoints are guarded by default. Use `@Public()` explicitly to opt out, with a comment explaining why.

## Removing Sellable Inventory

❌ Dropping an ad placement from `AD_SLOTS`, retiring it, or deactivating a catalog package because a page layout changed.
✅ Layout and catalog are separate. All media kit placements stay creatable unless the project owner explicitly removes that exact product. See [`commercial-inventory.md`](./commercial-inventory.md).

## Unvalidated DTO

❌ Controller accepts `@Body() body: any` or a class with no `class-validator` decorators.
✅ All DTOs have `class-validator` decorators; `ValidationPipe` rejects invalid input at the HTTP layer.
