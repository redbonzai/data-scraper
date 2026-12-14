# Decision 0008: Serper as the search provider

**Status:** Accepted · **Date:** 2026-12-11

## Context

Google's Custom Search JSON API is closed to new customers and stops working on 2027-01-01. Bing Search API retired in August 2025.

## Decision

Use Serper as the default `SEARCH_PROVIDER` adapter. SerpApi and Brave adapters exist behind config flags as fallbacks. A monthly budget cap and per-second rate limit are enforced from `providers.yaml`.

## Consequences

A paid API key is required before Phase 3.

## Alternatives rejected

Google CSE (ending), Bing (retired), scraping search result pages directly (violates search engines' terms).
