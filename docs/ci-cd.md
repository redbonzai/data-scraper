# CI/CD

Workflows in `.github/workflows`, modeled on orange-collar-jobs and openclaw-pilot (npm, Node from `.nvmrc`, latest action majors).

| Workflow | Trigger | What it does |
| --- | --- | --- |
| **API CI** (`ci.yml`) | every PR and push to main, manual | Format, lint, types, module boundaries + OpenAPI + config, unit tests (coverage ≥ 90%), integration tests, end-to-end + API contract, Docker build. All in parallel after one dependency-cache job. Skips (green) on PRs that don't touch the API. |
| **Frontend CI** (`frontend-ci.yml`) | every PR and push to main, manual | Lint, types, tests with coverage, build of `web/`, in parallel. Skips (green) on PRs that don't touch `web/`. |
| **Deploy API (Railway)** (`deploy-api.yml`) | manual | Requires green API CI on the commit, applies Prisma migrations to production, deploys the `api` and/or `worker` services, waits for `/api/health`. |
| **Deploy Admin App (Vercel)** (`deploy-frontend.yml`) | manual | Requires green Frontend CI, points the `/api` rewrite at the Railway API, builds and deploys `web/`, checks the app and the rewrite. |
| **Release** (`release.yml`) | push to main | semantic-release from conventional commits: version, `CHANGELOG.md`, tag, GitHub release. Skipped until `RELEASE_PAT` is set. |
| **Publish OpenAPI** (`publish-openapi.yml`) | spec changes on main, manual | Validates and publishes `docs/api/openapi.yaml` to SwaggerHub. Validates only until `SWAGGER_API_KEY` is set. |
| **Production Health** (`production-health.yml`) | every 15 min, manual | API health, admin app, and the app's `/api` rewrite. One incident issue (label `production-health`), closed on recovery; optional Slack. Skipped until the URLs are set. |
| **CI Monitor** (`ci-monitor.yml`) | after API CI / Frontend CI | One comment per PR listing failed jobs and steps with log links, updated when it passes. |

## Speed

Each check is its own job, so a run takes about as long as the slowest job (end-to-end tests or the Docker build, roughly 2–4 minutes), not the sum. `node_modules` is cached by lockfile hash in the `deps` job and restored by every job (`.github/actions/setup-api`, `setup-web`). Docker layers use the GitHub Actions cache. A new push cancels the previous run on the same branch.

## Branch protection (main)

Require these two checks: **API CI result** and **Frontend CI result**. They pass when every job passed, or when the PR didn't touch that side (jobs skipped), so a web-only PR is never stuck waiting for API checks.

## Repository secrets and variables

Settings → Secrets and variables → Actions.

| Name | Type | Used by | Value |
| --- | --- | --- | --- |
| `RAILWAY_TOKEN` | secret | Deploy API | Railway → project → Settings → Tokens → new token for **production** |
| `PRODUCTION_DATABASE_URL` | secret | Deploy API | Railway Postgres → Connect → **public** connection URL |
| `RAILWAY_API_URL` | variable | Deploy API, Deploy Admin App, Health | `https://<api service>.up.railway.app` (Railway → api → Settings → Networking → Generate domain) |
| `RAILWAY_API_SERVICE`, `RAILWAY_WORKER_SERVICE` | variable (optional) | Deploy API | Railway service names if not `api` / `worker` |
| `VERCEL_TOKEN` | secret | Deploy Admin App | vercel.com/account/settings/tokens |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | variable | Deploy Admin App | `cd web && npx vercel link`, then `web/.vercel/project.json` |
| `VERCEL_APP_URL` | variable | Deploy Admin App, Health | `https://<project>.vercel.app` (the production domain) |
| `RELEASE_PAT` | secret | Release | Fine-grained token for this repo, Contents: read and write (allowed to push to main if it is protected) |
| `SWAGGER_API_KEY` | secret | Publish OpenAPI | SwaggerHub → Settings → API key |
| `SWAGGERHUB_OWNER`, `SWAGGERHUB_API_NAME` | variable (optional) | Publish OpenAPI | default `redbonzai` / `lead-engine` |
| `PRODUCTION_HEALTH_SLACK_WEBHOOK_URL` | secret (optional) | Production Health | Slack incoming webhook |

The deploy jobs use GitHub **environments** `production` and `production-web`; add required reviewers there if deploys should need approval.

## Railway setup (once)

1. New project with services **api** and **worker** (both from this repo, Dockerfile build), plus **Postgres** and **Redis**.
2. api: config-as-code path `railway.json`; worker: `railway.worker.json` (starts `node dist/worker.js`).
3. Variables on both services: `NODE_ENV=production`, `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `REDIS_URL=${{Redis.REDIS_URL}}`, `APP_BASE_URL=<VERCEL_APP_URL>`, `CORS_ORIGINS=<VERCEL_APP_URL>`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SESSION_SECRET`, `SUPER_ADMIN_EMAILS`, `ADMIN_EMAIL_EXCEPTIONS`, `SERPER_API_KEY`, `S3_*` (production R2 bucket and token), `ANTHROPIC_API_KEY` and `EXTRACTION_MODEL`, `APOLLO_API_KEY`, `JOOBLE_API_KEY`, and `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`; the same value on both services; changing it means every mailbox connects again).
4. Both services: `RUN_MIGRATIONS=false` (migrations run in the Deploy API workflow before the new code starts).
5. Google Auth Platform → client → add the redirect URIs `<VERCEL_APP_URL>/api/v1/auth/google/callback` (sign-in) and `<VERCEL_APP_URL>/api/v1/outreach/mailboxes/google/callback` (mailboxes); Data Access → add the scopes `gmail.send` and `gmail.readonly`. Keep the audience *Internal* so the Gmail scopes need no Google verification.

## Deploying

Actions → **Deploy API (Railway)** → Run workflow (choose api and worker, api only, or worker only), then **Deploy Admin App (Vercel)**. Deploy the API first when a change touches both. `allow_red_ci` skips the green-CI requirement for emergencies.
