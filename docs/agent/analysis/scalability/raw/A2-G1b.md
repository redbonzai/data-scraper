# A2-G1b — Core SOLID & SRP (Phase 2, pass B)

Agent: A2 SOLID & SRP. Scope: G1 Core remainder after composition (LLM, storage, queue, health, error, logging, audit, auth class roles, entry points). Read-only except this file.

Calibration: **is this another `project-config.schema.ts`?** Harm over line count. Auth read limited to class roles of `auth.module.ts`, `auth.controller.ts`, `admin-session.guard.ts`, `access-policy.port.ts`. No session-token, OIDC crypto, or secret internals.

Load: 500–1,000 leads/week and 1 project now; 10,000/week and 10+ projects later.

Every finding: **Verified: Suspected**.

---

## Files read

Calibration and standards:

- `src/domains/projects/domain/project-config.schema.ts` (255 lines; named god-schema)
- `docs/agent/standards/common/solid.md`
- `docs/agent/standards/common/modules.md`
- `docs/agent/analysis/scalability/phase-1-discovery.md`
- `docs/agent/analysis/scalability/progress.md`
- `docs/agent/standards/common/anti-patterns.md` (god-schema, fat controllers, raw errors, Prisma outside infrastructure)
- `docs/agent/standards/common/architecture.md` (core catalogue)

G1b (~25):

- `src/core/llm/llm.client.ts` (98)
- `src/core/llm/llm.module.ts` (18)
- `src/core/llm/llm-usage.ledger.ts` (35)
- `src/core/storage/storage.service.ts` (97)
- `src/core/queue/queue.module.ts` (22)
- `src/core/queue/redis-connection.ts` (19)
- `src/core/health/health.service.ts` (59)
- `src/core/health/health.controller.ts` (18)
- `src/core/error/app-error.ts` (57)
- `src/core/error/global-exception.filter.ts` (64)
- `src/core/logging/logging.module.ts` (40)
- `src/core/audit/audit.service.ts` (74)
- `src/core/auth/auth.module.ts` (51)
- `src/core/auth/auth.controller.ts` (94)
- `src/core/auth/admin-session.guard.ts` (55)
- `src/core/auth/access-policy.port.ts` (34)
- `src/main.ts` (14)
- `src/worker.ts` (13)
- `src/domain-modules.ts` (42)

Supporting reads for DIP consumers and Nest wiring (still G1): `llm/index.ts`, `storage/storage.module.ts`, `storage/index.ts`, `health/health.module.ts`, `audit/audit.module.ts`, `auth/index.ts`, `app.module.ts`, `worker.module.ts`. Grep of `LlmClient` / `StorageService` under `src/domains`. Grep of single-letter names in the listed files. Grep of `process.env` in G1b files.

No G1b file exceeds 250 lines. Line count is not the finding.

---

## God-schema check

| File | Another `project-config.schema.ts`? |
| --- | --- |
| `project-config.schema.ts` (calibration) | **Yes.** Canonical anti-pattern. Not owned by this pass. |
| `llm.client.ts` | No as a god-schema. It **is** a mixed-job class: Anthropic HTTP, budget gate, cost math, ledger write. See 001. |
| `llm.module.ts` | No. Wires ledger + client. |
| `llm-usage.ledger.ts` | No. Port + Prisma adapter in one file (002). |
| `storage.service.ts` | No. One S3/R2 capability. Concrete class, no port (003). |
| `queue.module.ts` / `redis-connection.ts` | No. Redis URL parse + BullMQ root. |
| `health.service.ts` / `health.controller.ts` | No. Controller is thin. Service mixes three probes and `process.env` version (008). |
| `app-error.ts` | No. One typed-error family. |
| `global-exception.filter.ts` | No. One mapping job. |
| `logging.module.ts` | No. HTTP request logging lives in `CoreModule`, so the worker loads it too (011). |
| `audit.service.ts` | No. Record + paginated list. Prisma stays in core (allowed). |
| `auth.module.ts` | No. Dynamic `@Global` composition; `ACCESS_POLICY` injected by the API root. |
| `auth.controller.ts` | No. Two controllers; HTTP cookie/redirect work sits in the controller (004). |
| `admin-session.guard.ts` | No. One admission job in a Nest guard (good). |
| `access-policy.port.ts` | No. Three-method port + token (good DIP). Mild ISP note in 005. |
| `main.ts` / `worker.ts` | No. Bootstrap. `process.env` (007). |
| `domain-modules.ts` | No. Closed composition list. Worker still consumes `DOMAIN_MODULES` (009). |

---

## NestJS class roles (auth, limited)

| Class | Intended role | This pass |
| --- | --- | --- |
| `AuthModule` | Dynamic `@Global` module; core never imports domains | Holds. `register({ imports })` receives admin-access from `AppModule`. `ACCESS_POLICY` is not provided here. Factories `new GoogleOidcClient` / `new AuthService` with single-letter params (010). Exports concrete `SessionService`. |
| `AuthController` | Thin HTTP edge for sign-in / callback / logout | Calls `AuthService`, then owns cookie flags, redirects, `ConfigError` → sign-in redirect, and `Date.now()` for session `maxAge`. Two injected deps. `@Public()` routes have reason comments. Finding 004. |
| `MeController` | Thin `GET /me` | Injects `ACCESS_POLICY` and calls `findAdminUser` in the controller. No application service. Finding 004. |
| `AdminSessionGuard` | Global `CanActivate`: session, access re-check, CSRF, super-admin | Correct Nest primitive (modules.md rule 10). Four constructor deps. Re-evaluates `policy.evaluate` every request. Cohesive admission policy. |
| `AccessPolicyPort` | Port + `ACCESS_POLICY` token | Three methods. Guard uses `evaluate`; controller uses `findAdminUser`. Token pattern matches modules.md. Finding 005 is mild ISP only. |

`core/` still does not import `domains/`. Auth dependency direction remains core ← domains.

---

## Ports vs concrete classes

| Capability | Port? | Consumers inject |
| --- | --- | --- |
| LLM usage | `LlmUsageLedger` abstract class + `useClass` | `LlmClient` (good) |
| LLM complete | none | `LlmClient` concrete (`drafts.service.ts`) |
| Object storage | none | `StorageService` concrete (crawling, extraction, jobs, health) |
| Access policy | `AccessPolicyPort` + Symbol | Guard, `MeController`; auth service (not read this pass) |
| Audit | concrete `AuditService` | core capability; architecture names the class |
| Queue | BullMQ `Queue` | health injects the domain-events queue |

`LlmUsageLedger` is the in-group example of a core port. LLM complete and storage export the SDK-wrapping class.

---

## `process.env` in this pass

| Location | Read / write | In typed config? |
| --- | --- | --- |
| `src/main.ts:11` | `PORT` | yes in env schema; listen bypasses `ConfigService` |
| `src/worker.ts:6` | **writes** `PROCESS_ROLE=worker` | no (P1-A1-008) |
| `src/core/health/health.service.ts:31` | `npm_package_version` | no (npm-injected) |

No `process.env` in the LLM, storage, queue, error, logging, audit, or four auth files of this pass. Auth controller uses `ConfigService` for `NODE_ENV` and `APP_BASE_URL`. Queue and logging use `ConfigService`.

---

## Thin controllers

| Controller | Verdict |
| --- | --- |
| `HealthController.get` | Thin: one `health.check()`, maps 200/503 via `@Res({ passthrough: true })`. `@Public()` with a reason. |
| `AuthController.start` / `callback` / `logout` | Calls one auth method, then performs cookie, redirect, and error-to-query mapping. Finding 004. |
| `MeController.me` | Controller talks to the access-policy port and merges session fields. Finding 004. |

---

## Single-letter names (except i/j/k)

solid.md: names are words (`region`, not `r`), except conventional loop indexes.

| File | Line | Name | Role |
| --- | --- | --- | --- |
| `llm.client.ts` | 46 | `u`, `i` | fetch URL and init |
| `llm.client.ts` | 51, 62 | `c` | `llm_extraction` config |
| `llm.client.ts` | 87–88 | `b` | content block |
| `llm.module.ts` | 13 | `p` | `ProvidersConfigService` |
| `llm-usage.ledger.ts` | 25, 29 | `r` | aggregate result |
| `redis-connection.ts` | 5–15 | `u` | parsed `REDIS_URL` |
| `health.service.ts` | 57 | `p` | promise |
| `audit.service.ts` | 34–35 | `v` | JSON value |
| `audit.service.ts` | 57–71 | `q`, `p`, `r` | query, pagination, row |
| `auth.module.ts` | 32, 38–42 | `c`, `g`, `s`, `a`, `p` | factory deps |
| `auth.controller.ts` | 56 | `q` | callback query |

No single-letter names in `storage.service.ts`, `queue.module.ts`, `health.controller.ts`, `app-error.ts`, `global-exception.filter.ts`, `logging.module.ts`, `admin-session.guard.ts`, `access-policy.port.ts`, `main.ts`, `worker.ts`, `domain-modules.ts`.

Harm is readability and review noise, not a runtime fault. Finding 012.

---

## What is in good shape

- `LlmUsageLedger` is an abstract port; Prisma stays in the ledger adapter; spend is stored in Postgres so replicas share the cap.
- `AccessPolicyPort` + `ACCESS_POLICY` keeps core/auth off admin-access tables.
- `AdminSessionGuard` is the global admission primitive; public routes are opt-in.
- `HealthController` is thin; `@Public()` has a reason.
- `QueueModule` and `LoggingModule` read typed `ConfigService`, not `process.env`.
- `GlobalExceptionFilter` maps `AppError` / `HttpException` and hides 500 internals.
- `AuditService.list` is paginated.
- `AuthController` uses `ConfigService` for environment and base URL.
- No G1b class exceeds 7 public methods or 5 constructor deps on the Nest-injected surface (`LlmClient` extra constructor args are test seams with defaults).

---

## Findings

### P2-A2-G1b-001

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-001 |
| Severity | High |
| Category | SRP / OCP / DIP |
| Location | `src/core/llm/llm.client.ts:L37-L97`; `src/core/llm/llm.module.ts:L11-L16`; `src/domains/outreach/services/drafts.service.ts:L4,L87` |
| Evidence | Comment says “Provider-agnostic LLM client (Anthropic today).” The class hard-codes `ANTHROPIC_URL`, Anthropic headers, and `anthropic-version`. `complete` checks config, gates the monthly budget, POSTs, parses vendor JSON, prices tokens, and writes the ledger. `LlmModule` exports the concrete `LlmClient`. Outreach injects `LlmClient`, not a port. Ledger **is** a port (`LlmUsageLedger`); the completion API is not. File is 98 lines: harm is mixed jobs and a closed vendor, not length. |
| Rule broken | solid.md S (orchestrate + I/O + pricing in one class), O (new vendor edits this class), D (domains depend on the concrete client). Decision 0004 ports-and-adapters. architecture.md currently names `LlmClient` as the surface, which matches the code and not the port rule. |
| Impact | Now: one vendor, one caller (outreach drafts). Tests seam `fetch` through constructor defaults. At 10×, a second model vendor or a fake-for-extraction path edits `LlmClient` and every injector. Budget, HTTP, and ledger stay one change set. |
| Fix | Define an `LlmPort` (`enabled`, `complete`, `usage`) and token. Keep Anthropic HTTP in an adapter file. Keep budget + ledger in a small application wrapper, or in the adapter behind the same port contract. Register with `useClass`/`useFactory`. Domains inject the token. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G1b-002

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-002 |
| Severity | Medium |
| Category | SRP / DIP |
| Location | `src/core/llm/llm-usage.ledger.ts:L13-L35`; `src/core/llm/llm.module.ts:L9`; `src/core/llm/llm.client.ts:L45,L58,L81,L95` |
| Evidence | One file exports the abstract ledger and `PrismaLlmUsageLedger`. DI token is the abstract class, not a `Symbol`. `LlmClient` takes `ledger: LlmUsageLedger \| null = null`; `usage()` treats a missing ledger as `$0` spent; `complete` records with `this.ledger?.record`. Nest factory always passes the ledger. HTTP failure throws raw `Error`, which the global filter maps to 500 “Internal error”. |
| Rule broken | solid.md file = one exported concept; modules.md rule 4 (Symbol tokens); anti-patterns raw error strings; fail-closed on spend. |
| Impact | Now: Nest wiring holds the cap. A future `new LlmClient(providers)` skips the ledger and the budget reads as unused. Vendor HTTP errors hide the status from the admin. At 10× replicas the ledger store is shared (good); the optional-null seam is still a bypass if construction drifts. |
| Fix | Split port and Prisma adapter. Provide a Symbol token. Require the ledger in `LlmClient`. Throw a typed `AppError` (or port error) on vendor HTTP failure. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1b-003

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-003 |
| Severity | Medium |
| Category | DIP |
| Location | `src/core/storage/storage.service.ts:L16-L96`; `src/core/storage/index.ts:L2`; consumers: `crawler.service.ts`, `sites.service.ts`, `extraction.service.ts`, `backfill.service.ts`, `company-jobs.service.ts` |
| Evidence | No storage port or token. Five domain services plus health inject concrete `StorageService`. The class builds `S3Client` from `ConfigService`, optionally accepts a client for tests, and exposes put/get/exists/sign/ping. `getText` throws raw `Error` on an empty body. SDK types stay inside the class (domains do not import `@aws-sdk`). |
| Rule broken | solid.md D: services depend on ports. modules.md rule 4. Partial inversion: domains depend on the wrapper, not the SDK. |
| Impact | Now: one S3-compatible backend; disabled when `S3_BUCKET` is unset. Tests construct `StorageService` or leave storage off. At 10×, a second object store or a fake port for crawl/extract tests means changing `StorageService` and every injector. Empty-object failures surface as 500 Internal error. |
| Fix | Add `StoragePort` + token (`put`, `getText`, `exists`, `signedGetUrl`, `ping`, `enabled`). Keep S3 in an adapter. Domain services inject the token. Typed error for empty/missing objects. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G1b-004

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-004 |
| Severity | Medium |
| Category | SRP / thin controller |
| Location | `src/core/auth/auth.controller.ts:L13-L94` |
| Evidence | `AuthController` injects `AuthService` and `ConfigService`. `start` calls `auth.start`, then sets the OIDC cookie and redirects; `ConfigError` becomes a sign-in redirect. `callback` reads cookies, calls `auth.callback`, clears/sets cookies, and computes session `maxAge` with `Date.now()`. `cookieOptions` reads `NODE_ENV` for `secure`. `MeController` injects `ACCESS_POLICY` and calls `findAdminUser` itself, then merges `superAdmin` and `sessionExpiresAt` from the session. File is 94 lines. Harm is HTTP policy and a port call living in controllers. |
| Rule broken | modules.md rule 9: thin controllers parse, call one service method, map the result. Fat-controller anti-pattern if cookie/session lifetime rules grow in the controller. |
| Impact | Now: three auth routes plus `/me`; cookie flags live in one private helper. At 10× admin traffic, a cookie, CSRF, or session-TTL change edits the controller and can drift from `SessionService`. `/me` cannot change user lookup without editing HTTP. |
| Fix | Keep redirects and `Set-Cookie` at the edge. Move cookie option construction and session `maxAge` next to session lifetime in the auth application service (return cookie descriptors). Give `/me` an auth query method that uses the port. Controllers map the result. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1b-005

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-005 |
| Severity | Low |
| Category | ISP |
| Location | `src/core/auth/access-policy.port.ts:L27-L34`; `admin-session.guard.ts:L35`; `auth.controller.ts:L84-L90` |
| Evidence | `AccessPolicyPort` has three methods: `evaluate`, `recordSignIn`, `findAdminUser`. Guard uses only `evaluate`. `MeController` uses only `findAdminUser`. Port is under the ~8-method flag. Token + abstract class match modules.md. |
| Rule broken | solid.md I: consumers that use a fraction of a port. Harm is small today because the port is already small. |
| Impact | Now: one implementer (admin-access). At 10×, a second policy source must implement sign-in writes and user reads even if a caller only needs `evaluate`. |
| Fix | Keep one implementer. If a second consumer appears, split read (`evaluate` / `findAdminUser`) from sign-in write (`recordSignIn`). |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1b-006

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-006 |
| Severity | Low |
| Category | NestJS wiring |
| Location | `src/core/auth/auth.module.ts:L18-L48` |
| Evidence | `@Global()` dynamic `register` is the right shape: API root passes admin-access; core does not import domains. Providers are built with `useFactory` and `new`, including `AuthService` with five factory args. Module exports concrete `SessionService`. `AdminSessionGuard` is registered as `APP_GUARD` here (correct). |
| Rule broken | modules.md rule 4 prefers tokens + `useClass`. Constructor/factory of 5 is the solid.md flag; harm is Nest cannot construct `AuthService` by type, so tests and future deps edit the factory. |
| Impact | Now: one factory. At 10× auth changes, every new collaborator edits `auth.module.ts` factory lists rather than the service constructor alone. |
| Fix | Provide `GoogleOidcClient` and `AuthService` with `useClass` (or factories that only adapt config). Export a session port if domains need session reads. Keep `ACCESS_POLICY` supplied by the importer. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1b-007

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-007 |
| Severity | Medium |
| Category | DIP / typed config |
| Location | `src/main.ts:L11`; `src/worker.ts:L6`; `src/core/health/health.service.ts:L31` |
| Evidence | After Nest has validated env, listen still uses `Number(process.env.PORT ?? 3000)`. Worker writes `process.env.PROCESS_ROLE = "worker"` before boot. Health reports `process.env.npm_package_version ?? "0.1.0"`. Same lines as P1-A1-008 / P1-A1-019; this pass confirms they remain and that G1b LLM/storage/queue/auth files do not add more `process.env` reads. |
| Rule broken | modules.md rule 8: typed config; no `process.env` outside `core/config`. |
| Impact | Now: one API listen port; worker role is a process-global string. At 10× replicas, listen/config drift and an unset `PROCESS_ROLE` (WorkerModule started without `worker.ts`) stay silent. Health version can disagree with the deployed package. |
| Fix | Read `PORT` from `ConfigService` after boot. Put process role in env schema or derive it from the entry module. Put version in config or read `package.json` once at boot through config. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1b-008

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-008 |
| Severity | Low |
| Category | SRP |
| Location | `src/core/health/health.service.ts:L15-L54`; `src/core/health/health.controller.ts:L6-L17` |
| Evidence | Controller is thin. Service injects `PrismaService`, `StorageService`, and the domain-events `Queue` (3 deps). `check` runs database, Redis, and storage probes. Database is `SELECT 1` with no timeout; Redis ping uses a 2s timeout and an `as unknown as { ping() }` cast on the BullMQ client. Version comes from `process.env`. Storage probe delegates to `storage.ping()`. |
| Rule broken | solid.md S is mild (one health job). modules.md rule 8 for version. Scalability: every outside/DB check has a timeout. |
| Impact | Now: Railway hits `/api/health`. A hung Postgres check can stall the probe past the Redis timeout. At 10×, health stays coupled to BullMQ client internals and Prisma; a queue-library upgrade can break the Redis check without a typed Redis port. |
| Fix | Give the database probe the same timeout as Redis. Ping Redis through a small core helper, not a cast. Read version from typed config. Keep the controller as the HTTP mapper. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1b-009

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-009 |
| Severity | Medium |
| Category | SRP / module composition |
| Location | `src/domain-modules.ts:L16-L42`; `src/worker.module.ts:L7` |
| Evidence | `DOMAIN_MODULES` comment: “Every bounded context, registered by both the API and the worker.” The list is the 14 HTTP context modules. `WORKER_MODULES` is a second list of processor modules. WorkerModule imports both. Phase 1 recorded this as P1-A1-007; this pass confirms the registry still has one list serving two process roles. Adding a context edits this file (composition-root OCP, expected). |
| Rule broken | solid.md S at module/composition level; modules.md rules 1 and 12. |
| Impact | Now: worker constructs HTTP controllers. Three services skip API bootstrap via `PROCESS_ROLE`. At 10×, a missed role check is a second YAML writer; the shared list makes that easy to repeat. |
| Fix | Split `API_DOMAIN_MODULES` and worker composition. Worker imports core, `EventsModule`, and worker modules (plus slim query modules if needed). Keep HTTP modules on `AppModule`. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G1b-010

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-010 |
| Severity | Low |
| Category | SRP / OCP |
| Location | `src/core/queue/queue.module.ts:L8-L21`; `src/core/queue/redis-connection.ts:L4-L18`; `src/core/llm/llm.module.ts:L6-L16` |
| Evidence | `QueueModule` is `@Global`, reads `REDIS_URL` and `QUEUE_PREFIX` from `ConfigService`, registers only `domain-events`. Feature queues stay in context modules (good). `redisConnectionFromUrl` throws raw `Error` on a bad scheme (boot-time). `LlmModule` is `@Global` and exports only `LlmClient`. Both modules are small and cohesive. |
| Rule broken | None for queue shape. Raw `Error` is the anti-pattern; at boot it fails closed, which is acceptable if startup still refuses to run. |
| Impact | Now: one Redis URL. At 10×, queue module stays a composition point; feature queues already register themselves. |
| Fix | Keep queue module as-is. Optionally throw `ConfigError` for a bad `REDIS_URL` so the error family stays consistent. LLM export follows 001. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1b-011

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-011 |
| Severity | Low |
| Category | SRP |
| Location | `src/core/logging/logging.module.ts:L9-L29`; loaded via `CoreModule` on API and worker |
| Evidence | `@Global()` logging configures pino **and** HTTP request logging (`forRoutes`, `genReqId`, cookie/authorization redact, ignore `/api/health`). Worker imports `CoreModule` and has no HTTP server (Phase 1). Typed `LOG_LEVEL` and `NODE_ENV`. `hasPrettyPrinter` uses `require.resolve`. |
| Rule broken | solid.md S: process logging and HTTP access logging are two reasons to change. modules.md: worker composition should not carry HTTP-only setup. |
| Impact | Now: worker still gets a JSON logger. HTTP middleware config is unused there. At 10× worker replicas, HTTP log options and worker log options cannot change independently. |
| Fix | Keep pino process logging in `CoreModule`. Register HTTP request logging on the API entry (`AppModule` / `configureApp`) only. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1b-012

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-012 |
| Severity | Low |
| Category | SRP (naming) |
| Location | See single-letter table above |
| Evidence | Listed G1b files use `c`, `p`, `r`, `u`, `i`, `b`, `q`, `v`, `g`, `s`, `a` for config, providers, rows, URLs, queries, and factory deps. Loop indexes `i`/`j`/`k` were not the matches. |
| Rule broken | solid.md function-level names are words. progress.md open question 3: flag instances with file and line. |
| Impact | Now: short files stay readable to the author. At 10× contributors, factory signatures like `(g, s, a, p, c)` hide which collaborator is which during review. |
| Fix | Rename to the collaborator or value (`providers`, `config`, `query`, `row`, `url`). No behaviour change. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G1b-013

| Field | Content |
| --- | --- |
| ID | P2-A2-G1b-013 |
| Severity | Low |
| Category | SRP |
| Location | `src/core/audit/audit.service.ts:L38-L73`; `src/core/error/app-error.ts`; `src/core/error/global-exception.filter.ts` |
| Evidence | `AuditService` records and lists; both are the audit trail. Prisma is used in core (allowed). `list` paginates. Error file is one typed family. Filter maps to the contract and hides 500 internals. `toErrorResponse` is the mapping function (~32 lines). These files are **not** god-files. Recorded so Phase 2 does not treat “core service uses Prisma” as a domain DIP break. |
| Rule broken | None material. Domain anti-pattern “Prisma outside infrastructure” applies to `src/domains`, not core/audit. |
| Impact | Now: audit HTTP is API-only (`AuditHttpModule`). At 10×, keep Prisma in this core service or introduce an audit repository if a second store appears. |
| Fix | No split required for current harm. If audit grows a second store, add a port then. |
| Effort | S |
| Verified | Suspected |

---

## Open questions

1. Should architecture.md keep naming concrete `LlmClient` and `StorageService`, or name ports once 001/003 land?
2. Is `LlmUsageLedger` as a class token acceptable for core, while domains must use Symbols?
3. Should `/me` stay on `MeController` in core/auth or move to admin-access HTTP?
4. Worker health (P1-A1-015) is still out of this pass’s health files; API health does not speak for the worker.

---

## Counts

| Severity | Count | IDs |
| --- | --- | --- |
| Critical | 0 | — |
| High | 1 | 001 |
| Medium | 5 | 002, 003, 004, 007, 009 |
| Low | 7 | 005, 006, 008, 010, 011, 012, 013 |
| **Total** | **13** | |

P1 overlaps confirmed, not re-owned: `process.env` PORT / PROCESS_ROLE / health version (007 ↔ P1-A1-008, P1-A1-019); worker `DOMAIN_MODULES` (009 ↔ P1-A1-007).
