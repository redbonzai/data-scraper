# Modules, Barrels and Imports

SOLID and Single Responsibility live in [`solid.md`](./solid.md). This page is the NestJS module design those principles land in.

## Barrel rules

1. Every context has `index.ts` exporting only its public surface (module, query services, public types, event types).
2. Import other contexts only through `@domains/<context>`.
3. Only `core/` modules are `@Global()`; never import a global module in a domain module.
4. Relative imports use `.js` extensions (NodeNext); alias imports use none.

## Repository + token pattern (mechanic-dispatch)

```typescript
// repositories/access-rule.repository.ts
export abstract class AccessRuleRepository {
  abstract findActive(): Promise<AccessRule[]>;
  abstract create(input: NewAccessRule): Promise<AccessRule>;
}

// admin-access.tokens.ts
export const ACCESS_RULE_REPOSITORY = Symbol("ACCESS_RULE_REPOSITORY");

// admin-access.module.ts
providers: [{ provide: ACCESS_RULE_REPOSITORY, useClass: PrismaAccessRuleRepository }]

// service
constructor(@Inject(ACCESS_RULE_REPOSITORY) private readonly rules: AccessRuleRepository) {}
```

## NestJS module design

1. **One feature module per bounded context** (`<context>.module.ts`). A companion `<Context>WorkerModule` may register that context's processors and handlers for the worker entry point. No "shared" or "common" feature module that collects unrelated providers.
2. **Encapsulation by default.** Providers are private. Export only what other contexts need, and only through the module's `exports` and the context's `index.ts` barrel.
3. **No deep imports across contexts.** `import … from '../other-context/services/x'` is a violation; import from `@domains/other-context` (the barrel). Enforced by `.dependency-cruiser.cjs`; any gap in its rules is a finding.
4. **Ports as injection tokens.** Cross-context and infrastructure dependencies are injected via tokens in `<context>.tokens.ts` with `useClass`/`useFactory`, so adapters can be swapped and tested.
5. **No circular modules.** Any `forwardRef()` is a design smell and gets a finding with the cycle drawn out. Prefer domain events (outbox + BullMQ, Decision [0003](../../../architecture-decisions/0003-outbox-and-bullmq-for-domain-events.md)) to break cycles.
6. **`@Global()` only in `core`** (config, logging, database, queue, and the other core capabilities listed in [`architecture.md`](./architecture.md)). Feature modules are never global.
7. **Dynamic modules for configurable infrastructure**: `forRoot`/`forRootAsync`/`register` with typed options, not ad-hoc env reads.
8. **Typed, per-feature configuration**: `ConfigModule` with `registerAs` namespaces validated at boot. No `process.env` outside `core/config`.
9. **Thin controllers**: parse and validate DTOs at the edge (pipes), call one service method, map the result. No business rules, Prisma calls or loops.
10. **Cross-cutting concerns in Nest primitives**: auth in guards, logging/timing in interceptors, validation in pipes, error mapping in exception filters. Not hand-rolled per controller.
11. **Repositories behind ports, mappers at the boundary**: Prisma types never leave `infrastructure/`.
12. **Workers are modules too**: BullMQ processors live in their context, are registered by `worker.module.ts` through `WORKER_MODULES`, are idempotent, and set concurrency, retries and backoff explicitly.
13. **Providers have explicit scope**: default singleton; `REQUEST` scope is flagged (it cascades and hurts throughput) unless justified.
14. **Lifecycle hooks** (`onModuleInit`, `onApplicationShutdown`) close connections, drain queues and stop timers. `enableShutdownHooks()` is set.

A processor is a thin edge, like a controller: it calls one service method. Business rules stay in `domain/` and application services.

## Enforcement

`.dependency-cruiser.cjs` forbids: `core → domains`, cross-context internal imports, any import of `legacy/`, circular dependencies, and Prisma generated types outside `core/database` and each context's `infrastructure/`. `npm run depcruise` runs in CI.

Gaps to watch (a gap is a finding, not a pattern to copy):

- Depcruise does not yet forbid `process.env` outside `core/config`, `forwardRef`, or a feature module marked `@Global()`.
- Importing another context's **exported** schema or type through its barrel is allowed by depcruise and can still be a Dependency Inversion smell when the importer is describing its own data.

## Known gaps

| Gap | Effect | Fix | When |
| --- | --- | --- | --- |
| `process.env` is read in several domain services and in `main.ts` / `configure-app.ts` | Role and environment checks scatter; tests stub globals | Read typed config from `core/config` | Scalability assessment Phase 2 / Phase 6 |
| Discovery parses stored adapters with `jobAdapterSchema` from `projects` | Discovery cannot describe its own data without `projects` | Discovery-owned adapter schema, composed by `projects` | Same |
| `domain-design.md` folder layout has no `config/` | Per-context config fragments have no documented home | Add `config/` to the layout when the schema split is planned | After this assessment |
