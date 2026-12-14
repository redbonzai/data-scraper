# Phase 2 demo: Google sign-in, access rules, projects

What this phase delivers: only listed Google accounts can use Lead Engine; super admins manage who that is; each project's YAML is loaded, versioned and diffed.

## One-time setup (owner)

1. In Google Cloud Console → APIs & Services → Credentials, create an **OAuth client ID** of type *Web application*.
   - Authorized redirect URI: `${APP_BASE_URL}/api/v1/auth/google/callback`
     - Local: `http://localhost:5173/api/v1/auth/google/callback` (the Vite dev server proxies `/api` to the API)
     - Production: `https://<your Vercel domain>/api/v1/auth/google/callback`
   - OAuth consent screen: *Internal* if everyone is on the warehousejobs.com Google Workspace; otherwise *External* in testing mode with your admins as test users.
2. In `.env` (never committed):
   ```
   APP_BASE_URL=http://localhost:5173
   GOOGLE_CLIENT_ID=...apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=...
   SESSION_SECRET=$(openssl rand -base64 48)
   SUPER_ADMIN_EMAILS=<your email>
   ADMIN_EMAIL_EXCEPTIONS=<comma-separated emails outside warehousejobs.com>
   ```

## Walk-through

1. `docker compose up --build` (or `npm run start:dev` + `npm run web:dev`), then open http://localhost:5173.
2. You land on **Sign in**. Without Google configured, signing in explains that it isn't configured yet.
3. Sign in with the super-admin account. The header shows your name and a **Super admin** badge.
4. **Settings → Access**: three seeded rules: `*@warehousejobs.com` (from providers.yaml) plus the env emails. Add a partner email, disable it, enable it again, delete it. Try making the last super admin a regular admin: the API refuses it.
5. Sign in from an account that isn't listed: you're returned to the sign-in page with "isn't on the access list". It appears in **Settings → Audit log** as `auth.sign_in_denied`.
6. Disable a signed-in admin's rule: their next request returns 401 and the app sends them back to sign in.
7. **Settings → Projects → WarehouseJobs.com**: regions (EU/UK marked "company data only"), the active YAML and version history.
8. Edit `config/projects/warehousejobs.yaml` (e.g. `min_score: 0.5`), click **Reload from files**: v2 appears with a red/green diff. Break the file (e.g. `min_score: 7`) and reload: it's rejected with the exact error and v2 stays active.
9. **Settings → Providers**: which providers are on and whether each key is set (values are never shown).

## Automated check

`bash scripts/phase2-demo.sh` (API running) confirms the sign-in boundary without Google credentials.
