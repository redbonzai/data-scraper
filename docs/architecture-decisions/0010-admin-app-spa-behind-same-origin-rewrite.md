# Decision 0010: Admin app as a TanStack Router single-page app behind a same-origin rewrite

**Status:** Accepted · **Date:** 2026-12-11

## Context

The spec named TanStack Start (server-rendered), as used by warehousejobs. The Lead Engine admin app is used only by signed-in admins: there is nothing to server-render for search engines or first paint, and every screen needs the API anyway. The API runs on Railway and the app on Vercel, on different domains; a session cookie set by the API's own domain would be a third-party cookie in the app and is blocked by Safari and increasingly by Chrome.

## Decision

- Build `web/` as a Vite single-page app with **TanStack Router** (code-based routes), TanStack Query, Tailwind and Radix-based components — the same libraries and conventions as warehousejobs, without the SSR server.
- On Vercel, `web/vercel.json` rewrites `/api/*` to the Railway API. In development, Vite proxies `/api` to `localhost:3000`. The browser only ever talks to one origin, so the `le_session` cookie is first-party, `SameSite=Lax` works, and no CORS is needed in production.
- The Google OAuth redirect URI is `${APP_BASE_URL}/api/v1/auth/google/callback` (through the rewrite).

## Consequences

- Vercel serves static files only (no server functions to operate). Moving to TanStack Start later is possible without changing routes or components.
- The Railway API domain must be written into `web/vercel.json` once production exists (`REPLACE_WITH_RAILWAY_API_DOMAIN`).

## Alternatives rejected

TanStack Start with SSR (extra server runtime with no user benefit here); cross-origin API calls with `SameSite=None` cookies (blocked by third-party cookie restrictions).
