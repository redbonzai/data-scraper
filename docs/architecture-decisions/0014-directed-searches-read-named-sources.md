# Decision 0014: Directed searches read only named sources, through a feed where one exists

**Status:** Accepted · **Date:** 2026-12-15

## Context

The broad approach (Phase 3) searches the web and crawls whatever scores well. The owner also wants a directed approach: a hand-picked list of employers and job boards, read for warehouse jobs posted in the last 7 days, so their hiring contacts can be approached. The seven sites first named differ in how they can be read and in what their terms allow ([survey](../agent/analysis/job-source-survey.md)).

## Decision

- **Target sources** are named in the project YAML or added in the app. Nothing else is read, and no search credits are spent.
- **One adapter per way of reading**, behind the `JobSourceAdapter` port: published job APIs (Jooble, Greenhouse, Lever, SmartRecruiters), the JSON list behind iCIMS Jibe careers sites, and job pages with schema.org `JobPosting` data found through sitemaps or list pages. The worker **checks** each source before it can run: it finds the adapter (or verifies the one in the YAML), reads one sample posting and records *supported*, or *unsupported* with the reason.
- **Adapters that read a website are given only the robots-aware fetcher.** They have no other way to make a request.
- **Terms are recorded per source.** A source marked `restricted` is never contacted, not even for the check. Only a super admin can clear it, with a note saying on what basis; the decision is audit-logged and survives YAML reloads.
- **The posted date must come from the source.** Fresh means the last 7 calendar days in the project's time zone, today included, worked out on every read. "Last updated" (all Jooble offers) is stored separately and never treated as the posted date: such postings are *undated* and are not used for outreach.
- **The job title decides relevance** (`directed_searches.title_keywords`, `title_excludes`). The search-hit score from Phase 3 counts description words, which let in pharmacist and sales jobs whose text mentions warehouses.
- **Few requests:** sitemap dates and titles in URLs pick the pages worth opening, every URL read is remembered until it changes, each run has a request cap and the next run continues from there. Jooble requests are counted against its daily limit across all sources.

## Consequences

Runs are cheap, resumable and repeatable. Large employers rarely publish a hiring contact on the posting, so Task 5.3 (company pages, then Apollo) does most of that work. A posting seen on an employer's site and again through Jooble is two rows, since nothing reliable links them.

## Alternatives rejected

Serper `site:` searches (paid, incomplete and without reliable dates); treating "updated" as "posted" (would break the 7-day promise); reading sites whose terms prohibit it because robots.txt allows it.
