# Phase 4a demo: what was found on each site, and the companies built from it

Prerequisites: the API and worker running (`docker compose up`), R2 configured (`S3_*` in `.env`), and some crawled sites from Phase 3. Pages crawled while storage was off can't be read: they show as *skipped*.

1. **Backfill** (Sites → *Backfill*): the preview counts sites to crawl (failed crawl, no pages, or pages crawled while storage was off), sites to read (stored but never read), and sites left alone (up to date, in progress, blocked by robots.txt). *Start backfill* queues the work; no search is repeated. From a shell: `npm run extract:pages` reads stored pages only. New crawls are read automatically.
2. **Sites → a site**: the *Extracted details* card lists company name, emails (role, generic or personal, other domain), phones (fax marked), addresses, social profiles, people and open roles. Each value shows the quote it came from, how it was read and on which page, with a confidence. *Re-extract* reads the stored pages again.
3. **Open company** (on the site, or **Companies** in the nav): contact points with evidence, people, locations (main one marked) and hiring signals. Filter the list by segment, email, phone and hiring.
4. **Region policy**: a UK or EU site shows *generic inboxes only*: info@ / enquiries@ are kept, named people and personal emails are not.
5. **Settings → Suppressions**: add an email or a domain. Within seconds the matching contact points show *suppressed*, and the company drops out of the *Email: yes* filter.
6. **Gate checks**: `npm run test:cov` (includes the extraction evaluation set: no false emails or phones), `npm run test:integration` (page → extraction → company → suppression), `npm run test:e2e`.
