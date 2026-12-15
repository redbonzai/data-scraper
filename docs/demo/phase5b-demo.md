# Phase 5b demo: a hiring contact for each fresh posting

Prerequisites: API and worker running with the Phase 5b migration applied; at least one directed search that found fresh postings (`docs/demo/phase5a-demo.md`). For a free run set `ENRICHMENT_FAKE=true` (Apollo answers with made-up people); for the real thing set `APOLLO_API_KEY` and keep the fake off.

1. **Settings → Providers → Apollo credits**: shows this month's spend against the cap (2,000) and *Fake Apollo* when the fake is on.
2. **Job postings**: the *Hiring contact* column. Fresh postings found after this release were looked up automatically; older ones show *Not looked up yet* and a *Find contact* button.
3. **Find hiring contacts** (top right): queues every fresh posting without a contact. Within a minute, rows fill in. Each shows who, their email and phone, where they came from (*On the posting*, *Company site*, *Apollo*, *Company inbox*) and the credits spent. *How it was looked up* lists every step.
4. **A posting Apollo can't help with**: *None found* with the reason (e.g. "Apollo has no recruiter, talent acquisition, hr manager or similar with a verified email at …"). *Try again* runs it once more.
5. **Credits**: open Settings → Providers again: the spend went up by about one per contact Apollo found, and each directed run's share is listed. Looking up a second posting from the same company in the same city spends nothing (cached).
6. **Suppression**: add the company's domain in Settings → Suppressions. Its hiring contacts change to *None found* with "Suppressed (domain on the do-not-contact list)".
7. **Gate checks**: `npm run test:cov`, `npm run test:integration` (fresh posting → Apollo fake → lead → suppression), `npm run test:e2e`. No test calls Apollo: `ENRICHMENT_FAKE` is forced in every test run.
