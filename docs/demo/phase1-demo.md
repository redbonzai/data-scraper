# Phase 1 demo — scaffold and core

## Run

```bash
docker compose up --build          # api applies migrations, worker starts
./scripts/phase1-demo.sh           # health, error shape, boundaries, contract, config
npm run web:dev                    # admin app on http://localhost:5173 → Dashboard shows System status
```

## What to check

| Check | Expected |
| ----- | -------- |
| `GET /api/health` | 200 `{"status":"ok","checks":{"database":"up","redis":"up","storage":"disabled"}}` |
| Stop Redis, call health | 503 with `"redis":"down"` |
| Worker logs | `Worker started`; outbox relay running every second |
| `npm run test:integration` | Outbox: rolled-back events never published; committed events published once; worker restart publishes backlog; handlers run once per event |
| Add `import … from "../pipeline/…"` inside `src/domains/leads/` | `npm run depcruise` fails with `no-cross-context-internals` |
| Admin app | Sidebar with Dashboard and Settings; later sections show their phase |
