# Architecture Decisions

Each file records one significant design choice: the context, what was decided, the consequences, and the alternatives rejected. Accepted decisions are never edited; a later decision supersedes them.

| # | Decision | Status |
| --- | ----- | ------ |
| [0001](./0001-rebuild-instead-of-refactor.md) | Rebuild instead of refactor | Accepted |
| [0002](./0002-prisma-over-typeorm.md) | Prisma 7 over TypeORM | Accepted |
| [0003](./0003-outbox-and-bullmq-for-domain-events.md) | Transactional outbox + BullMQ for domain events | Accepted |
| [0004](./0004-ports-and-adapters-for-providers.md) | Ports and adapters for external providers | Accepted |
| [0005](./0005-robots-txt-always-on.md) | robots.txt always honored | Accepted |
| [0006](./0006-region-policy-eu-uk.md) | Region policy for EU/UK personal data | Accepted |
| [0007](./0007-mailchimp-opted-in-only.md) | Mailchimp for opted-in contacts only; no cold email | Accepted |
| [0008](./0008-serper-search-provider.md) | Serper as the search provider | Accepted |
| [0009](./0009-environments-local-ci-production.md) | Environments: local, CI, production | Accepted |
| [0010](./0010-admin-app-spa-behind-same-origin-rewrite.md) | Admin app as a TanStack Router single-page app behind a same-origin rewrite | Accepted |
| [0011](./0011-planned-resumable-search-runs.md) | Planned, resumable search runs with a budget stop | Accepted |
| [0012](./0012-rule-extraction-and-rebuildable-companies.md) | Rule-based extraction first; companies rebuilt from findings | Accepted |
| [0013](./0013-one-to-one-outreach-through-gmail.md) | One-to-one B2B outreach to hiring contacts, through Gmail, approved by a person | Accepted |
| [0014](./0014-directed-searches-read-named-sources.md) | Directed searches read only named sources, through a feed where one exists | Accepted |
| [0015](./0015-hiring-contact-per-posting.md) | One hiring contact per fresh posting, found in a fixed order; Apollo paid only for verified work emails | Accepted |
| [0016](./0016-gmail-sending-per-mailbox.md) | Outreach sent through each sender's own Gmail mailbox, paced by the worker, replies and bounces read back | Accepted |
| [0017](./0017-automatic-mode.md) | Automatic mode earned by 25 human-approved sends, switched on by a super admin, off by anyone at once; daily summary to the sender | Accepted |
| [0018](./0018-company-first-directed-outreach.md) | Outreach is company-first: every company shows its jobs and an emailable hiring contact; Apollo spends confirmed by an admin | Accepted |

New decisions: copy the format of an existing one, number sequentially, never edit an accepted decision record's decision (supersede it with a new decision record).
