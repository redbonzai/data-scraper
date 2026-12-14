# Decision 0006: Region policy for EU/UK personal data

**Status:** Accepted · **Date:** 2026-12-11

## Context

GDPR covers names, work emails and phone numbers of individuals at companies, even when public. The Dutch DPA (2024) treats commercial scraping as almost always unlawful.

## Decision

Launch with the Americas. For EU/UK sites, store company-level facts and generic inboxes (jobs@, hr@, info@) only; named people only by manual entry or GDPR-compliant enrichment, after counsel signs off. Every contact carries `country` and `lawfulBasis`; a global suppression list and a 12-month retention limit apply. The `compliance` context's RegionPolicy is consulted before storing personal data.

## Consequences

EU/UK lead volume is lower until enablement.

## Alternatives rejected

Collecting everything and filtering at send time (stores data with no lawful basis).
