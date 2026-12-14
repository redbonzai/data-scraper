# Decision 0007: Mailchimp for opted-in contacts only; no cold email

**Status:** Accepted · **Date:** 2026-12-11

## Context

Mailchimp's terms prohibit importing purchased, rented or scraped lists, including lists scraped from public websites. warehousejobs already syncs contacts to Mailchimp.

## Decision

Lead Engine syncs to Mailchimp only contacts with a recorded marketing opt-in. No cold-email tool is planned; the `outreach.cold_email` config slot stays disabled unless the owner decides otherwise. Unsubscribes and bounces flow back into suppression.

## Consequences

Outreach to new leads happens through sales calls, LinkedIn (per the pending LinkedIn decision) and replies, not bulk email.

## Alternatives rejected

Cold email through Mailchimp (violates its terms); a dedicated cold-email tool (owner declined, 2026-12-11).
