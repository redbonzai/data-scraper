# Domain Design — Lead Engine

Lead Engine follows the same domain-driven layout as orange-collar-jobs, openclaw-pilot and mechanic-dispatch: one bounded context per folder under `src/domains/`, a barrel per context, an owner per aggregate, and cross-cutting infrastructure in `src/core/`.

## Context map

```
Core flow (each arrow = a domain event through the outbox)

  discovery ──JobPostingFound──▶ jobs
  discovery ──SearchHitAccepted──▶ crawling ──PageFetched──▶ extraction ──FindingsExtracted──▶ leads
                                                                                            │
                                                     CompanyDiscovered / CompanyUpdated     ▼
                                                                                         pipeline ◀──▶ connectors ◀──▶ project sites (warehousejobs API)
Supporting:  projects · compliance · data-exchange · enrichment · admin-access
Read model:  reporting
Shared:      src/core (config, database + outbox, queue, storage, fetch, llm, google, auth, audit, error, validation, logging, health)
```

## Bounded contexts

| Context         | Kind               | Aggregate roots (cluster)                                                   | Publishes                                                        | Phase |
| --------------- | ------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----- |
| `admin-access`  | Generic            | AccessRule; AdminUser                                                       | `AccessRuleChanged`                                              | 2     |
| `projects`      | Supporting         | Project (config version, connector binding, regions)                        | `ProjectConfigChanged`                                           | 2     |
| `discovery`     | Core               | SearchProfile; SearchRun (+ SearchHit[]); TargetSource; DirectedRun         | `SearchHitAccepted`, `JobPostingFound`                           | 3, 5  |
| `jobs`          | Core               | JobPosting                                                                  | none                                                             | 5     |
| `crawling`      | Core               | Site (+ Page[], robots decision)                                            | `PageFetched`, `SiteBlocked`                                     | 3     |
| `extraction`    | Core               | Extraction (+ Finding[] with evidence quote, confidence)                    | `FindingsExtracted`                                              | 4     |
| `leads`         | Core               | Company (+ Location[], ContactPoint[], HiringSignal[]); Contact (+ ContactPoint[]) | `CompanyDiscovered`, `CompanyUpdated`, `CompaniesMerged`  | 4     |
| `compliance`    | Supporting         | SuppressionEntry; RegionPolicy                                              | `ContactSuppressed`                                              | 4     |
| `reporting`     | Read model         | none (no writes)                                                            | none                                                             | 5     |
| `pipeline`      | Core               | Pipeline (+ Stage[], field schema); Card (+ Activity[], Task[])             | `CardCreated`, `CardStageChanged`, `CardWon`, `CardLost`         | 6     |
| `data-exchange` | Supporting         | ImportJob; ExportJob                                                        | `ImportCompleted`, `ExportCompleted`                             | 5–7   |
| `connectors`    | Core               | ConnectorLink                                                               | `AccountLinked`, `CheckoutLinkIssued`, `OrderPaid`, `SubscriptionChanged` | 9 |
| `enrichment`    | Supporting         | EnrichmentLookup (cache + credit ledger); Apollo people search and reveal   | none (called by jobs for hiring contacts)                        | 5, 10 |

Phase 1 creates every context as an empty module with its barrel so boundaries are enforced from day one.

## How contexts talk

- **Synchronous reads** go through the owner's exported query service (`LeadsQueryService.getCompanySummary(id)`).
- **Asynchronous handoffs** go through domain events: the producer writes `OutboxEvent` in the same Prisma transaction; `OutboxRelay` publishes to the BullMQ `domain-events` queue; consumers register `@OnDomainEvent('<Name>')` handlers that are idempotent by event id. (Decision 0003)
- **Anti-corruption layer:** `connectors` translates project-site terms (warehousejobs Company/Package/Order/Subscription) into Lead Engine terms (Account/Product/Sale). Site types never leave `connectors/adapters/<site>/`.
- **Policy checks:** `compliance` is consulted before any contact is stored for a region, exported or synced to an outreach tool.

## Ubiquitous language

| Term           | Meaning                                                           | Don't say                    |
| -------------- | ----------------------------------------------------------------- | ---------------------------- |
| Project        | One onboarded site Lead Engine sells for (warehousejobs)          | tenant, client               |
| Access Rule    | An allowed sign-in domain or an email exception                   | whitelist, ACL               |
| Search Profile | Saved queries × locations with a schedule                         | search, campaign             |
| Search Hit     | One result URL from a search run                                  | result, link                 |
| Target Source  | An employer or job board an admin chose to read directly          | site, feed                   |
| Directed Run   | One pass over a target source for fresh postings                  | crawl, scrape                |
| Job Posting    | One opening at a company, found by a directed run                 | job, hiring signal           |
| Site           | A registrable domain we crawl                                     | website, domain record       |
| Finding        | One extracted value with its evidence quote and confidence        | data point, scrape           |
| Company        | A business, deduped globally by registrable domain                | lead, account, customer      |
| Contact        | A person at a company                                             | lead, prospect               |
| Contact Point  | One email, phone or social link, tied to a company or contact     | contact info                 |
| Hiring Signal  | Evidence the company hires warehouse or logistics roles           | job, posting                 |
| Card           | A company, contact or deal on a pipeline board                    | lead, deal (unless deal card)|
| Account        | The company as it exists in a connected project                   | customer, employer           |
| Product        | Something a project sells (a warehousejobs package)               | plan, package                |
| Sale           | A paid order on a card, reported by a connector                   | deal, conversion             |

## Folder layout (every context)

```
src/domains/<context>/
├── index.ts               ← barrel: module, public services, public types only
├── <context>.module.ts
├── <context>.tokens.ts    ← Symbol DI tokens (repositories, ports)
├── controllers/           ← thin, @Controller({ path, version: "1" })
├── services/              ← application services + public query service
├── domain/                ← entities, value objects, pure rules
├── repositories/          ← abstract repository classes
├── infrastructure/        ← Prisma repositories + *.mapper.ts
├── adapters/              ← provider adapters (when the context owns a port)
├── events/                ← published event types + subscribed handlers
├── dto/
└── types.ts
```

Tests mirror this under `test/unit/domains/<context>/`.
