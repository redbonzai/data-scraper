# Integration Testing Standard

- Real Postgres and Redis: `docker compose up -d postgres redis` locally; GitHub Actions service containers in CI.
- `TEST_DATABASE_URL` points at a separate database; `npm run test:integration` runs `prisma migrate deploy` against it first.
- Truncate every table in `beforeEach` with `truncateAllTables(prisma)` (`test/helpers/truncate.ts`), which reads table names from the database so new models are covered automatically.
- No mocks for Prisma, Redis or BullMQ. External providers use their fake adapters.
- Specs: `test/integration/**/*.integration.spec.ts`; config `test/jest-integration.json`; run serially (`--runInBand`).

Required integration coverage per phase gate:

- Repository implementations (Prisma) for every aggregate
- Outbox: record → relay → consumer; rollback never publishes
- Config loader against real files on disk
