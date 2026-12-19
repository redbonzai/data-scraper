# A5 — Security — Auth, secrets, admin endpoint auth

Phase 4 Debuggability & maintenance. Read-only. Date: 2026-12-19.

Standards: `docs/agent/standards/common/security.md`. Constitution: `CLAUDE.md` Security-by-Default. Calibration: `src/domains/projects/domain/project-config.schema.ts` (`*_env` names only).

Owner confirmed A5 may read auth and security code in depth. No secret values, tokens, cookie contents, or `.env` contents appear in this file. Algorithms and `file:line` only.

Verified: **Suspected** on every finding (Phase 5 verifies).

---

## Files read (this pass)

Required: `docs/agent/standards/common/security.md`, `CLAUDE.md` (Security-by-Default), `src/domains/projects/domain/project-config.schema.ts` (calibration).

Assigned: `admin-session.guard.ts`, `auth.service.ts`, `auth.controller.ts`, `session.service.ts`, `google-oidc.client.ts`, `signed-cookie.ts`, `public.decorator.ts`, `decorators.ts`, `auth.module.ts`, `configure-app.ts`, `app.module.ts`, `health.controller.ts`, `public-links.controller.ts`, outreach `domain/links.ts` and `links.service.ts`, `access-policy.service.ts`, `access-rules.controller.ts`, `env.schema.ts` (names only), `.env.example` (names only), `test/e2e/auth.e2e-spec.ts`, `test/e2e/access-rules.e2e-spec.ts`, `test/unit/core/auth/auth.spec.ts`.

Also sampled for harm: `auth.types.ts`, `public-links.service.ts`, `campaigns.controller.ts`, `automatic.service.ts`, `drafts.controller.ts`, `directed.controller.ts`, `projects.controller.ts`, `audit-log.controller.ts`, `company-jobs.controller.ts`, `mailboxes.controller.ts`, `mailboxes.service.ts` (cipher gate), `token-cipher.ts`, `logging.module.ts`, `health.service.ts`, `access-rule.ts`, `access-rules.service.ts`, `providers.schema.ts` (`auth` timeouts), `providers.yaml` (`auth` + `*_env` names), `warehousejobs.yaml` (`*_env` names), `core.module.ts`, `worker.module.ts`, `main.ts`, `global-exception.filter.ts`, `providers.controller.ts`, E2E: `health`, `outreach`, `outreach-mailboxes`, `outreach-automatic`, `company-jobs`. Grep: `@Public`, `@SuperAdmin`, `X-Requested-With`, `timingSafeEqual`.

`.env` was not opened.

---

## What passed

- `AdminSessionGuard` is registered as `APP_GUARD` (`auth.module.ts:46`). Non-`@Public()` HTTP routes need a live session. Worker process has no HTTP (`worker.module.ts:6`).
- Every `@Public()` site has a reason comment: sign-in start/callback (`auth.controller.ts:34–35,51–52`), health (`health.controller.ts:10–11`), outreach links class (`public-links.controller.ts:11–16`). Grep found no other `@Public()`.
- CSRF: mutating methods require `X-Requested-With: lead-engine` after a live session (`admin-session.guard.ts:10,40–42`). `@Public()` returns before that check, so RFC 8058 one-click POST is allowed. Header name is stored lower-case (`auth.types.ts:5`).
- Super-admin on access rules and admin-user list (`access-rules.controller.ts:25,56`), audit log (`audit-log.controller.ts:20`), project reload (`projects.controller.ts:27–28`), source terms (`directed.controller.ts:69–70`), A/B end (`campaigns.controller.ts:113–114`), complaint (`drafts.controller.ts:25–26`). Last super admin cannot be removed (`access-rules.service.ts:166–173`).
- Automation **on** is refused unless `admin.superAdmin` (`automatic.service.ts:60–62`); switching off stays open to every admin. E2E covers the refusal (`outreach-automatic.e2e-spec.ts:56–68`).
- Spend **limits** (`credits_per_month`) live in YAML, not an HTTP mutation. Apollo spend uses estimate + confirm (`company-jobs.controller.ts:47–54`) and stays any-admin, matching Decision 0018 rather than `@SuperAdmin()`.
- Session: 32-byte opaque token, SHA-256 hash stored (`session.service.ts:20,44–49`). Cookie `HttpOnly; SameSite=Lax`; `Secure` when `NODE_ENV === "production"` (`auth.controller.ts:20–27`). Idle and absolute timeouts from config (`session.service.ts:31–36,67–68`); YAML values match the standard (`providers.yaml:75–76`: 12 h / 7 d).
- Access is re-evaluated on every guarded request; a removed rule revokes the session (`admin-session.guard.ts:35–39`). Same-process cache drop on rule change (`access-policy.service.ts:21`).
- Google OIDC: PKCE S256, `state`/`nonce`, ID token via `google-auth-library` `verifyIdToken` with audience (`google-oidc.client.ts:40–57`). `email_verified === true` required (`auth.service.ts:78`). Open-redirect guard (`auth.service.ts:25–26`).
- Signed OIDC cookie: HMAC-SHA256, `timingSafeEqual` (`signed-cookie.ts:17–19`).
- Public links: HMAC-SHA256 over `purpose:id`, `timingSafeEqual`, purpose isolation (`links.ts:5–20`). Bad token → same HTML 404 (`public-links.controller.ts:23–28,37–42,59–63`). Unsubscribe pages set `Cache-Control: no-store`; HTML `noindex`; values escaped (`public-links.controller.ts:6–8,36,58`). One-click POST is idempotent on duplicate suppression (`public-links.service.ts:40–46`).
- Secrets: YAML uses `*_env` names (`providers.yaml:1,10–11,73–74`; `warehousejobs.yaml:9–11`). Env validated with Zod; production requires Google client, `SESSION_SECRET`, `SUPER_ADMIN_EMAILS` (`env.schema.ts:69–76`). Provider status returns `keyConfigured` only (`providers.controller.ts:9–12`). Health reports up/down, not keys (`health.service.ts:8–12`). Logs redact cookie, authorization, and set-cookie (`logging.module.ts:20`). Helmet + HSTS in production (`configure-app.ts:14–31`).
- Mailbox OAuth callback is **not** public; unauthenticated E2E expects 401 (`outreach-mailboxes.e2e-spec.ts:39`). Refresh tokens: AES-256-GCM (`token-cipher.ts:18–24`).
- Tests: unauthenticated 401 on `/me` and access-rules; CSRF missing on logout, campaign create, company-jobs read, automatic mode; public health, sign-in, unsubscribe GET/POST, forged unsubscribe 404. Unit tests cover guard CSRF, session hash, idle/absolute reject, signed-cookie tamper, `signLink` purpose isolation (`outreach-domain.spec.ts:102–108`).

---

## Checklist vs `security.md`

| Rule | Result |
| --- | --- |
| Global `AdminSessionGuard`; every `@Public()` has a reason | Pass |
| CSRF header on mutating routes | Pass (code + several E2E). Access-rules E2E always sends the header; missing-header case not asserted there |
| `@SuperAdmin()` on access / terms / spend limits / automation | Access, terms, A/B, reload: pass. Automation on: service check, **no** `@SuperAdmin()` decorator. Spend limits: YAML only |
| Session hash, cookie flags, idle/absolute timeout | Pass in code. E2E asserts HttpOnly + SameSite=Lax, not Secure |
| Access re-check every request | Pass on the replica that handled the change. Other replicas: 5 s in-process cache |
| Public HMAC links, constant-time compare, same 404 | Pass, with truncated MAC (finding 006) |
| Secrets only in env; YAML `*_env`; logs redact cookies | Env/YAML pass. Cookie headers redacted. **Request URL is not redacted** (finding 001) |
| Unauthenticated E2E on public routes; CSRF missing | Public routes largely covered. CSRF missing covered on several mutating routes, not on access-rules writes |

---

## Findings

### P4-A5-AUTH-001

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-001 |
| Severity | High |
| Category | Security |
| Location | `src/core/logging/logging.module.ts:16–21`; `src/core/auth/auth.controller.ts:54–58`; `src/domains/outreach/controllers/public-links.controller.ts:20,33,54`; `src/domains/outreach/controllers/mailboxes.controller.ts:57–58` |
| Evidence | pino-http redacts `req.headers.cookie`, `req.headers.authorization`, and `set-cookie`. Auto-logging ignores only `/api/health`. Default request logs include `req.url`. Sign-in callback URLs carry the OAuth `code` and `state` query. Public outreach URLs carry the HMAC capability token in the path. Mailbox callback URLs carry `code` and `state`. Health is the only ignored path. |
| Rule broken | `security.md` Secrets: never log a secret. Public tokens are capability credentials. OAuth codes are credentials. |
| Impact | Anyone who can read API logs can replay a still-valid unsubscribe or media-kit token, or attempt to use a fresh OAuth code. Cookie redaction does not cover this path. |
| Fix | Redact or rewrite `req.url` (and query) for `/api/v1/auth/google/callback`, `/api/v1/o/*`, and `/api/v1/outreach/mailboxes/google/callback`. Prefer a custom serializer that logs route templates, not raw tokens. |
| Effort | S |
| Verified | Suspected |

### P4-A5-AUTH-002

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-002 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/admin-access/services/access-policy.service.ts:8,13,21,25–27`; `src/domains/admin-access/services/access-rules.service.ts:47–49,163`; `src/core/auth/admin-session.guard.ts:14,35–38` |
| Evidence | Guard comment says access rules are re-evaluated on every request so removal takes effect immediately. `evaluate` uses an in-process rule list cached for 5 s. `onChange` clears that cache only in the process that mutated the rule. `AccessRuleChanged` is written to the outbox; admin-access has no `@OnDomainEvent` handler that drops other replicas' caches. |
| Rule broken | `security.md` Authentication: access is re-checked on every request, so removing a rule takes effect on the next request. Scalability: no in-process state that must be shared. |
| Impact | After a second API replica, a removed admin can keep calling the other replica for up to 5 s. Same-process E2E (`access-rules.e2e-spec.ts:39–63`) cannot see this. |
| Fix | Drop the cache (read rules every request), or invalidate every replica (short TTL is not enough if the standard is "next request"). A domain-event handler that clears the local cache still leaves a window unless the read is uncached. |
| Effort | S |
| Verified | Suspected |

### P4-A5-AUTH-003

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-003 |
| Severity | Medium |
| Category | Security |
| Location | `src/core/config/env.schema.ts:34,69–76`; `src/core/auth/auth.service.ts:123–127`; `src/domains/outreach/services/links.service.ts:18–23` |
| Evidence | Production startup requires `SESSION_SECRET` to be present, not to meet a length. Sign-in refuses a value shorter than 32 characters, and only when Google sign-in starts. Public-link HMAC uses whatever non-empty `SESSION_SECRET` is set, with no length check. |
| Rule broken | Fail closed at startup (`CLAUDE.md` Configuration / Security). `security.md`: session cookie signing secret. |
| Impact | A production process can boot with a short HMAC key. Outreach links would be signed with that key even if nobody can sign in. |
| Fix | In `validateEnv`, require `SESSION_SECRET` length ≥ 32 in production (and whenever it is set). Apply the same check in the link signer. |
| Effort | S |
| Verified | Suspected |

### P4-A5-AUTH-004

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-004 |
| Severity | Medium |
| Category | Security |
| Location | `src/core/config/env.schema.ts:52–56,69–76`; `src/domains/outreach/services/mailboxes.service.ts:258–263`; `src/domains/outreach/infrastructure/token-cipher.ts:11–14` |
| Evidence | Schema comment says `TOKEN_ENCRYPTION_KEY` is required in production before a mailbox can connect. Production `validateEnv` does not list it. Cipher construction happens on connect; missing key throws then. Non-production falls back to a compile-time development key. |
| Rule broken | Fail closed: invalid or missing production secrets stop startup. `security.md` Mailbox access: refresh tokens encrypted at rest with `TOKEN_ENCRYPTION_KEY`. |
| Impact | Production can run with mailbox encryption unconfigured until the first connect. A deploy that is not `NODE_ENV=production` would encrypt with the development fallback. |
| Fix | Require `TOKEN_ENCRYPTION_KEY` (32-byte base64) in production at startup. Keep the development fallback only for `development`/`test`. |
| Effort | S |
| Verified | Suspected |

### P4-A5-AUTH-005

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-005 |
| Severity | Low |
| Category | Security |
| Location | `src/domains/outreach/controllers/campaigns.controller.ts:95–104`; `src/domains/outreach/services/automatic.service.ts:54–62`; `src/core/auth/admin-session.guard.ts:43–44` |
| Evidence | `security.md` requires `@SuperAdmin()` on switching automation on. `POST .../mode` has no decorator because the same route also switches back to approval, which must stay open to every admin. The service checks `admin.superAdmin` only when `mode === "automatic"`. Guard SuperAdmin runs only when the decorator is present. |
| Rule broken | `security.md` Authorization: `@SuperAdmin()` on switching automation on. Defence in depth: the HTTP edge should match the standard, not only the service. |
| Impact | Today a regular admin is refused (E2E). A later edit that drops the service check would not be caught by the guard. Readiness GET is available to every admin (`campaigns.controller.ts:90–92`). |
| Fix | Split routes (`POST .../mode/automatic` with `@SuperAdmin()`, `POST .../mode/approval` without), or keep one route and add a dedicated guard/metadata that still allows approval for every admin. Keep the service check. |
| Effort | S |
| Verified | Suspected |

### P4-A5-AUTH-006

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-006 |
| Severity | Low |
| Category | Security |
| Location | `src/domains/outreach/domain/links.ts:5–6,19` |
| Evidence | `signLink` HMAC-SHA256 digest is encoded base64url and truncated to 22 characters (~132 bits). Verify uses `timingSafeEqual` on that truncated value. Purpose is included in the MAC input. |
| Rule broken | `security.md` Public endpoints: tokens are HMAC-SHA256. Truncation is not specified; full SHA-256 is the usual reading. |
| Impact | 132-bit MAC is still far above online guessing given throttling, but it is weaker than the untruncated construction used for the OIDC cookie (`signed-cookie.ts:6`). |
| Fix | Store and compare the full base64url MAC, or document the truncation in a decision record and keep ≥ 128 bits. |
| Effort | S |
| Verified | Suspected |

### P4-A5-AUTH-007

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-007 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/outreach/controllers/public-links.controller.ts:20–30` |
| Evidence | Unsubscribe GET/POST set `Cache-Control: no-store`. Media-kit GET does not set that header on the 302 or the 404 HTML. The HTML helper does set `noindex`. Unit tests do not assert cache headers (`outreach-services.spec.ts:642–651`). No E2E asserts `Cache-Control` on public pages. |
| Rule broken | `security.md` Public endpoints: pages set `Cache-Control: no-store`, `noindex`. |
| Impact | A shared cache or browser could store a media-kit redirect or 404 that contains a capability URL. |
| Fix | Set `Cache-Control: no-store` on every public-link response, including media-kit 302 and 404. Add an E2E assertion. |
| Effort | S |
| Verified | Suspected |

### P4-A5-AUTH-008

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-008 |
| Severity | Low |
| Category | Security |
| Location | `src/domains/outreach/services/links.service.ts:8,18–23`; `src/core/auth/auth.service.ts:44,123–127` |
| Evidence | One env secret signs the OIDC state cookie and the outreach link/mailbox-state HMACs. Link signing uses a compile-time development fallback when the env secret is unset and `NODE_ENV` is not production. Sign-in refuses to start without a 32+ character secret. |
| Rule broken | Least privilege / key separation is not explicit in `security.md`, but reusing one secret across session-adjacent cookies and public capability URLs widens blast radius. Fail closed for missing secrets. |
| Impact | Leak of the OIDC cookie secret also forges unsubscribe links. Local/dev links work with a known fallback if the env secret is empty. |
| Fix | Separate link-signing secret (`*_env`), require it in production, and refuse the development fallback outside `development`/`test`. |
| Effort | M |
| Verified | Suspected |

### P4-A5-AUTH-009

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-009 |
| Severity | Low |
| Category | Security |
| Location | `src/core/config/providers.schema.ts:173–174`; `config/providers.yaml:75–76`; `src/core/auth/session.service.ts:31–36` |
| Evidence | Standard: idle 12 h, absolute 7 days. Current YAML matches. Schema allows idle up to 72 h and absolute up to 30 days. Session service trusts those numbers. |
| Rule broken | `security.md` Authentication: idle timeout 12 h, absolute 7 days. Config rule: invalid config stops startup. |
| Impact | A YAML edit can lengthen stolen-cookie lifetime without a code change or a failed boot. |
| Fix | Tighten Zod to the standard maxima (or exact values), unless a decision record allows a range. |
| Effort | S |
| Verified | Suspected |

### P4-A5-AUTH-010

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-010 |
| Severity | Low |
| Category | Security |
| Location | `test/e2e/auth.e2e-spec.ts:44–47`; `test/e2e/access-rules.e2e-spec.ts` (mutating calls always `.set(CSRF)`); `test/e2e/outreach.e2e-spec.ts:204–212`; `src/core/auth/auth.controller.ts:23` |
| Evidence | Sign-in E2E asserts `HttpOnly; SameSite=Lax` and does not assert `Secure` (tests run as `NODE_ENV=test`, so `Secure` is off). Access-rules E2E never posts/patches/deletes without the CSRF header. Public unsubscribe unauthenticated GET/POST and forged 404 are covered; media-kit unauthenticated 302 is covered; media-kit `no-store` is not. Auth throttle (10/min) has no E2E. |
| Rule broken | Definition of Done / `security.md`: public routes need unauthenticated E2E; CSRF is part of mutating-route defence. Cookie `Secure` in production. |
| Impact | A regression that drops `Secure` in production, or that skips CSRF on access-rule writes, could slip past the current E2E set. Guard unit tests still cover CSRF in isolation (`auth.spec.ts:282–286`). |
| Fix | Add access-rules POST without CSRF → 403. Add production-mode cookie flag test or unit assertion already present (`auth.spec.ts:438–441` covers controller options). Assert `Cache-Control: no-store` on public link responses. |
| Effort | S |
| Verified | Suspected |

### P4-A5-AUTH-011

| Field | Content |
| --- | --- |
| ID | P4-A5-AUTH-011 |
| Severity | Low |
| Category | Security |
| Location | `src/domains/outreach/services/public-links.service.ts:49`; `src/core/auth/auth.service.ts:65,76` |
| Evidence | Successful unsubscribe writes the contact email to the application log. OIDC `state` is compared with `!==` after the signed cookie is verified; nonce uses the same. Google exchange failures log `Error.message`. |
| Rule broken | `security.md` People's data: store only what the feature needs. Constant-time compare is required for HMAC verification (done) ; state compare is a secondary check after HMAC. |
| Impact | Logs retain recipient addresses. Timing difference on `state` is small because the attacker must also present a valid signed cookie. |
| Fix | Log draft id, not the address. Compare `state`/`nonce` with `timingSafeEqual` on equal-length buffers. |
| Effort | S |
| Verified | Suspected |

---

## Known gaps already listed in `security.md` (still open)

These are recorded on the standard; this pass did not re-score them as new IDs.

- Throttler counters are in-process (`app.module.ts:17`). Limits multiply with API replicas. Auth routes set 10/minute (`auth.controller.ts:36,53`).
- Rate-limit storage, Dependabot/CodeQL, and `exactOptionalPropertyTypes` are out of this auth slice except as replica-safety context for 002.

---

## Out of scope / not scored as defects

- Apollo paid actions are any signed-in admin with estimate/confirm, not `@SuperAdmin()`. Standard text is "changes spend limits", which has no HTTP mutator.
- `@Public()` skipping CSRF is required for RFC 8058; the unsubscribe POST is signed, idempotent, and limited to suppression.
- `cookie-parser` is used without a signed-cookie secret; session and OIDC cookies are verified in application code.
- Calibration file `project-config.schema.ts` is a Zod project schema with `*_env` names; it is not an auth defect.
