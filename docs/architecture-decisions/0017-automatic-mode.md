# Decision 0017: Automatic mode is earned by a campaign's own record, switched on by a super admin, and switched off by anyone at once

**Status:** Accepted · **Date:** 2026-12-18 · **Builds on:** [0013](./0013-one-to-one-outreach-through-gmail.md), [0016](./0016-gmail-sending-per-mailbox.md)

## Context

Task 5.6 lets a campaign send without a person approving each email. Decision 0013 made human approval the default because these are cold emails from a real person's mailbox: a bad template or a bad contact source damages the sender's domain reputation, and that is slow to repair. Automatic mode must therefore be earned, must keep every rule that approval mode has, and must be easy to stop.

## Decision

- **Who and when:** only a super admin can switch a campaign to automatic, and only when it is active, sending is on (`outreach.gmail.enabled`), the sender's mailbox is connected, it has at least `outreach.automatic.min_approved_sends` (25) sent emails **that a person approved**, and its bounce rate is under `bounce_pause_rate`. Emails the system approved never count towards the 25. The admin app shows the bounce, reply and unsubscribe rates and every unmet condition before the switch; the server checks all of them again at the moment of the switch (the page may be stale). The switch is audited with the rates it was made on (`outreach.campaign.automatic_on`).
- **What automatic does:** every `outreach.automatic.draft_every_minutes` (30) a worker job scheduler queues one draft-generation job per automatic campaign. The job id carries the campaign and the time slot, so several worker replicas queue it once; a generation already running is not doubled. New drafts pass the same eligibility rules (Decision 0013) and are approved by `system:automatic`. Drafts a person had not yet reviewed stay for a person. Sending is unchanged (Decision 0016): window, campaign and mailbox caps, pacing, and eligibility checked again just before each send.
- **Stopping:** any admin can switch back to approval; it takes effect at once. Unsent drafts that the system approved go back to the approval queue (`reviewedBy` cleared), and the sender refuses a system-approved draft whose campaign is no longer automatic, even one already picked up. An automatic pause (bounces, a recorded spam complaint) also ends automatic mode, so a paused campaign is never resumed into automatic by activating it again.
- **Daily summary:** once a day, after `outreach.gmail.daily_summary_hour` (17:00) in the project's time zone and only on days with activity, each connected sender gets an email from their own mailbox to their own mailbox: sent, replies, unsubscribes and bounces per campaign, per A/B variant while the test runs, and the number waiting for approval. The day is claimed in the database before sending, so replicas and retries send it at most once; a failed send is recorded on the mailbox and not retried that day.

## Consequences

A campaign that has shown a good record for 25 human-approved sends can run unattended within the same limits, and the people who own the mailbox see what it did every evening. Mistakes are bounded by the daily cap, the bounce auto-pause and the one-click switch back. Automatic mode makes no new Claude or Apollo spend possible beyond what draft creation already does; those stay under their monthly caps. The 25-send threshold and the 30-minute cadence are configuration, not code.

## Alternatives rejected

- **Any admin can switch on:** the decision affects the sender's domain reputation; it stays with super admins, like ending the A/B test.
- **Count system-approved sends towards readiness:** a campaign switched off and on again would requalify itself.
- **Leave system-approved drafts approved after switching off:** they would go out without a person having seen them, which is what switching off is meant to stop.
- **A summary every day even with nothing sent:** noise in the sender's inbox teaches them to ignore it.
