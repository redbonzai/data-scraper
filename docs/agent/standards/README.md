# Standards

| Area | Document |
| ---- | -------- |
| Core vs domains | [common/architecture.md](./common/architecture.md) |
| Modules, barrels, repositories, NestJS module design | [common/modules.md](./common/modules.md) |
| SOLID and Single Responsibility | [common/solid.md](./common/solid.md) |
| Canonical types | [common/canonical-types.md](./common/canonical-types.md) |
| TypeScript and imports | [common/typescript.md](./common/typescript.md) |
| Naming | [common/naming.md](./common/naming.md) |
| Security | [common/security.md](./common/security.md) |
| Scalability (queues, queries, provider quotas, load numbers) | [common/scalability.md](./common/scalability.md) |
| Usability and accessibility | [common/usability.md](./common/usability.md) |
| Anti-patterns (including Central config god-schema) | [common/anti-patterns.md](./common/anti-patterns.md) |
| Unit tests | [testing/unit.md](./testing/unit.md) |
| Integration tests | [testing/integration.md](./testing/integration.md) |
| E2E tests | [testing/e2e.md](./testing/e2e.md) |
| Web tests | [testing/frontend.md](./testing/frontend.md) |

Every change is checked against these pages through the Definition of Done in [`AGENTS.md`](../../../AGENTS.md#definition-of-done). Each standard ends with its known gaps: a gap is fixed by the task named there, never copied as a pattern.

Adapted from orange-collar-jobs' standards; Lead Engine-specific rules (DDD, outbox, data collection, outreach) take precedence where they differ.
