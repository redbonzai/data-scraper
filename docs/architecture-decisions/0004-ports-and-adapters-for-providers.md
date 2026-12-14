# Decision 0004: Ports and adapters for external providers

**Status:** Accepted · **Date:** 2026-12-11

## Context

Search, LLM, enrichment, Sheets and project connectors are external services that will change (Google CSE ends 2027-01-01; Bing already retired).

## Decision

The context that needs a provider owns the port (interface + `Symbol` token) and keeps adapters in `adapters/`, as mechanic-dispatch's `repair-apis` does. Generic transport (HTTP fetch, LLM client, Google API client) lives in `core/`. Every port has a fake adapter for tests.

## Consequences

Switching providers is a YAML change plus, at most, one adapter. Contract tests run against every adapter.

## Alternatives rejected

Calling SDKs directly from services (hard to test, vendor lock-in).
