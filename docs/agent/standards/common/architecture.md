# Architecture Standard — Core vs Domains

The authoritative rules are in [`CLAUDE.md`](../../../../CLAUDE.md) (Architecture) and the context map in [`domain-design.md`](../../analysis/domain-design.md).

## `src/core/` — infrastructure

| Module        | Provides                                                                 |
| ------------- | ------------------------------------------------------------------------ |
| `config`      | Env (Zod) + YAML config loader (`providers.yaml`, `projects/*.yaml`)     |
| `database`    | `PrismaService`, `OutboxService`, `OutboxRelay`, `@OnDomainEvent`        |
| `queue`       | BullMQ connection, queue factory, dead-letter handling                   |
| `storage`     | S3-compatible object storage (MinIO / R2)                                |
| `fetch`       | robots-aware polite HTTP client with SSRF guard                          |
| `llm`         | LLM client (provider-agnostic)                                           |
| `google`      | Google API client (OIDC discovery, Sheets later)                         |
| `auth`        | Google OIDC, sessions, `AdminSessionGuard`, `@Public()`, `@SuperAdmin()`, `@CurrentAdmin()` |
| `audit`       | `AuditService.record()`                                                  |
| `error`       | `AppError` family + `GlobalExceptionFilter`                              |
| `validation`  | Global `ValidationPipe` config, shared validators                        |
| `logging`     | pino logger, request ids                                                 |
| `health`      | `/api/health` with database, Redis and storage checks                    |
| `types.ts`    | Typed IDs, pagination, branded value objects                             |

`core/auth` asks the `admin-access` context whether an email may sign in through an **interface defined in core** (`ACCESS_POLICY` token, `AccessPolicyPort`) that `admin-access` implements. This keeps the dependency direction core ← domains.

## Hard rules

1. `core/` never imports from `domains/`.
2. `domains/` import other contexts only through their barrel.
3. Only `core/` modules are `@Global()`.
4. `legacy/` is never imported.
