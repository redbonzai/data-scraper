# Phase 5.7a demo: every search resolves to warehouse jobs tied to an employer

Prerequisites: API and worker running with the Phase 5.7a migration applied; at least one general search run whose sites have been crawled (`docs/demo/phase3-demo.md`). Locally, `ENRICHMENT_FAKE=true` uses a fake Apollo that spends nothing.

1. **Companies crawled before this change.** **Job postings → Read all companies' jobs.** The note says how many companies are being read. Each one takes a few polite requests (robots.txt and the crawl delay apply).
2. **A company's jobs.** Open **Companies → a company with a careers page**. The **Jobs** card lists its open warehouse jobs, newest first, with *fresh* on those from the last 7 days, and where each was found (*Company site*, *Greenhouse: acme*, *Workday: acme/External*, …).
3. **Where each source got to.** Under "Last read …" each source has a line: *read*, *read in part* (more job pages than `max_job_pages`, or more board pages than `max_board_requests`), *couldn't be read* (with the reason, e.g. robots.txt), or *no jobs found*. Any board a careers link points at is tried (iCIMS, Taleo, a company's own hiring site, …), not only ones with a published feed.
4. **New crawls.** Run a general search: when each site's crawl finishes, its jobs appear on the company within a minute or two, without doing anything.
5. **Read again.** **Read jobs again** on the company: jobs it still lists stay (same rows), ones a complete read no longer lists drop off (filter **Job postings → Found on** and **Status** through the API to see closed ones).
6. **Apollo, on request.** On a company with no jobs found, **Find jobs in Apollo…** shows "This uses 2 Apollo credits. 1,988 of 2,000 left this month." Nothing is spent until you press **Find jobs in Apollo (2 Apollo credits)**. Then: "Apollo listed N jobs; K warehouse-related kept. 2 Apollo credits used." Asking again the same day costs nothing. **Settings → Audit log** shows `jobs.apollo_company_jobs` with the credits.
7. **Limits.** Set `credits_per_month` below what is used: the button explains the cap and offers nothing to confirm.
8. **Job-board search results.** Run a general search whose results include job boards. Their jobs appear on **Job postings** with *Found on: Job boards* and a source like "Search result: www.example-board.com", each under its employer; the employers' sites are crawled next and show up under **Companies** with their own jobs. Jobs whose employer website couldn't be found are skipped and counted on the read.
9. **Undated jobs.** A job whose source shows no date is listed under *Last 7 days* for a week from when it was first seen.
10. **Job postings.** **Found on: Company sites / Job boards / Apollo** filters by origin. A posting a directed search found keeps its source even when the company's own read finds it too.

Automated version: `npm run test:integration -- company-jobs`.
