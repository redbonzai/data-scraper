# Decision 0015: One hiring contact per fresh posting, found in a fixed order; Apollo is paid only for verified work emails

**Status:** Accepted · **Date:** 2026-12-15

## Context

Directed searches (Decision 0014) find fresh warehouse postings, but most big-employer postings name nobody. Outreach (Tasks 5.4–5.6) needs one person or inbox per posting, with a phone for the call list where possible. The owner chose Apollo (Basic plan) for the cases the posting and the company's own site don't answer (owner decisions 9, 2026-12-15). Apollo's people search is free but returns no contact details; revealing a person costs about one credit, and credits are limited (30,000 a year).

## Decision

- **Order, first hit wins:** (1) the contact the posting names; (2) on the company's own site (Phase 4 extraction) a named person whose title is on the project's hiring-titles list, or a recruiting inbox (hr@, jobs@, careers@…); (3) Apollo; (4) the company's general inbox, or its main phone only. Every step tried is recorded on the result, in words, with the reason when nothing is found.
- **Apollo near the job:** people search on the company's domain for the project's titles (`hiring_contacts.titles`, most wanted first) with verified emails only, near the job's city, then its state, then anywhere. The best-ranked candidate is revealed; an email is used only when Apollo marks it verified and it is at the company's own domain. At most `max_reveals_per_posting` (2) reveals per posting.
- **Credits:** every Apollo call is stored in `enrichment_lookups`, which is both the cache (people searches for `cache_days`, 30; reveals for 180 days, so the same person is never paid for twice) and the ledger. Reveals stop for the calendar month (UTC) at `credits_per_month` in providers.yaml (2,000); the Providers page and `GET /v1/enrichment/usage` show the spend, per directed run.
- **No company-name lookup:** Apollo's organization search also costs credits, and every fresh posting today has a company domain (Jooble postings carry no posted date, so they are never fresh). A posting without a domain records "no company website" instead.
- **What is kept:** posting and Apollo contacts become Lead Engine contacts (`source` = `posting` or `enrichment`) under the region policy (Decision 0006) and the suppression list; a rebuild from the company's site never deletes them. A suppression added later clears the hiring contact at once.
- **When:** a fresh posting is queued for a lookup as soon as it is stored (worker queue `hiring-contacts`, retried on rate limits); admins can look up all fresh postings, or one again, from the Job postings page. Tests and local development use a fake Apollo (`ENRICHMENT_FAKE`, refused in production; forced in every test run).

## Consequences

Most fresh postings get a named recruiter or HR contact with a verified work email, at about one credit each, without anyone researching by hand. Apollo's data is not always current; every contact keeps where it came from, and outreach is approved by a person until automatic mode is switched on (Task 5.6). Postings from big employers in many cities spend credits per city; the monthly cap bounds that.

## Alternatives rejected

Apollo first for every posting (spends credits on companies whose site already names a recruiter); revealing every candidate (credits on people who aren't the hiring contact); accepting unverified emails (bounces hurt warehousejobs.com's sending reputation); Apollo's organization search to find domains from company names (credits for postings that are never fresh today).
