# Modules, Barrels and Imports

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

## Enforcement

`.dependency-cruiser.cjs` forbids: `core → domains`, cross-context internal imports, any import of `legacy/`, and circular dependencies. `npm run depcruise` runs in CI.
