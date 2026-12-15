# Phase 5a demo: directed searches and job postings

Prerequisites: `JOOBLE_API_KEY` in `.env` (only for the Jooble sources); API and worker running (`docker compose up --build`). The new migration is applied when the API starts.

1. **Directed searches** (new in the menu): nine sources from the project YAML. Within a minute or two each shows *supported*, or *unsupported* with the reason. Target, FedEx and Trabajo.org show *Prohibits collection* and can't be run.
2. **Search now** on UPS (about half a minute), then H-E-B (about three) and DHL (about six: it reads up to 200 pages, two seconds apart). *Recent searches* counts new fresh jobs, undated, too old and not relevant.
3. **Job postings**: warehouse jobs posted in the last 7 days, today included. Filter by site, company, city or state, and whether the posting lists a contact. *No posted date* holds the Jooble listings.
4. Run UPS again: postings already read are skipped.
5. **Add site**: paste any careers page. The worker looks for a job feed or structured job pages and says what it found.
6. **Terms** (super admin): *Record a decision* on a source. Clearing it needs a basis, is audit-logged, and triggers a new check.
