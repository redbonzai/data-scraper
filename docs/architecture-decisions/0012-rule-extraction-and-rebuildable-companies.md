# Decision 0012: Rule-based extraction first; companies rebuilt from findings

**Status:** Accepted · **Date:** 2026-12-14

## Context

Crawling stores up to six pages per site in R2. The admin needs to see what was found on each site (emails, phones, addresses, social profiles, people, open roles) and to work with companies, not pages. An LLM can read pages better than rules, but costs money per page and needs an evaluation set before it is trusted (Phase 4b). Sites change, extractors improve and suppressions arrive at any time, so derived data must be safe to recompute.

## Decision

- **Extraction is a separate step on stored HTML.** `PageFetched` triggers extraction in the worker; nothing is fetched again. One `page_extractions` row per (page, method): `rules` now, `llm` later. A page is re-read only when its content hash or the extractor version (`rules-1`) changes, or when forced (admin "Re-extract", `npm run extract:pages`).
- **Every finding keeps evidence**: the text around the value (≤ 200 chars), the method (JSON-LD, microdata, mailto, tel, anchor, meta, title, text), a confidence, and the pages it was seen on. Structured data and links score higher than text patterns; values are normalised (lower-case email, E.164 phone, canonical profile URL).
- **Precision over recall.** Junk is filtered at the source (no-reply inboxes, tracking hashes, image names like `logo@2x.png`, share widgets, posts, invalid numbers). An evaluation set of real page shapes (`test/fixtures/extraction`) runs in CI and fails on any false email or phone.
- **A company is a projection of its site's findings.** `FindingsExtracted` rebuilds the company for that site: one transaction, serialised per domain with `pg_advisory_xact_lock`, idempotent. Rows from earlier scrapes that the site no longer shows are removed; manual, CSV, extension and enrichment rows are never touched by a rebuild. Hiring signals are kept as history (`lastSeenAt`).
- **Region policy is applied when the company is built** (Decision 0006). Country comes from addresses, then phone numbers, then a country-code domain. In an enabled `full` region everything is kept; otherwise only generic inboxes (info@, hr@, sales@…) and company-level data are kept, and no named people. Unknown country is conservative, except a site with a +1 number on a generic domain is treated as US. With several projects, the strictest wins.
- **Suppression wins everywhere.** Adding an email, phone or domain emits `SuppressionAdded`, which flags existing contact points (and people) at once; every rebuild consults the list, so a suppressed value stays suppressed.

## Consequences

The admin sees findings with their evidence under each site, and companies fill in automatically after each crawl. Improving a rule is a version bump plus `npm run extract:pages`. Rules miss things an LLM would find (names in prose, addresses outside the US pattern); Phase 4b adds the LLM method beside the rules, measured against the same evaluation set.

## Alternatives rejected

LLM-only extraction (cost and unmeasured precision on day one); extracting during the crawl (couples politeness to parsing, and re-extraction would need re-fetching); merging findings into companies incrementally (order-dependent and hard to undo; a rebuild is simpler and correct).
