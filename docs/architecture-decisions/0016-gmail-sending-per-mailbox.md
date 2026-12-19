# Decision 0016: Outreach is sent through each sender's own Gmail mailbox, paced by the worker, with replies and bounces read back

**Status:** Accepted · **Date:** 2026-12-18 · **Builds on:** [0013](./0013-one-to-one-outreach-through-gmail.md)

## Context

Task 5.4 produces approved drafts. Task 5.5 sends them. The owner decided (2026-12-18) that bstaley@ and support@warehousejobs.com are real Google Workspace user accounts and that **each mailbox connects itself**, rather than a Workspace admin granting a service account access to every user (domain-wide delegation). Replies must land in the sender's own inbox so they can answer them. Sending must stop when bounces go over 5% or a spam complaint arrives (plan.md).

## Decision

- **Connection:** the mailbox's owner signs in once from Settings → Mailboxes. OAuth authorization code flow with PKCE and a signed, 10-minute state cookie; scopes `gmail.send` and `gmail.readonly` only (no modify, no delete); `access_type=offline` for a refresh token. The callback checks that the Google account *is* the mailbox being connected and that the address is listed in a project's `outreach.senders`. It uses the Google OAuth client the app already has for sign-in (consent screen *Internal*), with a second redirect URI.
- **Tokens at rest:** the refresh token is encrypted with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`, 32 bytes, required in production) and never returned by the API. Access tokens are minted per call and never stored. Disconnecting revokes the token at Google and deletes it. A token Google refuses (or that can't be decrypted after a key change) marks the mailbox *Connect again*.
- **Sending is off until switched on** (`outreach.gmail.enabled` in providers.yaml), so mailboxes can be connected and test emails sent before anything goes out.
- **Pacing in the worker:** a tick every minute queues at most one draft per mailbox, only when the campaign is active and inside its send window (project `outreach.timezone`, default America/Chicago), under the campaign's daily cap and the mailbox's daily cap (`per_mailbox_daily_cap`, 400; Google allows 2,000), and at least `min_seconds_between_sends` (60) after that mailbox's last email. Several worker replicas are safe: the tick is a BullMQ job scheduler (one run per interval), send jobs are deduplicated by draft id, and each send claims its draft with a conditional update.
- **No double sends:** every email carries our own `Message-ID: <draft-id@sender-domain>`. A send that is retried after an unclear failure first searches the mailbox for that Message-ID.
- **Eligibility again at send time:** the rules of Decision 0013 run once more just before sending; a draft that no longer passes is cancelled with the reason.
- **The message:** plain text, UTF-8, the footer from Task 5.4, and `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 2369 / 8058). Header values can't contain line breaks, so draft text can't add headers.
- **Replies and bounces:** every `sync_every_minutes` (5) the worker reads each mailbox's Gmail history since the last run. A person's answer in a sent email's thread marks it *replied* (no more email to them, ever). Out-of-office and other automatic answers are ignored. A delivery failure (mailer-daemon/postmaster, `X-Failed-Recipients`, delivery-status reports) marks it *bounced* and puts the address on the do-not-contact list. When history has expired (Gmail keeps about a week), reading restarts from now and the gap is logged.
- **Stopping:** a campaign pauses itself, with the reason shown, when bounces exceed `bounce_pause_rate` (5%) of its sends once it has sent `bounce_pause_min_sent` (20). Gmail offers no per-message spam-complaint signal (Postmaster Tools reports domain-wide rates a day late), so a super admin records a complaint on the sent draft; that suppresses the address and pauses the campaign.

## Consequences

Email comes from a real person's mailbox, replies arrive where they're answered, and Lead Engine's access is limited to the two permissions it needs and can be revoked by the mailbox owner at any time (myaccount.google.com → Security → Third-party access) or from the app. Sending is slow by design: at most 60 emails an hour per mailbox. Spam complaints depend on someone noticing and recording them; watching Google Postmaster Tools for the domain is part of operating it. SPF, DKIM and DMARC for warehousejobs.com are prerequisites for go-live, outside the code.

## Alternatives rejected

Domain-wide delegation (a service account that can act as any user in the Workspace: far broader than needed); a transactional email service (mail would not come from the sender's mailbox and replies would need routing); `gmail.modify` to label or archive replies (more access than reading needs); sending inside the HTTP request when a draft is approved (no pacing, no retry, ties the request to Gmail's latency).
