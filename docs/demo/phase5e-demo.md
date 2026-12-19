# Phase 5e demo: automatic mode and the daily summary

Prerequisites: everything in `docs/demo/phase5d-demo.md` working (a connected mailbox, `outreach.gmail.enabled: true`, the Phase 5e migration applied, API and worker restarted). Locally use `GMAIL_FAKE=true`: nothing leaves your machine.

1. **Not ready yet.** Sign in as a super admin. **Outreach → Campaigns** → *Switch to automatic…* on a campaign with few sends. The panel shows emails approved by a person and sent ("4 of 25 needed"), the bounce, reply and unsubscribe rates, and what is missing. *Switch to automatic* is disabled. A regular admin doesn't see the button at all.
2. **Earn it.** Approve and send at least 25 emails in that campaign (Approval queue). Emails approved by the system later never count.
3. **Switch on.** Open the panel again: no reasons, the rates shown. *Switch to automatic*. The card now says "Automatic since … switched on by …" and the badge reads *automatic*. **Settings → Audit log** has `outreach.campaign.automatic_on` with the rates.
4. **It runs.** Within 30 minutes the worker drafts new fresh postings for the campaign. They appear under **Approval queue → Approved**, reviewed by `system:automatic`, and go out inside the send window under the daily cap, one a minute. Contacts that fail the rules (do-not-contact, EU/UK person addresses, replied, recently emailed) are skipped exactly as when a person creates drafts.
5. **Daily summary.** After 17:00 America/Chicago on a day something happened, the sender's inbox has "Lead Engine today: N sent, M replies" from their own mailbox, with per-variant lines while the A/B test runs and the number waiting for approval. **Settings → Mailboxes** shows "Last daily summary sent for <day>". No email on a quiet day.
6. **Switch back.** Sign in as any admin. *Switch back to approval* and confirm. The card says how many unsent drafts went back to the approval queue; they appear under **Pending**. Nothing more is sent without a person. Audit: `outreach.campaign.automatic_off`.
7. **Auto-pause ends it too.** With the campaign in automatic mode, record a spam complaint on one sent draft (super admin). The campaign pauses with the reason, automatic mode is off, and activating it again resumes in approval mode.

Automated version: `npm run test:integration -- outreach-automatic` runs steps 3–6 on a fake clock over five days (Friday to Wednesday).
