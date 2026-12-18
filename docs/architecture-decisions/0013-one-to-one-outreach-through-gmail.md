# Decision 0013: One-to-one B2B outreach to hiring contacts, through Gmail, approved by a person

**Status:** Accepted · **Date:** 2026-12-15 · **Narrows:** [0007](./0007-mailchimp-opted-in-only.md) (Mailchimp stays opted-in only)

## Context

Decision 0007 kept all marketing email to opted-in contacts through Mailchimp and ruled out cold email. On 2026-12-14 the owner revised owner decision 1: warehousejobs.com may write one-to-one to the hiring contact of a fresh warehouse posting (Decision 0015), from a real mailbox (bstaley@ or support@warehousejobs.com), about that posting. This is business-to-business email to a work address about a job the company itself just advertised. CAN-SPAM applies (honest sender and subject, postal address, reason, a working opt-out honoured at once); EU/UK personal data stays out (Decision 0006).

## Decision

- **Scope:** one email per contact per company, about the company's fresh postings (several jobs, one email). Never to opted-in lists (that stays Mailchimp, Decision 0007), never bulk, never a contact who replied, unsubscribed or was emailed within `outreach.recontact_days` (30).
- **Eligibility in one place** (`outreach/domain/eligibility.ts`): no email; email or domain on the do-not-contact list; a named person in a generic-inbox-only region; ever replied; already in the campaign; emailed recently; no fresh job. Checked when a draft is created, again when it is approved (a suppressed contact's draft is cancelled), and again before sending (Task 5.5).
- **A person approves every email** (`mode = approval`). Automatic mode exists only after a super admin switches it on (Task 5.6).
- **Every email carries a footer the template cannot remove:** sender, warehousejobs.com, the postal address (`outreach.postal_address` in the project config; a campaign can't be activated without it), why it was sent (the posting), and a one-click unsubscribe link. The link is signed (HMAC with `SESSION_SECRET`), needs no sign-in, works as RFC 8058 one-click, and adds the address to the do-not-contact list immediately. The media kit goes as a tracked link, not an attachment.
- **Claude's personal paragraph is grounded and checked:** 2–3 sentences about the role and place, using only the posting and the campaign's sales copy. It is refused (and the template sent alone) if it has a link, address, phone number, placeholder, greeting or sign-off, is too long, or contains a number that is not in the sources.
- **A/B test:** variant A is the template only, B the template plus the paragraph. The variant comes from a hash of campaign and address, so a contact keeps it across retries. A super admin ends the test by choosing the variant every later draft uses.
- **Calls:** contacts with a business phone go on a call list with plain talking points. A person places every call; "do not call" suppresses the number.

## Consequences

Outreach is personal, few and traceable: each email names a real job, every action is audit-logged, and an opt-out takes effect before the next draft. The approval queue costs a person's time until the campaign earns automatic mode. Sending through Gmail (Task 5.5) keeps replies in Brian's and Support's own inboxes and needs SPF, DKIM and DMARC on warehousejobs.com.

## Alternatives rejected

Mailchimp or a bulk sender for this (those lists are opted-in only, and bulk tools are built for volume, not one-to-one); attaching the media kit (attachments hurt deliverability and can't be tracked); letting Claude write the whole email (harder to review, more room for claims the sales copy doesn't make); random A/B assignment at send time (a retry could switch a contact's variant).
