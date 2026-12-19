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

## Addendum (2026-12-19): any job board, every job tied to an employer

The owner clarified: every search, general or directed, must end in a company with open warehouse jobs and a hiring contact to email, and no job board is excluded except where robots.txt or our own rules say so.

- **Any board.** A careers link to any other site is read: through the board's published listing API when it has one (Greenhouse, Lever, SmartRecruiters, Ashby, Workday — a fast path, not a limit), otherwise the way a directed search reads a site (`JobSourceDetector`: job sitemap, job links, structured job pages), and failing that the page itself. Directed searches and company jobs share the detector. At most `crawler.company_jobs.max_boards` boards are read per company.
- **Pages without structured data.** A job page with no schema.org `JobPosting` still yields a job when it reads like one (a heading and a call to apply); the title rules decide relevance as for any posting.
- **Search results on job boards** (triage decision `listing`) are read for jobs instead of being dropped (`JobListingFound`).
- **Every job is tied to an employer website**, or it isn't kept. The employer's domain comes from the posting (hiringOrganization sameAs/url), else from a company already in Lead Engine with the same name; both are free. The employer's site is then crawled, which reads its own jobs and finds its contacts. A job-board posting whose employer can't be found is skipped, and the read says how many.
- **Undated jobs are fresh for `max_age_days` from when we first saw them**, so open jobs on boards that show no date are leads too.
- **Guardrails.** Reading sites is bounded by robots.txt, polite crawling (one request at a time per site, crawl delay), the per-read limits, and the owner's exclusion of LinkedIn and social networks. CAN-SPAM governs the emails we send (one-to-one, footer, unsubscribe; Decision 0013), not which sites we read.
