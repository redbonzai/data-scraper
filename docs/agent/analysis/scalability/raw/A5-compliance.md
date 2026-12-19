# A5 — Compliance rules in one place, and config drift (Phase 4)

**Agent:** A5 Maintenance & security  
**Scope:** Compliance rules in one place (robots.txt, CAN-SPAM footer, EU/UK generic inboxes, outreach eligibility) and YAML vs Zod vs generated JSON Schema drift.  
**Read-only** except this file.  
**Calibration:** `src/domains/projects/domain/project-config.schema.ts` (256 lines). Ask of every file: **is this another `project-config.schema.ts`?**  
**Load:** 500–1,000 leads/week and 1 project now; 10,000 leads/week and 10+ projects later.  
**Verified:** every finding below is `Suspected` until Phase 5.  
**Prior IDs:** Phase 1–2 already recorded the EU/UK Zod-only lock (`P1-A1-004`, `P2-A2-011`), missing-`companyId` fail-open (`P1-A1-009`), stale `Company.personalData` (`P1-A1-018`), and approve skipping `checkEligibility` (`P2-A2-012`). This pass re-reads the current lines and files Phase 4 IDs. It does not treat those as new discoveries.

---

## Files read

Required first:

- `src/domains/projects/domain/project-config.schema.ts` (EU/UK refine L164–171)
- `docs/agent/standards/common/anti-patterns.md` (Central config god-schema, item 3)
- `docs/architecture-decisions/0005-robots-txt-always-on.md`, `0006-region-policy-eu-uk.md`, `0013-one-to-one-outreach-through-gmail.md`, `0014-directed-searches-read-named-sources.md`
- `CLAUDE.md` Data Collection Rule and Outreach Rule

Assigned (~25):

- `src/domains/compliance/domain/region-policy.ts`
- `src/domains/compliance/domain/suppression.ts`
- `src/domains/outreach/domain/eligibility.ts`
- `src/domains/outreach/services/drafts.service.ts` (create L138–148; approve L217–263; policy L371–386)
- `src/domains/outreach/services/sending.service.ts` (recheck L254–282)
- `src/core/fetch/polite-fetch.service.ts`
- `src/core/config/providers.schema.ts` (`respect_robots_txt` L179)
- `config/providers.yaml`
- `config/projects/warehousejobs.yaml`
- `config/schema/project.schema.json`
- `scripts/check-config.ts`
- `src/domains/outreach/domain/message.ts` (no footer; footer lives in `render.ts`)
- `test/unit/domains/compliance/compliance.spec.ts`
- `test/unit/domains/outreach/outreach-domain.spec.ts`

Extra reads needed to measure the same rules (call sites, mapper, generated providers schema, footer assembly):

- `src/domains/outreach/domain/render.ts` (`footer` L93–111)
- `src/domains/outreach/services/campaigns.service.ts` (postal address at activate L73–82)
- `src/domains/projects/infrastructure/project.mapper.ts`
- `src/domains/projects/services/project-config-loader.service.ts`, `projects.service.ts`, `domain/project.ts`
- `src/domains/leads/services/leads.service.ts` (`decidePolicy` L64, L156)
- `src/domains/discovery/services/directed-run-executor.service.ts` (`allowedContact` L236–248)
- `src/domains/jobs/domain/company-jobs.ts` (`companyPosting` L152–160)
- `src/domains/discovery/adapters/job-source.registry.ts`
- `src/domains/crawling/services/crawler.service.ts`, `page-reader.service.ts`, `adapters/page-renderer.ts`
- `config/schema/providers.schema.json`
- `scripts/generate-config-schemas.ts`
- `.github/workflows/ci.yml` (`config:check` only)
- `test/unit/core/config/config.spec.ts`, `test/e2e/projects.e2e-spec.ts`, `test/unit/domains/outreach/outreach-services.spec.ts` (approve L526–547)
- `docs/agent/analysis/scalability/phase-1-discovery.md`, `phase-2-design.md`, `raw/A2-G2.md`, `raw/A2-G5a.md`, `raw/A2-G5b.md`

---

## Measurements (requested)

| Check | Result |
| --- | --- |
| robots.txt always on, no off switch | **Holds on `PoliteFetchService.get`.** Every hop calls `robotsFor` (`polite-fetch.service.ts:89-91`). Fetch never reads `crawler.respect_robots_txt`. YAML is `true` (`providers.yaml:78`). Zod is `z.literal(true)` (`providers.schema.ts:179`). JSON Schema is `const: true` (`providers.schema.json:462-465`). Unit test rejects `false` (`config.spec.ts:51-60`). Website job adapters get only the polite fetcher (`job-source.registry.ts:37-40`). No `src/` allowlist override, despite Decision 0005 mentioning one. **Gap:** JS render uses `page.goto` (`page-renderer.ts:46`) after a polite fetch; that second load does not go through `PoliteFetchService`. |
| CAN-SPAM footer cannot be removed by template | **Holds for template/edit.** Footer is not a merge field (`render.ts:12-25`). `view()` always appends `footer()` (`drafts.service.ts:284-292`). Edit comment: footer is never part of the body (`:191`). Send uses `view.text` (`sending.service.ts:153-159`). Domain test asserts the four parts (`outreach-domain.spec.ts:171-181`). **Gaps:** `footer()` hard-codes `WarehouseJobs.com` (`render.ts:105`). Activate requires a non-empty postal address (`campaigns.service.ts:77-82`); send rebuilds the footer from live config and does not refuse an empty address (`drafts.service.ts:278-288`). `warehousejobs.yaml:62` still has `postal_address: ""`. |
| EU/UK generic inboxes: Zod only, or also `decidePolicy` / eligibility? | **Counsel lock is Zod-only.** Refine L164–171 rejects EU/UK `personal_data` other than `generic_inboxes_only`. E2E reload rejects `personal_data: full` (`projects.e2e-spec.ts:72-78`). `decidePolicy` never names EU or UK; it honours whatever `RegionSetting.personalData` the caller passes (`region-policy.ts:117-128`). Eligibility checks `personal && personalData !== "full"` (`eligibility.ts:23-24`); it does not know region codes. Outreach reads `Company.personalData`, not `decidePolicy` (`drafts.service.ts:380-382`, `sending.service.ts:263-268`). JSON Schema allows `full` for any region code (`project.schema.json:53-73`). Mapper casts stored JSON with no re-parse (`project.mapper.ts:14`). Current YAML keeps EU/UK disabled and `generic_inboxes_only` (`warehousejobs.yaml:18-19`). |
| Eligibility only in `eligibility.ts`? Approve vs create vs send | **Verdict function is one place.** Grep: `checkEligibility` is defined once and called from create (`drafts.service.ts:138`) and send (`sending.service.ts:270`) only. Approve (`review` L221–241) re-checks suppression and cancels; it does not call `checkEligibility`. CLAUDE.md Outreach and Decision 0013 require the rules at create, **approve**, and send. Unit test for approve covers suppression cancel only (`outreach-services.spec.ts:526-547`). Fact-gathering is duplicated: missing `companyId` returns `"full"` in both `policy()` (`drafts.service.ts:375-376`) and `recheck` (`sending.service.ts:263-268`). |
| YAML vs Zod vs generated JSON Schema drift | **Current YAML files match Zod** (`check-config.ts` uses the Zod schemas). **JSON Schema is incomplete.** `z.toJSONSchema(..., { unrepresentable: "any" })` (`generate-config-schemas.ts:10`) drops every `.refine`. Project schema omits: EU/UK lock, unique region codes, unique stage names, `won_stage`/`lost_stage` membership, unique custom-field keys, unique target-source names, select-needs-options, IANA time zones. Domain patterns lose the Zod `/i` flag. `httpUrl` becomes `"format": "uri"`. CI runs `config:check` and never regenerates or diffs `config/schema/*.json` (`.github/workflows/ci.yml:92`). VS Code binds the incomplete JSON Schema (`config/README.md:113`). |
| `providers.yaml` vs `providers.schema.ts` drift | **Current YAML matches Zod.** Top-level keys, `respect_robots_txt: true`, `opted_in_only: true`, crawler identity, and Gmail/automatic blocks are present. JSON Schema keeps `respect_robots_txt` / `opted_in_only` as `const: true`, but drops search refines (`default` in providers, default enabled, fallbacks). `auth.allowed_domains` Zod is case-insensitive (`providers.schema.ts:170`); generated pattern is lowercase-only (`providers.schema.json:428`). `domain` in providers Zod is lowercase-only (`:5`); project-config `domain` is `/i` (`project-config.schema.ts:4`). `respect_robots_txt` has **no** runtime reader. |

Also measured:

- God-schema check: `project-config.schema.ts` is still the canonical god-schema. Regions and the EU/UK refine live in `projects`, while `compliance` owns `decidePolicy`. `compliance.module.ts` comment claims region policy; the module exports only suppression.
- `compliance.spec.ts:40-42` titles Decision 0006, but fixture EU/UK are **disabled** (`:9-10`). `decidePolicy` returns generic because `!s.enabled` (`region-policy.ts:120`), not because of a counsel lock. No test passes EU `enabled: true, personalData: "full"`.
- Decision 0006 says RegionPolicy is consulted **before storing** personal data. Leads, discovery, and jobs do call `decidePolicy` at ingest. Outreach consults the stored snapshot.
- `saveHiringContact` keeps a person's email only with the person (`prisma-lead.repository.ts:530-531`) and still writes `input.phone` (`:532`) when `keepPerson` is false.
- Send-time `freshJobs` is `d.jobs.length` (`sending.service.ts:279`), the snapshot taken at draft create. CLAUDE.md says fresh selection uses `jobWindow` / `freshWhere`.
- Call-list rows are created before email eligibility and without a region check (`drafts.service.ts:121-135`).
- LinkedIn/social hosts are never job boards (`job-boards.ts:41-42`). Restricted sources are refused (`target-source.ts:101`). Those collection rules sit in discovery, not compliance.
- `scripts/check-config.ts` validates YAML with Zod. It does not load JSON Schema and does not call compliance.

---

## What is in good shape

- `PoliteFetchService.get` always consults robots.txt and Crawl-delay. There is no runtime off switch. YAML `false` cannot start the process.
- Website adapters (`jibe`, `job_pages`) and the crawler/`PageReader` go through the polite fetcher. Published listing APIs use a separate HTTP function, which Decision 0014 allows.
- The seven outreach verdicts live only in `checkEligibility`. Create and send call it. Suppression matching lives in `SuppressionMatcher`.
- The footer is assembled after the body. A template or a pending-draft edit cannot drop it. Tests cover the four CAN-SPAM parts.
- YAML load and `config:check` use the same Zod schemas. An EU/UK `full` reload is rejected and the previous version stays active.
- `warehousejobs.yaml` today keeps EU/UK `generic_inboxes_only`. `providers.yaml` today keeps `respect_robots_txt: true`.

---

## Findings

### P4-A5-COMP-001

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-001 |
| Severity | High |
| Category | Security |
| Location | `src/domains/projects/domain/project-config.schema.ts:L164-L171`; `src/domains/compliance/domain/region-policy.ts:L99-L128`; `src/domains/projects/infrastructure/project.mapper.ts:L14`; `config/schema/project.schema.json:L53-L73` |
| Evidence | EU/UK `generic_inboxes_only` is a Zod refine in `projects`. `decidePolicy` returns `full` when the matching setting is enabled and `full`. It never re-asserts Decision 0006. JSON Schema enumerates `full` \| `generic_inboxes_only` with no EU/UK constraint. The mapper casts `Project.config` JSON without `projectConfigSchema.parse`. Worker skips YAML load and reads the stored JSON (`project-config-loader.service.ts:41`). Still true in Phase 4; same lock as P1-A1-004 / P2-A2-011. |
| Rule broken | Decision 0006; CLAUDE.md fail-closed; `anti-patterns.md` god-schema item 3 (policy belongs in `compliance`) |
| Impact | Now: the lock holds only while every writer goes through Zod, and warehousejobs YAML is correct. At 10× projects, a JSON Schema editor, a hand-edited `projects.config` row, or a schema split that drops the refine lets EU/UK `full` through `decidePolicy`. |
| Fix | Keep region **settings** on Project. After parse, run a named compliance rule. Clamp EU/UK in `decidePolicy` until counsel signs off. Re-parse stored JSON in the mapper. Encode the lock in JSON Schema or document that the editor schema is incomplete. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-002

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-002 |
| Severity | High |
| Category | Security |
| Location | `src/domains/outreach/services/drafts.service.ts:L217-L241`; `src/domains/outreach/domain/eligibility.ts:L20-L29`; `CLAUDE.md` Outreach Rule |
| Evidence | `review(..., "approve")` loads a suppression matcher and cancels a blocked address. It never calls `checkEligibility`. Create (`:138`) and send (`sending.service.ts:270`) do. Decision 0013: checked when a draft is created, again when approved, and again before sending. Automatic mode approves through the same `review` (`drafts.service.ts:166-167`). Still true; same gap as P2-A2-012. |
| Rule broken | CLAUDE.md: every contact passes eligibility when a draft is created, when it is approved, and immediately before send |
| Impact | Now: a draft can be approved after the region snapshot, reply flag, or recontact window changed, and only fail at send. At 10× drafts the approval queue fills with contacts eligibility would refuse. |
| Fix | On approve, gather the same facts as create/send and call `checkEligibility`. Keep the suppression cancel path. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-003

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-003 |
| Severity | High |
| Category | Security |
| Location | `src/domains/outreach/services/drafts.service.ts:L375-L376`; `src/domains/outreach/services/sending.service.ts:L263-L268` |
| Evidence | Missing `companyId` returns `"full"`. Comment: fresh postings are US-only today. A failed `getCompany` correctly falls back to `generic_inboxes_only`. `decidePolicy` treats unknown country as generic inboxes only (`region-policy.ts:109-114`). Eligibility then allows a named person (`personal: !!name`) because `personalData` is `"full"`. Still true; same fail-open as P1-A1-009. |
| Rule broken | CLAUDE.md fail-closed; Decision 0006 |
| Impact | Now: US-only launch hides this. At 10× / EU sources, a named person with no company row can be drafted, approved, and sent as full personal data. |
| Fix | Default missing `companyId` to `generic_inboxes_only`, or resolve policy through `decidePolicy` before eligibility. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-004

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-004 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/outreach/services/drafts.service.ts:L380-L382`; `src/domains/outreach/services/sending.service.ts:L263-L268`; `src/domains/leads/services/leads.service.ts:L64`; `src/domains/projects/events/project-config-changed.event.ts` |
| Evidence | Outreach eligibility uses `Company.personalData` stored at ingest. Grep: leads does not subscribe to `ProjectConfigChanged` (discovery does). Tightening a region in YAML does not refresh the snapshot. Outreach never imports `decidePolicy`. Still true; same lag as P1-A1-018. Combined with COMP-001, a stored EU `full` snapshot would be honoured at send. |
| Rule broken | Decision 0006; CLAUDE.md region policy before storing personal data; outreach eligibility on top of compliance |
| Impact | Now: one project, rare edits. At 10× projects, send-time checks can lag live YAML and stored company policy. |
| Fix | Re-run `decidePolicy` at draft, approve, and send, or recompute snapshots on `ProjectConfigChanged`. |
| Effort | M |
| Verified | Suspected |

### P4-A5-COMP-005

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-005 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/outreach/domain/eligibility.ts:L4-L5,L23-L24`; `src/domains/outreach/services/drafts.service.ts:L140`; `src/domains/outreach/services/sending.service.ts:L272`; `src/domains/discovery/domain/posting.ts:L197-L198,L226-L228` |
| Evidence | Eligibility treats `personal` as “has a name”. Callers pass `personal: !!g.name` / `!!d.contactName`. A posting can publish a personal email with `name: null` (`postingContact`). Ingest reduction uses `GENERIC_INBOX` (`genericContactOnly`). Outreach never tests the local-part. An unnamed personal address in a generic-only region passes `checkEligibility`. |
| Rule broken | Decision 0006 (named people / personal emails stay out); Decision 0013 (generic-inbox-only region refuses a named person — the rule is encoded as a name flag, not as generic-inbox) |
| Impact | Now: ingest usually drops those addresses first. At 10× sources, any path that stores a personal email without a name can draft and send it under `generic_inboxes_only`. |
| Fix | Put “is this a generic inbox?” next to region policy in compliance. Eligibility should refuse a non-generic address when `personalData !== "full"`, whether or not a name is present. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-006

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-006 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/crawling/adapters/page-renderer.ts:L35-L46`; `src/domains/crawling/services/crawler.service.ts:L164-L168`; `src/domains/crawling/services/page-reader.service.ts:L53`; `src/core/fetch/polite-fetch.service.ts:L89-L91` |
| Evidence | Polite fetch honours robots.txt. After that, `RemoteBrowserRenderer.render` calls `page.goto(url)` on a remote Chrome. The route handler only aborts image/font/media. Document, script, and XHR loads from the browser do not call `PoliteFetchService`. `render_js: auto` is on (`providers.yaml:84`). Decision 0005: the crawler always honours robots.txt. |
| Rule broken | Decision 0005; CLAUDE.md Data Collection Rule (robots.txt always on) |
| Impact | Now: the first GET is polite; the JS reload is a second, unpaced, robots-blind fetch of the same URL, plus whatever the page requests. At 10× sites with `BROWSER_WS_ENDPOINT` set, Crawl-delay and Disallow on subresources are skipped. |
| Fix | Render only after the polite fetcher allowed the URL, and route browser requests through the same robots/pacing check, or fetch script-needed HTML through the polite client only. |
| Effort | M |
| Verified | Suspected |

### P4-A5-COMP-007

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-007 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/outreach/services/campaigns.service.ts:L77-L82`; `src/domains/outreach/services/drafts.service.ts:L278-L288`; `src/domains/outreach/domain/render.ts:L97-L110`; `src/domains/outreach/services/sending.service.ts:L153-L159,L254-L282`; `config/projects/warehousejobs.yaml:L62` |
| Evidence | Template cannot remove the footer. Activate refuses an empty `postal_address`. Send rebuilds the footer from live project config and `recheck` does not look at the address. Clearing `outreach.postal_address` after activate still sends, with a blank address line. Current YAML address is empty, so no campaign can activate until it is filled — the send-time hole remains. |
| Rule broken | CLAUDE.md Outreach Rule (every email carries the postal address); Decision 0013 |
| Impact | Now: activation is the only gate. At 10× projects, a YAML reload that blanks the address still lets approved drafts go out without a postal address. |
| Fix | Re-check a non-empty postal address in `recheck` (and refuse to build a footer without one). Keep the activate check. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-008

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-008 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/leads/infrastructure/prisma-lead.repository.ts:L485-L532`; `src/domains/leads/domain/company-draft.ts:L181-L182`; `src/domains/outreach/services/drafts.service.ts:L121-L135` |
| Evidence | Decision 0006: GDPR covers names, work emails **and phone numbers**. `saveHiringContact` writes `input.phone` even when `keepPerson` is false (`:532`). `buildCompanyDraft` stores every phone finding with no `generic_inboxes_only` skip (`:181-182`). Call-list rows are created with no region check. Email ingest is stricter (`company-draft.ts:178`; `genericContactOnly` drops phone). |
| Rule broken | Decision 0006; CLAUDE.md region policy before storing personal data |
| Impact | Now: US `full` regions hide this. At 10× EU/UK sources, named people’s phones can be stored and listed for calling. |
| Fix | Apply the same generic-only reduction to phones as to personal emails, in the ingest path that already calls `decidePolicy`. Call-list create should refuse a personal number when policy is not `full`. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-009

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-009 |
| Severity | Medium |
| Category | Maintenance |
| Location | `config/schema/project.schema.json`; `config/schema/providers.schema.json`; `scripts/generate-config-schemas.ts:L10`; `.github/workflows/ci.yml:L92`; `src/domains/projects/domain/project-config.schema.ts`; `src/core/config/providers.schema.ts` |
| Evidence | Runtime and `config:check` use Zod. Editors use generated JSON Schema. `unrepresentable: "any"` drops every refine (EU/UK lock, uniqueness, stage membership, IANA zones, search default/fallbacks). Domain `/i` flags disappear. `httpUrl` becomes `format: uri`. CI never runs `config:schema` or diffs the committed JSON. Current YAML files still match Zod. Phase 2 asked whether CI checks JSON Schema besides `config:schema`; it does not. |
| Rule broken | Fail-closed config; `config/README.md` (regenerate after Zod changes); anti-pattern item 3 (EU/UK lock invisible to the editor schema) |
| Impact | Now: VS Code can accept EU `personal_data: full`, mixed-case domains, or a bad timezone; `config:check` then fails. At 10× projects, operators trust the editor schema and file invalid YAML. |
| Fix | CI: regenerate schemas and fail on diff. After the compliance split, generate JSON Schema from the composed check, including the EU/UK rule, or document that JSON Schema is incomplete. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-010

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-010 |
| Severity | Low |
| Category | Maintenance |
| Location | `src/core/config/providers.schema.ts:L179`; `src/core/fetch/polite-fetch.service.ts:L89-L91`; `config/providers.yaml:L78`; `config/schema/providers.schema.json:L462-L465` |
| Evidence | `respect_robots_txt` is a parse-time lock. Fetch never reads it. Setting YAML to `false` fails startup (good). The key still looks like a switch. Decision 0005 also mentions a per-project allowlist override; grep found none. YAML and Zod agree today. |
| Rule broken | Decision 0005 (always on; documented override missing). Dead config key (same class as P2-A1-006). |
| Impact | Now: robots stay on because fetch ignores the key. At 10× operators, a future reader of `respect_robots_txt` could treat it as optional. |
| Fix | Keep the literal lock. Have fetch assert it, or drop the key and document that robots cannot be turned off. Record the unused allowlist as a decision follow-up, not a new switch. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-011

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-011 |
| Severity | Medium |
| Category | Maintenance |
| Location | `src/domains/projects/domain/project-config.schema.ts:L150-L172`; `src/domains/compliance/domain/region-policy.ts`; `src/domains/compliance/compliance.module.ts:L12-L16`; `docs/agent/standards/common/anti-patterns.md` item 3 |
| Evidence | God-schema still owns `regions` and the EU/UK refine. `compliance` owns `decidePolicy` and suppression, and does not own the counsel lock. `check-config.ts` and the loader never call compliance after parse. Outreach eligibility is a third home for “generic inboxes only”, keyed off a boolean snapshot. |
| Rule broken | `anti-patterns.md` Central config god-schema item 3; DDD policy belongs in its context |
| Impact | Now: three homes for one counsel rule (Zod, `decidePolicy` settings, eligibility snapshot). At 10× a schema split that moves `regions` without moving the lock drops Decision 0006. |
| Fix | `projects` composes a compliance-owned regions fragment. After parse, compliance runs the named EU/UK rule. `decidePolicy` remains the runtime decision and re-asserts the lock. |
| Effort | M |
| Verified | Suspected |

### P4-A5-COMP-012

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-012 |
| Severity | Low |
| Category | Maintenance |
| Location | `src/domains/outreach/domain/render.ts:L105`; `src/domains/outreach/services/campaigns.service.ts:L80` |
| Evidence | Footer line is `` `${f.senderName}, WarehouseJobs.com` ``. Activate error text also names warehousejobs.com. Lead Engine is a multi-project service; the first project is WarehouseJobs.com. |
| Rule broken | CLAUDE.md repository intent (each website is a Project); CAN-SPAM sender identity must match the project that sends |
| Impact | Now: one project, correct brand. At 10× projects, every footer still says WarehouseJobs.com. |
| Fix | Pass the project name (or a dedicated outreach brand field) into `footer()`. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-013

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-013 |
| Severity | Low |
| Category | Maintenance |
| Location | `test/unit/domains/compliance/compliance.spec.ts:L9-L10,L40-L42`; `src/domains/compliance/domain/region-policy.ts:L120-L128` |
| Evidence | Test title: “keeps generic inboxes only in the EU and UK (Decision 0006)”. Fixture EU/UK are `enabled: false`. The assertion passes because the region is disabled, not because `decidePolicy` enforces the counsel lock. No test supplies EU `enabled: true, personalData: "full"`. Same evidence as Phase 2 A2-G5b; still true. |
| Rule broken | Decision 0006 test honesty; fail-closed |
| Impact | Now: the suite stays green if `decidePolicy` honours EU `full`. At 10× a schema split can drop the Zod refine and tests will not catch it. |
| Fix | Add a case with EU enabled and `personalData: "full"` that expects generic inboxes (after COMP-001 clamp) or documents that the lock is parse-only. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-014

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-014 |
| Severity | Medium |
| Category | Security |
| Location | `src/domains/outreach/services/sending.service.ts:L279`; `src/domains/outreach/domain/eligibility.ts:L28`; `CLAUDE.md` Outreach Rule (`jobWindow` / `freshWhere`) |
| Evidence | Create uses live fresh postings (`drafts.service.ts:147,388-396`). Send sets `freshJobs: d.jobs.length` from the snapshot stored on the draft. A job that aged out of `max_age_days` after draft still counts as fresh at send. Approve does not re-check freshness at all (COMP-002). |
| Rule broken | CLAUDE.md: a job with no posted date counts as fresh from `firstSeenAt`; use `jobWindow` / `freshWhere`, never `postedOn` alone. Decision 0013: one email about fresh postings. |
| Impact | Now: approval delay is usually short. At 10× drafts waiting days, send can go out about a posting that is no longer fresh. |
| Fix | At approve and send, re-count fresh jobs with `jobWindow` / `freshWhere` and pass that count into `checkEligibility`. |
| Effort | S |
| Verified | Suspected |

### P4-A5-COMP-015

| Field | Content |
| --- | --- |
| ID | P4-A5-COMP-015 |
| Severity | Low |
| Category | Maintenance |
| Location | `src/core/config/providers.schema.ts:L5,L170`; `src/domains/projects/domain/project-config.schema.ts:L4`; `config/schema/providers.schema.json:L428`; `config/schema/project.schema.json` domain patterns |
| Evidence | Providers Zod `domain` is lowercase-only. Project-config `domain` is `/i`. `auth.allowed_domains` is a third `/i` copy. Generated JSON Schema drops `/i`, so editor patterns are lowercase-only. Current YAML uses lowercase hosts, so runtime is consistent today. Same primitive drift as P2-A1-002; still true. |
| Rule broken | Single source of truth for config primitives; editor schema vs Zod |
| Impact | Now: mixed-case YAML can pass one schema and fail another, or pass Zod and fail the editor. At 10× projects each new fragment copies another regex. |
| Fix | One `domain` helper in `src/core/validation`. Pick one case rule. Generate JSON Schema from that helper. |
| Effort | S |
| Verified | Suspected |

---

## Hand-off notes

- Holds: robots on the polite fetcher; footer not removable by template; eligibility verdicts in one function; create and send call it; current YAML matches Zod; EU/UK YAML today is locked.
- Still open from earlier phases, reconfirmed: COMP-001 (EU/UK Zod-only), COMP-002 (approve), COMP-003 (missing `companyId`), COMP-004 (stale snapshot).
- New this pass: unnamed personal email vs `!!name` (COMP-005); JS render bypass (COMP-006); send-time postal address (COMP-007); phones under generic-only (COMP-008); JSON Schema / CI drift (COMP-009); send-time freshness snapshot (COMP-014).
- JSON Schema does **not** include the EU/UK refine.
- `message.ts` builds RFC 5322 headers; the CAN-SPAM footer is `render.ts` `footer()`.
- Application code unchanged. No commit.
