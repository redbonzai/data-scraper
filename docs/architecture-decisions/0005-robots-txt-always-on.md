# Decision 0005: robots.txt always honored

**Status:** Accepted · **Date:** 2026-12-11

## Context

Ignoring robots.txt is not illegal in itself in the US, but courts and regulators treat it as evidence of bad faith; sites that disallow bots usually run bot protection anyway; and the pages Lead Engine needs (contact, about, careers) are rarely disallowed.

## Decision

The crawler always honors robots.txt and `Crawl-delay`, identifies itself as `LeadEngineBot/1.0 (+contact URL)`, limits per-domain concurrency to 1 with a minimum delay, and backs off on 429/503. There is no global off switch; a per-project override exists only for domains the owner allowlists in writing.

## Consequences

Some pages are unreachable; that is accepted. No CAPTCHA solving.

## Alternatives rejected

Configurable global off switch (rejected by the owner, 2026-12-11).
