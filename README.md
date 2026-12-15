# Lead Engine

Reusable lead discovery and sales-pipeline service. It searches the web for businesses that match a project's market, crawls their sites politely, extracts company and contact data with provenance, and runs them through configurable drag-and-drop pipelines. First project: **WarehouseJobs.com**.

- Rules: [`CLAUDE.md`](./CLAUDE.md) · Agents: [`AGENTS.md`](./AGENTS.md) · Plan: [`docs/plan.md`](./docs/plan.md)
- API contract: [`docs/api/openapi.yaml`](./docs/api/openapi.yaml) · Architecture decisions: [`docs/architecture-decisions/`](./docs/architecture-decisions/)
- Domain design (bounded contexts): [`docs/agent/analysis/domain-design.md`](./docs/agent/analysis/domain-design.md)
- Configuration: [`config/README.md`](./config/README.md)
- CI/CD, deploys and required secrets: [`docs/ci-cd.md`](./docs/ci-cd.md)
- Demos: [Phase 1](./docs/demo/phase1-demo.md) · [Phase 2: Google sign-in setup](./docs/demo/phase2-demo.md) · [Phase 3: searching and crawling](./docs/demo/phase3-demo.md) · [Phase 4: extracted details and companies](./docs/demo/phase4-demo.md) · [Phase 5a: directed searches and job postings](./docs/demo/phase5a-demo.md)
- Pre-rebuild code (reference only): [`legacy/`](./legacy/)

## Quick start (Docker)

```bash
cp .env.example .env          # fill GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / SESSION_SECRET for sign-in (Phase 2)
docker compose up --build     # postgres + redis → api (applies migrations) → worker
curl localhost:3000/api/health
```

## Local development (Node 22+, npm)

```bash
docker compose up -d postgres redis
cp .env.example .env
npm install                   # also runs prisma generate
npm run db:migrate:dev
npm run start:dev             # API on :3000
npm run start:worker:dev      # worker (outbox relay + event handlers)
npm --prefix web install && npm run web:dev   # admin app on :5173 (proxies /api to :3000)
```

## Running a search from the command line

```bash
npm run search:run -- "Test run (5 metros)"   # needs the worker running; SEARCH_FAKE=true for a free offline run
npm run extract:pages                         # read stored pages crawled before extraction existed (--force to redo all)
```

## Quality gates

```bash
npm run format:check && npm run lint && npm run type-check
npm test                      # unit (≥ 90% coverage with npm run test:cov)
npm run test:integration      # real Postgres + Redis (TEST_DATABASE_URL)
npm run test:e2e && npm run contract:check
npm run depcruise             # bounded-context boundaries
npm run api:validate && npm run config:check
```

## Deployment (production only; no staging — Decision 0009)

| Service | Platform | Config |
| ------- | -------- | ------ |
| API | Railway (Dockerfile, applies migrations on start) | `railway.json` |
| Worker | Railway (same image, `node dist/worker.js`) | `railway.worker.json` |
| Postgres, Redis | Railway plugins | `DATABASE_URL`, `REDIS_URL` |
| Admin app | Vercel (`web/`, rewrites `/api/*` to the Railway API) | `web/vercel.json` |
| Object storage (Phase 3+) | Cloudflare R2 | `S3_*` variables |

Billed production services are created only with the owner's approval.
