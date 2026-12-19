# A2 — SOLID & SRP · Phase 2 Design conformance · G5 pass B

**Agent:** A2 (read-only except this file)  
**Date:** 2026-12-19  
**Scope:** remaining outreach services, controllers, render/paragraph, TokenCipher class role; compliance domain, service, module, barrel, controller, repository. Thin controllers; public controller; compliance SRP; region-policy vs projects refine (design).  
**Load assumed:** 500–1,000 leads/week now; 10× leads and 10+ projects later (`progress.md`).  
**Calibration:** `src/domains/projects/domain/project-config.schema.ts` (god-schema; EU/UK refine L164–171).

Phase 1 already recorded the EU/UK dual encoding (`P1-A1-004`, `P1-A1-G5-002`), outreach fail-open on missing `companyId` (`P1-A1-009`), stale `Company.personalData` (`P1-A1-018`), TokenCipher DIP (`P1-A1-G5-010`), and module `exports: shared` (`P1-A1-011`). This pass does not re-file those unless new evidence appears.

---

## Files read

Required first: `project-config.schema.ts`, `solid.md`, `modules.md`, `phase-1-discovery.md`, Decision 0006.

Assigned (~21): `campaigns.service.ts`, `draft-generation.service.ts`, `automatic.service.ts`, `sync.service.ts`, `summary.service.ts`, `calls.service.ts`, `public-links.service.ts`, `links.service.ts`, `campaigns.controller.ts`, `drafts.controller.ts`, `public-links.controller.ts`, `render.ts`, `paragraph.ts`, `token-cipher.ts` (class role only), `region-policy.ts`, `suppression.ts`, `suppressions.service.ts`, `compliance.module.ts`, `compliance/index.ts`, `suppressions.controller.ts`, `suppression.repository.ts`.

Follow-up for call sites: `outreach.module.ts`, `outreach/index.ts`, `links.ts`, `campaign.ts`, `outreach.dto.ts`, `mailboxes.service.ts` (cipher construction only), `sending.service.ts` (`suppress` / `pauseIfBouncing` / `recordComplaint`), `compliance.tokens.ts`, `compliance.dto.ts`, `compliance.events.ts`, `prisma-suppression.repository.ts`, `test/unit/domains/compliance/compliance.spec.ts`, `domain-design.md`, `anti-patterns.md` (god-schema), `leads/domain/company-draft.ts` (`matcher.matches`), `jobs/services/job-postings.service.ts`. Grep: single-letter names in outreach and compliance; `WarehouseJobs.com`; `TokenCipher`; `decidePolicy` / `generic_inboxes_only` in outreach.

Did not read secrets, Gmail tokens, or `.env`. Did not change application code.

---

## Line / method / constructor flags (review, not automatic failure)

| File | Lines | Public methods | Ctor deps | Flag |
| --- | --- | --- | --- | --- |
| `campaigns.service.ts` | 139 | 8 (`list` `get` `find` `create` `update` `setStatus` `results` `endAbTest`) | 3 | methods > 7; file cohesive |
| `draft-generation.service.ts` | 137 | 3 | 6 | ctor > 5 |
| `automatic.service.ts` | 108 | 3 | 8 | ctor > 5 |
| `sync.service.ts` | 128 | 2 | 7 | ctor > 5; `sync` ~63 lines |
| `summary.service.ts` | 143 | 2 | 10 | ctor > 5 |
| `calls.service.ts` | 62 | 2 | 4 | none |
| `public-links.service.ts` | 52 | 3 | 4 | none |
| `links.service.ts` | 65 | 6 | 1 | two jobs (see 004) |
| `campaigns.controller.ts` | 123 | 11 routes | 3 services | defaults at edge |
| `drafts.controller.ts` | 88 | 7 routes | 3 services | three HTTP resources |
| `public-links.controller.ts` | 75 | 3 routes | 1 | not thin |
| `render.ts` | 115 | several pure helpers | — | one template concept |
| `paragraph.ts` | 64 | 3 | — | LLM + call talking points |
| `token-cipher.ts` | 38 | encrypt/decrypt | — | one class, one job |
| `region-policy.ts` | 129 | `regionOf` `decidePolicy` | — | solid.md good example |
| `suppression.ts` | 50 | normalise + matcher | — | closed `kind` switch |
| `suppressions.service.ts` | 65 | 4 | 4 | none |
| `suppressions.controller.ts` | 25 | 2 | 1 | thin |
| `suppression.repository.ts` | 13 | 4 | — | ISP ok |

No G5b file is another `project-config.schema.ts`. None exceeds 250 lines. Harm is confirmed below where change locality or multi-project behaviour actually suffers.

---

## Thin controllers

### CampaignsController

Mostly thin: each route calls one service method. Exceptions:

- `DEFAULTS` (`campaigns.controller.ts:23`) fills `dailyCap`, `sendDays`, `sendStartHour`, `sendEndHour` because `CreateCampaignBody` leaves them optional (`outreach.dto.ts:31-41`). Those numbers are campaign rules, not HTTP mapping.
- `given()` (`:18-21`) strips `undefined` so a PATCH does not overwrite with empty fields. Mapping, acceptable at the edge.
- Three injected services (`CampaignsService`, `DraftGenerationService`, `AutomaticService`) match one resource (`outreach/campaigns`). Fine.

### DraftsController

Each route is one service call. The controller still owns three HTTP resources on path `outreach`: drafts, calls, and complaint (`drafts.controller.ts:16-87`). Complaint is a sending action (`SendingService.recordComplaint`). List helpers rebuild filters with `Object.fromEntries` (`:35-38`, `:73-76`) instead of a DTO mapper.

### SuppressionsController

Thin. `list` maps query fields; `create` passes the DTO and admin email (`suppressions.controller.ts:12-23`). One service. Matches `modules.md` rule 9.

### PublicLinksController — still thin?

**No.** The public controller is an HTML edge, not a thin JSON controller.

- Inline page chrome, CSS, and `esc` live in the controller (`public-links.controller.ts:6-9`).
- Each handler branches 404 vs success, sets `Cache-Control`, and writes HTML with `@Res()` (`:20-74`).
- Confirm copy hardcodes `WarehouseJobs.com` (`:49`).
- `@Public()` has a reason in the class comment (`:11-13`). Token check stays in `PublicLinksService` / `OutreachLinksService.verify`. That part is right.

`@Res()` plus hand-built HTML means Nest exception filters and the usual JSON error shape do not apply. A second project cannot change the unsubscribe page without editing this controller.

---

## Compliance SRP

Compliance is a small leaf with two named jobs from `domain-design.md`: RegionPolicy and the do-not-contact list.

| Piece | Verdict |
| --- | --- |
| `region-policy.ts` | One reason to change: country → region → personal-data decision. Pure. Still the `solid.md` good example. |
| `suppression.ts` | Normalise + matcher. One list concept. |
| `suppressions.service.ts` | List, create (validate, unique, audit + outbox in one transaction), matcher. One aggregate. |
| `suppression.repository.ts` | Four methods. Small port. |
| `compliance.module.ts` | One context module. No other domain imports. |
| `index.ts` | Public surface: module, `SuppressionsService`, policy functions/types, matcher, event. |
| Controller | Thin. |

Gaps that are not a second god-file: module `exports: shared` includes `SUPPRESSION_REPOSITORY` (`compliance.module.ts:7-16`); `normaliseSuppression` switches on `kind`; `matcher.matches` takes `type: string` and returns false for unknown types (`suppression.ts:45-48`). Leads calls `matches(type, value)` for every contact point, including `website` (`company-draft.ts:167`), so unknown types are treated as not suppressed.

`SuppressionsService.matcher()` loads the whole list (`suppressions.service.ts:61-63`). Comment says the list is small. That is a Phase 3 size question, not an SRP split.

---

## Region-policy vs projects refine (design)

**Question:** does this pass find new evidence beyond Phase 1?

**Answer:** the design split is unchanged. One new piece of evidence is the compliance unit test.

| Home | What it does |
| --- | --- |
| `project-config.schema.ts:164-171` | YAML load rejects `EU`/`UK` with `personal_data !== "generic_inboxes_only"`. |
| `region-policy.ts:99-128` | `decidePolicy` applies whatever `RegionSetting.personalData` the caller passes. It never names EU or UK as a counsel lock. |
| `compliance.spec.ts:40-42` | Test title: “keeps generic inboxes only in the EU and UK (Decision 0006)”. Fixture `WJ` has EU/UK **disabled** and `generic_inboxes_only` (`:9-10`). `p("DE")` is generic because the region is disabled (`region-policy.ts:120`), not because `decidePolicy` enforces Decision 0006. |

If a caller passed `{ code: "EU", enabled: true, personalData: "full" }`, `decidePolicy` would return `full` (`:121-128`). Outreach still does not call `decidePolicy`; it reads `Company.personalData` (`drafts.service.ts:105,143`; `sending.service.ts:266`). That send-path gap is Phase 1 (`P1-A1-009`, `P1-A1-018`), not re-opened here.

`solid.md:76` target remains: policy checks run in compliance as a named rule after parse. Keep `regions` on the Project aggregate (`domain-design.md:31`); move only the counsel lock.

`regionOf` (`region-policy.ts:69-76`) maps ISO countries onto `EU`/`UK`/`US`/`CA`/`MX`/`LATAM`. The refine keys off region codes `EU` and `UK`. That mapping stays compliance-owned. No new mismatch beyond Phase 1.

---

## TokenCipher class role

`TokenCipher` (`token-cipher.ts:8-37`) has one job: AES-256-GCM encrypt/decrypt of mailbox refresh tokens at rest. Format and fail-to-null decrypt are documented on the class. It is not a Nest provider.

Construction lives in `MailboxesService.cipher()` (`mailboxes.service.ts:11,258-263`): `new TokenCipher(...)`. That DIP smell is `P1-A1-G5-010`. This pass confirms the class itself is cohesive; the service still news the infrastructure class.

---

## Single-letter names

`solid.md`: names are words, except conventional loop indexes. G5b instances (not exhaustive of G5a files):

| File | Names |
| --- | --- |
| `campaigns.service.ts` | `c` L26,31,40,100,121; `s` L101,123,126; `f` L131 |
| `draft-generation.service.ts` | `c` L40,109; `g` L42,78; `e` L124 |
| `automatic.service.ts` | `c` L35,104; `r` L63 |
| `sync.service.ts` | `m` L54,67; `e` L122 |
| `summary.service.ts` | `s` L50; `m` L59; `c` L112,116; `r` L119; `x` L119; `v` L120; `e` L93 |
| `calls.service.ts` | `f` L21; `e` L49 |
| `public-links.service.ts` | `d` L23,38; `e` L45 |
| `links.service.ts` | `s` L19 |
| `campaigns.controller.ts` | `o` L18; `q` L34 |
| `drafts.controller.ts` | `q` L33,71; `f` L34,72 |
| `public-links.controller.ts` | `s` L6; `c` L6 |
| `render.ts` | `m` L32; `f` L32,77,97; `j` L35,56; `d` L37; `v` L47 |
| `paragraph.ts` | `p` L6; `j` L14; `i` L14; `t` L35; `n` L46 |
| `token-cipher.ts` | `p` L23; `v` L28; `d` L31 |
| `region-policy.ts` | `c` L71; `s` L118; `r` L118 |
| `suppression.ts` | `v` L17; `p` L22; `s` L37 |
| `suppressions.service.ts` | `s` L45 |

Loop indexes such as `i` in `paragraph.ts:14` are allowed. Campaign / generation / mailbox / draft as `c` / `g` / `m` / `d` are not.

---

## Another `project-config.schema.ts`?

| File | Verdict |
| --- | --- |
| G5b outreach services, controllers, `render.ts`, `paragraph.ts` | No. Each file has one outreach concept, except `links.service.ts` and `paragraph.ts` (narrow mixes below). |
| `region-policy.ts`, `suppression.ts`, compliance module/barrel | No. |
| `project-config.schema.ts` | Still the canonical god-schema. Outreach still reads `getConfig(...).outreach` (`campaigns.service.ts:77,122`; `summary.service.ts:52`). Phase 1 `P1-A1-001` / `P1-A1-G5-001`. |

---

## Findings

### P2-A2-G5b-001

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-001 |
| Severity | Medium |
| Category | SRP / thin controller |
| Location | `src/domains/outreach/controllers/public-links.controller.ts:L6-L74` |
| Evidence | Public controller builds HTML, CSS, escaping, 404 pages, and the unsubscribe form. Handlers use `@Res()` and branch on service nulls. Confirm text names WarehouseJobs.com (`:49`). Service calls themselves are one each (`mediaKit`, `unsubscribeTarget`, `unsubscribe`). |
| Rule broken | `modules.md` rule 9: thin controller = validate → one service call → map. Presentation and brand copy are not mapping. |
| Impact | Now: unsubscribe UX and CAN-SPAM public pages change in the HTTP edge. At 10+ projects the page cannot follow project name/brand without editing this controller. `@Res()` also skips the usual JSON error mapping. |
| Fix | Keep token routes public. Move HTML (or a tiny public view) out of the controller; pass project/brand from config. Let Nest serialize errors, or a dedicated public exception filter. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-002

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-002 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/outreach/domain/render.ts:L94-L110`; `paragraph.ts:L21-L26`; `controllers/public-links.controller.ts:L49`; `services/campaigns.service.ts:L80` |
| Evidence | Footer, Claude system prompt, unsubscribe page, and activate error all hardcode WarehouseJobs.com / warehousejobs.com. Campaign already has `projectSlug` and `senderName`. Footer comment says “warehousejobs.com's postal address”. |
| Rule broken | `solid.md` SRP: outreach copy should change with the project, not with a hardcoded first site. Load plan is 10+ projects. |
| Impact | Now: one project, copy matches. At 10+ projects every email footer, LLM instruction, and public page still names WarehouseJobs.com unless those four sites are edited together. |
| Fix | Take project name (and postal address, already a merge/footer input) from the campaign’s project. Keep WarehouseJobs.com only in that project’s YAML or sales copy. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-003

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-003 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/outreach/services/summary.service.ts:L33-L54, L109-L140` |
| Evidence | Constructor injects 10 collaborators. `tick` uses `(await this.projects.getConfig(s.projects[0])).outreach.timezone` — first project on the sender (`:51-52`). `build` loads day stats then, per campaign, `countsFor` (`:136`) and filters rows in process (`:119`). |
| Rule broken | `solid.md` constructor > 5; function SRP. Timezone choice is a hidden rule. |
| Impact | Now: one project, `projects[0]` is the only project. At 10+ projects a sender listed on two projects gets the daily-summary hour from whichever project `senders()` listed first. Stats loop grows with campaigns per sender. |
| Fix | Resolve timezone from a named rule (campaign project, or fail if a mailbox spans zones). Batch `countsFor`. Split “is the summary due” from “build and send”. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G5b-004

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-004 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/outreach/services/links.service.ts:L10-L64` |
| Evidence | Class comment: public unsubscribe and media-kit links. Same class also `appUrl`, `signState`, and `verifyState` for the mailbox OAuth cookie (`mailboxes.service.ts:62,106,128`; `mailboxes.controller.ts:77`; `summary.service.ts:75`). HMAC for links lives in `domain/links.ts`; state HMAC is inline in the service (`:48-62`). |
| Rule broken | `solid.md` file/class: one reason to change. Public email links and OAuth state are different lifecycles. |
| Impact | Now: one secret (`SESSION_SECRET`) signs both. A change to OAuth cookie format edits the unsubscribe signer. At 10× the two call sites keep sharing one helper. |
| Fix | Keep `OutreachLinksService` for signed email links and `appUrl`. Move OAuth state sign/verify next to mailbox connect (domain helper + mailboxes). |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-005

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-005 |
| Severity | Medium |
| Category | SRP / function size |
| Location | `src/domains/outreach/services/sync.service.ts:L65-L127`; `sending.service.ts:L210-L228` |
| Evidence | `sync` is ~63 lines: history page, classify, mark bounce/reply, suppress, pause campaign, advance history. Bounce handling calls `SendingService.suppress` and `pauseIfBouncing`. Constructor has 7 deps. |
| Rule broken | `solid.md` function > 40 lines; sync depends on the send service for suppression side effects. |
| Impact | Now: reply/bounce rules and Gmail history paging share one method. At 10× mail volume a classify change is edited next to token/history error handling. |
| Fix | Keep `tick` / `sync` as orchestration. Move per-message classify → mark → suppress → pause into a named handler. Put `suppress` on a small outreach helper used by send, sync, and complaint, still writing through `SuppressionsService`. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G5b-006

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-006 |
| Severity | Low |
| Category | SRP / thin controller |
| Location | `src/domains/outreach/controllers/drafts.controller.ts:L16-L87`; `campaigns.controller.ts:L23, L38-L41` |
| Evidence | `DraftsController` serves drafts, calls, and complaint on path `outreach`. `CampaignsController` owns create defaults (`dailyCap: 25`, weekdays, 9–16). DTO leaves those fields optional. |
| Rule broken | `modules.md` thin controllers; one controller per resource is the usual Nest split in this repo (`campaigns`, `mailboxes`, `suppressions`). |
| Impact | Now: small files, each route still one service call. At 10× call-list or review changes keep landing in the drafts controller; default send window lives at the HTTP edge. |
| Fix | Split `CallsController`. Move create defaults into campaign domain or DTO defaults. Keep complaint on drafts or sending, but not as a third resource on `DraftsController`. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-007

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-007 |
| Severity | Low |
| Category | SRP flags (constructor / methods) |
| Location | `automatic.service.ts:L22-L31` (8 deps); `draft-generation.service.ts:L30-L37` (6); `sync.service.ts:L41-L48` (7); `campaigns.service.ts:L21-L118` (8 public methods) |
| Evidence | Files are 108–139 lines and each still has one campaign/sync/generation job. `CampaignsService` public surface is CRUD + status + A/B. Stuck-generation check is copied in `request` and `requestAutomatic` (`draft-generation.service.ts:42-47, 78-83`). |
| Rule broken | `solid.md` flags: constructor > 5, class > 7 public methods. `progress.md`: confirm harm, do not fail on count alone. |
| Impact | Now: readable. Harm is weaker than `summary.service.ts` / `sync`. At 10× automatic readiness still needs mailbox + send + stats, so the constructor stays wide unless readiness is a separate query. |
| Fix | Extract the stuck-generation predicate. Leave CampaignsService as one aggregate service unless A/B results move. Revisit AutomaticService constructor if readiness grows. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-008

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-008 |
| Severity | Low |
| Category | Naming / function SRP |
| Location | G5b files listed in “Single-letter names” above |
| Evidence | Widespread `c`, `g`, `m`, `d`, `s`, `r` for campaign, generation, mailbox, draft, sender, row. `solid.md` and `progress.md` open question 3 ask to cite instances. |
| Rule broken | `solid.md` function-level SRP: names are words. |
| Impact | Now: local methods stay short enough to decode. At 10× / more readers, `sync` and `summary.build` are harder to review because mailbox, message, and campaign are all one letter. |
| Fix | Rename to `campaign`, `generation`, `mailbox`, `draft`, `sender`, `row` in the G5b services and domain helpers. Keep `i` for indexes. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-009

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-009 |
| Severity | Low |
| Category | ISP / fail-closed matching |
| Location | `src/domains/compliance/domain/suppression.ts:L16-L28, L45-L48`; `compliance/dto/compliance.dto.ts:L4`; `leads/domain/company-draft.ts:L167` |
| Evidence | `normaliseSuppression` is a closed `switch (kind)`. DTO repeats `KINDS`. `matches(type: string, value: string)` returns false for any type other than `email` or `phone`. Leads passes contact-point `type`, including `website`. |
| Rule broken | `solid.md` OCP (closed kind switch); matcher port is wider than `SuppressionKind`. Unknown type → not suppressed is fail-open if a new contact-point type should be list-checked. |
| Impact | Now: three kinds, callers pass known strings. At 10× a new suppressible type is a silent miss until every `matches` call site is found. |
| Fix | Type `matches` as `SuppressionKind` (or contact-point types the list covers). Treat unknown types as suppressed or reject them. Keep kind handling in one domain table. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-010

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-010 |
| Severity | Low |
| Category | Module encapsulation |
| Location | `src/domains/compliance/compliance.module.ts:L7-L16` |
| Evidence | `exports: shared` includes `{ provide: SUPPRESSION_REPOSITORY, useClass: PrismaSuppressionRepository }` and `SuppressionsService`. Barrel exports the service, not the token. Same pattern as Phase 1 `P1-A1-011`. |
| Rule broken | `modules.md` rule 2: export only what other contexts need. |
| Impact | Now: other contexts inject `SuppressionsService`. At 10× a Nest importer of `ComplianceModule` can inject the repository and skip normalise/outbox. |
| Fix | Export `SuppressionsService` only. Keep the repository token private to the module. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-011

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-011 |
| Severity | Low |
| Category | SRP |
| Location | `src/domains/outreach/domain/paragraph.ts:L5-L64` |
| Evidence | Same 64-line file exports `paragraphPrompt` / `acceptParagraph` (LLM email paragraph) and `talkingPoints` (call-list script, “no AI”). Both take `DraftJob[]`. |
| Rule broken | `solid.md` file: one exported concept. Call talking points change when the call list changes; paragraph rules change when LLM accept rules change. |
| Impact | Now: small. At 10× call-script edits sit next to Claude accept regexes. |
| Fix | Move `talkingPoints` next to call-list domain. Keep paragraph prompt + accept in `paragraph.ts`. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-012

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-012 |
| Severity | Medium |
| Category | Policy ownership (Decision 0006) — new test evidence |
| Location | `src/domains/compliance/domain/region-policy.ts:L99-L128`; `test/unit/domains/compliance/compliance.spec.ts:L4-L10, L40-L42`; `project-config.schema.ts:L164-L171` |
| Evidence | Phase 1 already recorded the dual encoding (`P1-A1-004`). New: the compliance test named for Decision 0006 uses a fixture where EU/UK are disabled. `decidePolicy` returns generic inboxes because `!s.enabled`, not because of a counsel lock. No test passes EU `enabled: true, personalData: "full"`. Outreach in this pass still never imports `decidePolicy`. |
| Rule broken | Decision 0006; `solid.md:35,76`; `anti-patterns.md` item 3. Design: keep region settings on Project; run the EU/UK rule in compliance after parse. |
| Impact | Now: YAML refine is the only counsel gate; tests can stay green if `decidePolicy` honours EU `full`. At 10× a schema split or second config writer that drops the refine lets EU/UK `full` through runtime policy. |
| Fix | Add a named compliance rule (e.g. counsel lock) called after parse; clamp or refuse EU/UK `full` in `decidePolicy` until counsel signs off. Change the unit test so Decision 0006 does not depend on `enabled: false`. Do not treat this as a second Phase 1 discovery of the same refine. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5b-013

| Field | Content |
| --- | --- |
| ID | P2-A2-G5b-013 |
| Severity | Info (positive) |
| Category | SRP / compliance shape |
| Location | `compliance.module.ts`; `compliance/index.ts`; `suppressions.service.ts`; `suppressions.controller.ts`; `suppression.repository.ts`; `region-policy.ts`; `calls.service.ts`; `public-links.service.ts`; `token-cipher.ts` |
| Evidence | Compliance is a leaf, one module, thin controller, 4-method repository, create writes audit + `SuppressionAdded` in one transaction. Outreach unsubscribe and do-not-call go through `SuppressionsService.create` and swallow only `ConflictError`. `TokenCipher` is one encrypt/decrypt class. `CallsService` and `PublicLinksService` are small and single-purpose. `SuppressionsController` is thin. |
| Rule broken | none |
| Impact | Now: G5b compliance SRP is in good shape. At 10× keep writes on `SuppressionsService` and keep `decidePolicy` the only region decision function. |
| Fix | No change for the positive baseline. Cipher DIP remains `P1-A1-G5-010`. |
| Effort | — |
| Verified | Suspected |

---

## Open questions for later phases

1. After the schema split, does `decidePolicy` clamp EU/UK, or only a parse-time compliance rule?
2. Should daily summary timezone follow the mailbox, the campaign project, or refuse mixed-zone senders?
3. Phase 3: is `SuppressionsService.matcher()` still safe when opt-outs grow with 10× leads?
4. Phase 5: confirm public-link `@Res()` error path and `projects[0]` timezone with a multi-project fixture.

---

## Counts

| Severity | Count |
| --- | --- |
| Critical | 0 |
| High | 0 |
| Medium | 5 |
| Low | 6 |
| Info | 1 |
| **Total** | **12** |

IDs `P2-A2-G5b-001` … `P2-A2-G5b-013`. All `Verified: Suspected`.
