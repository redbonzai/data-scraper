# Decision 0018: Outreach is company-first: every company shows its jobs and an emailable hiring contact, and Apollo spends need an admin's confirmation

**Status:** Accepted · **Date:** 2026-12-18 · **Builds on:** [0006](./0006-region-policy-eu-uk.md), [0013](./0013-one-to-one-outreach-through-gmail.md), [0015](./0015-hiring-contact-per-posting.md)

## Context

The purpose of Lead Engine for warehousejobs.com is to find companies that publish warehouse jobs and persuade them to post those jobs on warehousejobs.com. Until now only directed searches produced job postings; general searches produced companies and contact findings without jobs, and outreach worked from postings, so admins couldn't see clearly which companies and managers a campaign would email. The owner decided (2026-12-18) the answers below.

## Decision

- **Jobs for every company.** Jobs come from the pages we crawl (schema.org `JobPosting`, the careers page), from job boards the company's careers links point to, and, when an admin asks, from Apollo's organization job postings. All of them are job postings of the company.
- **Company first.** Companies and Job postings list companies; each opens to its jobs (all open jobs, the last 7 days marked) and its contacts. Outreach mentions only fresh jobs.
- **Emailable contact is mandatory.** A company can be emailed only through a named person with a hiring title and an Apollo-verified email at the company's own domain. Phone and LinkedIn are shown when known. **Exception:** EU/UK companies keep Decision 0006: their emailable contact is a recruiting inbox, never a named person. A company without an emailable contact is marked *Needs contact* and left out of outreach.
- **Recipients.** One main contact per company by default; other HR and warehouse-hiring people are listed, and an admin can tick them too.
- **Choosing.** Admins pick companies or contacts in the company list and add them to a campaign; the campaign shows its recipient list.
- **Apollo spends are approved.** Finding jobs (1–2 credits), finding a contact (1 credit per revealed email) and revealing a phone (8 credits when found) run only from a button that shows the estimated credits and the month's remaining balance and that an admin confirms. The server refuses an unconfirmed spend or one past `credits_per_month`, and audits each with the credits spent. Prices as published by Apollo on 2026-12-18 ([API pricing](https://docs.apollo.io/docs/api-pricing)); they live in providers.yaml so they can be updated without code.

## Consequences

Admins see exactly who gets each email and why, and Apollo credits are spent only where a person chose to. Fewer companies are emailable than before, because generic inboxes no longer count outside EU/UK; *Needs contact* makes that gap visible and one click from being closed. Crawls do more work (careers pages, job boards), bounded by the existing crawl budgets and robots.txt.

## Alternatives rejected

- **Look up every company in Apollo automatically:** spends credits on companies nobody will email.
- **Keep generic inboxes as a fallback everywhere:** the owner wants named hiring managers; generic inboxes stay only where the law points us to them (EU/UK).
