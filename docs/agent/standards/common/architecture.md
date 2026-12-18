# Architecture Standard — Core vs Domains

The authoritative rules are in [`CLAUDE.md`](../../../../CLAUDE.md) (Architecture) and the context map in [`domain-design.md`](../../analysis/domain-design.md).

## `src/core/` — infrastructure

| Module        | Provides                                                                 |
| ------------- | ------------------------------------------------------------------------ |
| `config`      | Env (Zod) + YAML config loader (`providers.yaml`, `projects/*.yaml`)     |
| `database`    | `PrismaService`, `OutboxService`, `OutboxRelay`, `@OnDomainEvent`        |
| `queue`       | BullMQ connection (Redis), queue registration, key prefix               |
| `storage`     | S3-compatible object storage (Cloudflare R2; off when `S3_BUCKET` is empty) |
| `fetch`       | robots-aware polite HTTP client with SSRF guard                          |
| `llm`         | `LlmClient` (`complete`, `enabled`), configured by `providers.yaml` `llm_extraction`; output is untrusted |
| `auth`        | Google OIDC client (PKCE, nonce), sessions, `AdminSessionGuard`, `@Public()`, `@SuperAdmin()`, `@CurrentAdmin()` |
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
5. A new `core/` module needs Senior Engineer approval: it must be technical, used by two or more contexts, and free of business words.
