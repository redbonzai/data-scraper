# Phase 5d demo: sending through Gmail, replies and bounces

Prerequisites: API and worker running with the Phase 5d migration applied; a campaign with approved drafts (`docs/demo/phase5c-demo.md`).

**Without Google (free, local):** set `GMAIL_FAKE=true` in `.env` and restart the API and worker. Connecting skips Google and nothing leaves your machine.
**With Google:** in the Google OAuth client add the redirect URI `${APP_BASE_URL}/api/v1/outreach/mailboxes/google/callback` and the scopes `gmail.send` and `gmail.readonly` (consent screen *Internal*); set `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`).

1. **Settings → Mailboxes** lists each sender from the project files. A yellow note says sending is switched off.
2. **Connect mailbox** for bstaley@: sign in to Google *as that mailbox* and allow both permissions. You come back to the page with "is connected". Signing in as a different account comes back with "You signed in to a different Google account" and connects nothing.
3. **Send me a test email**: a short email arrives in your own inbox from that mailbox. Check its headers: From is the mailbox, there is no tracking.
4. Switch sending on: `outreach.gmail.enabled: true` in `config/providers.yaml`, restart the worker.
5. **Outreach → Campaigns**: within a minute (inside the campaign's send window, America/Chicago) the first approved draft is sent; then one a minute per mailbox. The campaign shows sent, replied, opened, bounced and unsubscribed. **Approval queue → Sent** shows each email with *sent* and the time.
6. Open the email in the recipient's inbox: Gmail offers *Unsubscribe* next to the sender (the one-click header). Using it puts the address on the do-not-contact list.
7. **Reply** from the recipient's account: within 5 minutes the draft shows *replied*, and that address is never emailed again. An out-of-office answer is ignored.
8. **Bounce**: approve a draft to a non-existent address at a real domain; after the bounce arrives the draft shows *bounced*, the address is on the do-not-contact list, and with enough bounces (over 5% of at least 20 sent) the campaign pauses itself with the reason.
9. **Complaint** (super admin): on a sent draft, *Record spam complaint* suppresses the address and pauses the campaign.
10. **Disconnect** removes Lead Engine's access at Google; approved drafts from that sender wait until it's connected again.
11. **Gate checks:** `npm run test:cov`, `npm run test:integration` (connect → draft → approve → send → reply → bounce on a real database with the fake Gmail), `npm run test:e2e` (mailbox routes, CSRF, super-admin complaint, security headers), `npm test` in `web/`.
