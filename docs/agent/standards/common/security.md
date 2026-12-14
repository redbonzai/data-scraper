# Security Standard

## Secrets

- Never commit API keys, tokens, OAuth secrets or connection strings. `.env` is git-ignored; `.env.example` documents every variable with no values.
- YAML config names environment variables (`api_key_env: SERPER_API_KEY`); it never holds the value.
- Service keys (connectors) and webhook secrets are stored as SHA-256 hashes and compared with `timingSafeEqual`. Never log plaintext.
- Any key that ever appeared in the legacy `.env` is treated as compromised and rotated (Phase 1, Task 1.1).

## Authentication (admins only)

- Google OpenID Connect, authorization code flow with PKCE and `state`/`nonce`; ID token verified against Google's JWKS (issuer, audience, expiry).
- Require `email_verified === true`.
- Access granted only if the email's domain is in an active `domain` AccessRule or the email matches an active `email` AccessRule (decision record: fail closed).
- Session: opaque random token (32 bytes) in an `HttpOnly; Secure; SameSite=Lax` cookie; only its SHA-256 hash is stored (`admin_sessions`). Idle timeout 12 h, absolute 7 days, refreshed on use.
- Access is re-checked on every request, so removing a rule takes effect on the next request.
- `AdminSessionGuard` is global; opt out only with `@Public()` and a comment explaining why. Super-admin routes add `@SuperAdmin()`.
- State-changing requests require the `X-Requested-With: lead-engine` header (CSRF defense alongside SameSite).

## Input validation

- Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`.
- Every DTO uses `class-validator`; config uses Zod.
- CSV imports and crawled HTML are untrusted: size limits, MIME checks, no evaluation of content.

## Error responses

- `GlobalExceptionFilter` maps `AppError` subclasses to `{ error: { code, message, details? } }` and never exposes stack traces, SQL or file paths.

## Rate limiting

- `@nestjs/throttler` globally (120 requests/minute per session or IP); tighter on `/auth/*` (10/minute per IP).

## Outbound requests (crawler)

- Only `http`/`https`; block private, loopback and link-local addresses after DNS resolution (SSRF guard).
- robots.txt honored; per-domain concurrency 1; minimum delay from config; response size cap (5 MB); timeout from config.

## SQL

- Prisma only. `$queryRaw` with tagged templates only; never string-interpolate input.

## Audit

- Access rule changes, sign-ins, sign-in denials, config changes and every connector action write an `audit_log` row (actor, action, entity, before/after).
