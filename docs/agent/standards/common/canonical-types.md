# Canonical Types

Defined once in `src/core/` and never redefined in a context.

## `src/core/types.ts`

```typescript
export type ProjectId = Brand<string, "ProjectId">;
export type CompanyId = Brand<string, "CompanyId">;
export type ContactId = Brand<string, "ContactId">;
export type CardId = Brand<string, "CardId">;
export type AdminUserId = Brand<string, "AdminUserId">;

export interface PaginationParams { readonly page: number; readonly pageSize: number } // pageSize ≤ 100
export interface PaginatedResult<T> { readonly data: T[]; readonly meta: PaginationMeta }

// Value objects (validated constructors throw ValidationError)
export type RegistrableDomain = Brand<string, "RegistrableDomain">; // toRegistrableDomain("jobs.acme.com") → "acme.com"
export type NormalizedEmail = Brand<string, "NormalizedEmail">;     // lower-cased, trimmed, syntax-checked
export type E164Phone = Brand<string, "E164Phone">;
export type ConfidenceScore = Brand<number, "ConfidenceScore">;     // 0..1
export type CountryCode = Brand<string, "CountryCode">;             // ISO 3166-1 alpha-2
```

## Errors — `src/core/error/`

`AppError(code, message, status)`, `NotFoundError`, `ConflictError`, `ValidationError`, `UnauthorizedError`, `ForbiddenError`, `ConfigError`. Response body: `{ error: { code, message, details? } }`.

## Domain events — `src/core/database/domain-event.ts`

```typescript
export interface DomainEvent<P = unknown> {
  readonly id: string;           // uuid, idempotency key
  readonly name: string;         // past tense, e.g. "AccessRuleChanged"
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly occurredAt: Date;
  readonly payload: P;
}
```

## Rule

Used by two or more contexts → `core/types.ts`. Error variant → `core/error/`. Otherwise → the context's `types.ts`.
