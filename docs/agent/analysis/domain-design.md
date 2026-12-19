# Domain Design — Lead Engine

Lead Engine follows the same domain-driven layout as orange-collar-jobs, openclaw-pilot and mechanic-dispatch: one bounded context per folder under `src/domains/`, a barrel per context, an owner per aggregate, and cross-cutting infrastructure in `src/core/`.

## Context map

```
Core flow (each arrow = a domain event through the outbox)

  discovery ──JobPostingFound / JobListingFound──▶ jobs ──(queue: hiring-contacts)──▶ enrichment (Apollo)
                                                    jobs ──(employer found)──▶ crawling (register the employer's site)
                                   │
                                   └──(read: fresh postings + hiring contacts)──▶ outreach ──▶ Gmail (Task 5.5)
  discovery ──SearchHitAccepted──▶ crawling ──PageFetched──▶ extraction ──FindingsExtracted──▶ leads
                                      └──SiteCrawled──▶ jobs ──(queue: company-jobs: careers page, job pages, job boards)
                                                         jobs ──(admin-confirmed spend)──▶ enrichment (Apollo company jobs)
                                                                                            │
                                                     CompanyDiscovered / CompanyUpdated     ▼
                                                                                         pipeline ◀──▶ connectors ◀──▶ project sites (warehousejobs API)
Supporting:  projects · compliance · data-exchange · enrichment · admin-access
Engagement:  outreach (reads jobs, leads, compliance, projects; writes suppressions through compliance)
Read model:  reporting
Shared:      src/core (config, database + outbox, queue, storage, fetch, llm, auth, audit, error, validation, logging, health)
```

## Bounded contexts

| Context         | Kind               | Aggregate roots (cluster)                                                   | Publishes                                                        | Phase |
| --------------- | ------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----- |
| `admin-access`  | Generic            | AccessRule; AdminUser                                                       | `AccessRuleChanged`                                              | 2     |
| `projects`      | Supporting         | Project (config version, connector binding, regions)                        | `ProjectConfigChanged`                                           | 2     |
| `discovery`     | Core               | SearchProfile; SearchRun (+ SearchHit[]); TargetSource; DirectedRun         | `SearchHitAccepted`, `JobListingFound`, `JobPostingFound`        | 3, 5  |
| `jobs`          | Core               | JobPosting (origin: directed, company site, job board, Apollo); CompanyJobRead | none (consumes `JobPostingFound`, `JobListingFound`, `SiteCrawled`) | 5     |
| `crawling`      | Core               | Site (+ Page[], robots decision)                                            | `PageFetched`, `SiteCrawled`, `SiteBlocked`                      | 3     |
| `extraction`    | Core               | Extraction (+ Finding[] with evidence quote, confidence)                    | `FindingsExtracted`                                              | 4     |
| `leads`         | Core               | Company (+ Location[], ContactPoint[], HiringSignal[]); Contact (+ ContactPoint[]) | `CompanyDiscovered`, `CompanyUpdated`, `CompaniesMerged`  | 4     |
| `compliance`    | Supporting         | SuppressionEntry; RegionPolicy                                              | `ContactSuppressed`                                              | 4     |
| `reporting`     | Read model         | none (no writes)                                                            | none                                                             | 5     |
| `pipeline`      | Core               | Pipeline (+ Stage[], field schema); Card (+ Activity[], Task[])             | `CardCreated`, `CardStageChanged`, `CardWon`, `CardLost`         | 6     |
| `data-exchange` | Supporting         | ImportJob; ExportJob                                                        | `ImportCompleted`, `ExportCompleted`                             | 5–7   |
| `connectors`    | Core               | ConnectorLink                                                               | `AccountLinked`, `CheckoutLinkIssued`, `OrderPaid`, `SubscriptionChanged` | 9 |
| `enrichment`    | Supporting         | EnrichmentLookup (cache + credit ledger); Apollo people search and reveal, company lookup and job list | none (called by jobs; paid actions take a confirmed estimate) | 5, 10 |
| `outreach`      | Core               | Campaign; Draft (one per contact per campaign, A/B variant, review and send state, tracking); Call (call-list entry); Mailbox (a sender's connected Gmail, token encrypted) | none (sending, replies and bounces are internal; suppressions go through compliance) | 5     |

Phase 1 creates every context as an empty module with its barrel so boundaries are enforced from day one.

## How contexts talk

- **Synchronous reads** go through the owner's exported query service (`LeadsQueryService.getCompanySummary(id)`).
- **Asynchronous handoffs** go through domain events: the producer writes `OutboxEvent` in the same Prisma transaction; `OutboxRelay` publishes to the BullMQ `domain-events` queue; consumers register `@OnDomainEvent('<Name>')` handlers that are idempotent by event id. (Decision 0003)
- **Anti-corruption layer:** `connectors` translates project-site terms (warehousejobs Company/Package/Order/Subscription) into Lead Engine terms (Account/Product/Sale). Site types never leave `connectors/adapters/<site>/`.
- **Policy checks:** `compliance` is consulted before any contact is stored for a region, exported or synced to an outreach tool. `outreach` runs its eligibility rules (`outreach/domain/eligibility.ts`) on top of it when drafting, approving and sending, and adds suppressions through `SuppressionsService` (unsubscribe, do not call), never by writing compliance tables.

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
| Hiring Contact | The person or inbox to approach about one job posting, with where it came from | recruiter (unless it is one), lead |
| Campaign       | A sender, template, sales copy, media kit and schedule for outreach | sequence, blast               |
| Draft          | One email to one contact about their company's fresh jobs, waiting for or past review | message, email (before it is sent) |
| Approval Queue | Drafts waiting for a person to approve, edit or reject             | inbox, outbox                |
| Variant        | A (template only) or B (template plus Claude's personal paragraph), fixed per contact | version, test group |
| Call List      | Contacts with a business phone, with talking points and an outcome  | dialer                       |
| Do-not-contact list | Suppressed emails, phones and domains, checked everywhere     | blacklist, blocklist         |
| Mailbox        | A sender's own Gmail account, connected by its owner, that outreach is sent from and replies arrive in | inbox, account, integration |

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
