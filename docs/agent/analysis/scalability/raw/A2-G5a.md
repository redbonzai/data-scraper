# A2 — SOLID & SRP · Phase 2 Design conformance · G5 Outreach pass A (hotspots)

**Agent:** A2 (read-only except this file)  
**Date:** 2026-12-19  
**Scope:** Confirm harm on outreach hotspots flagged in Phase 1 (P1-A1-G5-009 and related). Line counts are flags; this pass records evidence of mixed reasons to change, wide ports, adapter substitutability, thin edges, and whether eligibility stays in one place.  
**Load assumed:** 500–1,000 leads/week now; 10× leads and 10+ projects later (`progress.md`).  
**Verified:** every finding below is `Suspected` until Phase 5.

Calibration: `src/domains/projects/domain/project-config.schema.ts` (canonical god-schema; outreach YAML still lives at lines 206–231).

---

## Files read

Required first: `project-config.schema.ts`, `solid.md`, `modules.md`, `phase-1-discovery.md`, Decision 0013.

Hotspots: `prisma-outreach.repository.ts` (636), `drafts.service.ts` (429), `sending.service.ts` (283), `mailboxes.service.ts` (265), `gmail.adapter.ts` (239; class role, port conformance, error handling only), `mail-provider.port.ts`, `fake-mail-provider.ts`, `outreach.repository.ts` (166), `outreach.module.ts`, `index.ts`, `eligibility.ts`, `outreach.processors.ts`.

Follow-up for call sites (still G5a questions): `drafts.controller.ts`, `mailboxes.controller.ts`, `sync.service.ts` (`MailProvider` consumer), `draft-generation.service.ts` (processor target), `outreach.tokens.ts`, `token-cipher.ts` (class role only). Grep: `checkEligibility`; single-letter bindings in `src/domains/outreach`.

Did not read Gmail tokens, OAuth secrets, or token plaintext. Did not change application code.

---

## Another `project-config.schema.ts`?

| File | Verdict |
| --- | --- |
| `src/domains/projects/domain/project-config.schema.ts` | **Yes.** Canonical god-schema. Outreach keys (`senders`, `postal_address`, `recontact_days`, `timezone`) still defined here (`:206-231`). Outreach services read them through `ProjectsService.getConfig`. |
| `src/domains/outreach/infrastructure/prisma-outreach.repository.ts` | **Local god-file, not a schema.** One 636-line file implements two repositories and maps four aggregates (campaign, draft, call, mailbox). Every outreach persistence change lands here. |
| `src/domains/outreach/repositories/outreach.repository.ts` | Wide port (39 methods on `OutreachRepository`), not a config schema. Same “every outreach task touches it” shape. |
| `src/domains/outreach/services/drafts.service.ts` | Fat application service, not a config schema. |
| `src/domains/outreach/adapters/mail-provider.port.ts` | One port for OAuth connect, send, and inbox sync. Not a schema. |

---

## 1. Prisma file: two classes, harm confirmed

`prisma-outreach.repository.ts` is **636 lines** and exports **two** `@Injectable()` classes:

| Class | Lines | Implements | Aggregates |
| --- | --- | --- | --- |
| `PrismaOutreachRepository` | 67–566 | `OutreachRepository` | `OutreachCampaign`, `OutreachDraft`, `OutreachCall` |
| `PrismaMailboxRepository` | 572–636 | `MailboxRepository` | `OutreachMailbox` (including `tokenOf`, which returns the encrypted refresh token) |

The abstract ports are already split (`outreach.repository.ts:24-136` vs `:140-166`) with separate tokens (`outreach.tokens.ts:1,3`) and separate `useClass` bindings (`outreach.module.ts:67-68`). Infrastructure undoes that split at the file level.

Inline mappers sit at the top of the same file (`json`, `toCampaign`, `toDraft`, `toCall` at `:28-40`; `toMailbox` at `:568-569`). There is no `*.mapper.ts` under `src/domains/outreach/`. `solid.md` file rule: one exported concept. `modules.md` rule 11: mappers at the boundary.

**Harm (not line count alone):**

- A mailbox connect/token change and a draft-claim change both edit this file.
- `tokenOf` (`:629-635`) lives next to campaign list counts and A/B stats. Review of token-bearing rows requires reading a file dominated by draft/call queries.
- `PrismaOutreachRepository` exposes the same ~39 public methods as the abstract class (`solid.md` class > 7).
- Single-letter row bindings (`r`, `d`, `c`, `s`) run through the file (`:107-108`, `:157-163`, `:211-212`, `:283-284`).

The two classes already have separate consumers (`MailboxesService` injects `MAILBOX_REPOSITORY`; draft/send/sync inject `OUTREACH_REPOSITORY`). Splitting the Prisma file is mechanical and matches a split the ports already made.

---

## 2. `DraftsService` responsibilities (line ranges)

File: 429 lines. Constructor: 10 injected collaborators (`:79-90`) — flag > 5. Public methods: `generate`, `list`, `get`, `edit`, `review` (5; method-count flag not hit). Private helpers carry the rest of the work.

| Responsibility | Lines | Notes |
| --- | --- | --- |
| Generate drafts + call list | 92–176 | Loads fresh postings, groups contacts, writes calls, runs eligibility, creates drafts, auto-approves in automatic mode, audits |
| List / get draft views | 178–189 | Paginated query, then per-row view render |
| Edit pending subject/body | 192–215 | Status guard, persist, audit |
| Approve / reject | 221–264 | Suppression re-check only; does **not** call `checkEligibility` |
| Load or 404 | 266–270 | |
| Render footer + unsubscribe view | 272–302 | Campaign + postal address cache; `fullText` / `footer` |
| Persist one draft (variant, LLM, templates) | 304–342 | Calls `paragraph`, `renderTemplate`, `createDraft` |
| Claude paragraph | 345–369 | LLM I/O; falls back to null |
| Region snapshot for eligibility | 371–386 | `LeadsService.getCompany`; missing `companyId` → `"full"` |
| Page every fresh posting with a hiring contact | 388–400 | Unbounded page loop into memory |
| Group postings by contact per company | 402–428 | |

**Harm:** one class generates drafts, writes the call list, queries and edits drafts, reviews them, renders the CAN-SPAM footer, calls the LLM, and resolves region policy. Changing eligibility fact-gathering, changing the approval queue, or changing footer render all edit `drafts.service.ts`. At 10× leads/week, `freshWithContacts` (`:388-400`) also pulls every matching posting into one generate run.

`solid.md` SRP example still holds for `eligibility.ts`. The **orchestration** around that rule lives in this service (and again in `SendingService.recheck`).

---

## 3. `MailProvider` ISP and LSP (fake vs Gmail)

### Port shape

`MailProvider` (`mail-provider.port.ts:50-68`):

1. `authorizationUrl`
2. `connect`
3. `profile`
4. `send`
5. `findByMessageIdHeader`
6. `history`
7. `message`
8. `revoke`

Plus `readonly fake`. That is **8 methods**, at the `solid.md` ISP flag (“> ~8 methods”). The eight methods cover three roles:

| Role | Methods | Consumer in this pass |
| --- | --- | --- |
| Connect / OAuth | `authorizationUrl`, `connect`, `profile`, `revoke` | `MailboxesService` |
| Send | `send`, `findByMessageIdHeader` | `SendingService` (`:143`, `:165`); `MailboxesService.testSend` also calls `send` |
| Inbox sync | `history`, `message`, `profile` | `SyncService` (`:72-83`) |

`SendingService` injects the full port to call two methods. `SyncService` uses three. That is the ISP “consumer uses a fraction of a port” flag.

### Gmail adapter (port conformance and errors)

`GmailAdapter` implements `MailProvider` (`gmail.adapter.ts:27`). `fake = false`. Each API call mints an access token from the refresh token (`:179-194`) and uses a 20s timeout (`:14`, `:171`, `:214`). History is capped at 20 pages (`:15`, `:110`).

Errors are `MailProviderError` with `kind`: `"auth"` | `"retry"` | `"permanent"` (`mail-provider.port.ts:10-18`):

- Token refresh: `invalid_grant` / `unauthorized_client` / `invalid_client` → `auth` (`gmail.adapter.ts:188-191`); other token failures → `retry`.
- HTTP 401/403 (unless rate-limit text) → `auth` (`:224-227`); 429/5xx → `retry`; other 4xx → `permanent`; network → `retry`.
- History 404 → `{ expired: true }` (`:125-127`), matching the port’s expired page.
- `revoke`: HTTP 400 treated as success (`:174-176`); other failures → `retry`.
- `findByMessageIdHeader`: empty → `null` (`:102-103`).
- Internal `NotFound` extends `MailProviderError` (`:235-238`). `message()` 404 becomes that typed error via `call` (`:223`).

Callers branch on `MailProviderError.kind` (`sending.service.ts:182-188`; `sync.service.ts:124-125`; `mailboxes.service.ts:234-236`).

### Fake vs Gmail (LSP)

`FakeMailProvider` implements `MailProvider` (`fake-mail-provider.ts:15`). Substitutability gaps:

| Contract | Gmail | Fake | Harm |
| --- | --- | --- | --- |
| `history` expired page | 404 → `{ expired: true, historyId }` | Always `{ expired: false }` (`:75-80`) | `SyncService` expired path (`sync.service.ts:76-80`) cannot run against the fake without extra mutation |
| `message` missing id | `MailProviderError` (`permanent`) | Raw `Error` (`fake-mail-provider.ts:86`) | Callers that key off `MailProviderError` see a different type |
| `connect` bad code | `MailProviderError` `permanent` | Non-`fake:` code → `unknown@example.com` (`:35-42`) | Failure mode differs; callback then fails `wrong_account` instead of `failed` |
| `connect` scopes | Full Google scope URLs | Short names `gmail.send`, `gmail.readonly` (`:41`) | `MailboxesService.callback` skips the `/gmail.send` check when `provider.fake` (`mailboxes.service.ts:140`) — callers must know which adapter they have |
| `authorizationUrl` | Uses `codeChallenge` (PKCE) | Parameter omitted; PKCE ignored (`:30-33`) | Tests never exercise the PKCE round trip the port requires |
| `revoke` | Can throw `MailProviderError` `retry` | Always resolves (`:92-95`) | Disconnect retry path untested unless `failNext` is set |
| Failures | Rejected promises with `MailProviderError` | `failNext` or raw `Error` (`:116-128`) | Tests can inject a typed error; default missing-message path does not |

The `provider.fake` branch is evidence the two adapters are not fully substitutable behind the port (`solid.md` LSP: adapters honor the same contract).

OCP: `outreach.module.ts:49-64` chooses Fake vs Gmail with `GMAIL_FAKE`. A third mailbox provider would edit that factory. Decision 0004 wants a new adapter file; the factory is a closed two-way choice today.

---

## 4. Processors thin? NestJS roles

### Processors (`outreach.processors.ts`, 107 lines)

| Class | Queue | `process` does |
| --- | --- | --- |
| `OutreachDraftsProcessor` | `outreach-drafts`, concurrency 2 | `AUTOMATIC_TICK_JOB` → `automatic.tick()`; else `generation.run(...)` (`:25-29`) |
| `OutreachSendProcessor` | `outreach-send`, concurrency 4 | send tick → `sending.tick()`; summary tick → `summary.tick()`; send-draft → `sending.send(draftId)` (`:42-47`) |
| `OutreachSyncProcessor` | `outreach-sync`, concurrency 2 | sync tick → `sync.tick()`; sync-mailbox → `sync.sync(mailboxId)` (`:57-61`) |
| `OutreachSchedules` | (bootstrap) | `upsertJobScheduler` for four ticks (`:79-106`) |

**Verdict:** processors are thin edges. No eligibility, Prisma, or Gmail calls. They dispatch on `job.name` (closed `if` chains). `OutreachSendProcessor` multiplexes send and daily summary on one queue and injects two services. `modules.md`: a processor calls one service method. These call one method **per job name**, after a name switch.

Processors live under `services/`, not a worker-edge folder (P1-A1-G5-011). Layout gap, small harm while they stay this thin.

`OutreachWorkerModule` (`outreach.module.ts:108-111`) registers the three processors and `OutreachSchedules`. It imports `OutreachModule`, so the worker still constructs HTTP controllers (P1-A1-007).

### NestJS roles

| Piece | Role | Conformance |
| --- | --- | --- |
| `OutreachModule` | HTTP context module: four controllers, shared providers, three queues | One feature module per context. `exports: [...shared, BullModule]` (`:103`) re-exports every service (P1-A1-G5-008). |
| `OutreachWorkerModule` | Worker processors + schedules | Companion worker module (`modules.md` rule 1). |
| `OUTREACH_REPOSITORY` / `MAILBOX_REPOSITORY` | `useClass` Prisma implementations | Token pattern holds. |
| `MAIL_PROVIDER` | `useFactory` Fake vs Gmail | Port + token holds. Factory is a two-way switch. |
| `OUTREACH_CLOCK` | `useValue: () => new Date()` | Test seam. |
| `DraftsController` | Validate → one service call | Mostly thin. `list` / `listCalls` strip undefined query fields (`drafts.controller.ts:33-39`, `:71-77`). Injects three services. |
| `MailboxesController` | OAuth redirect + cookies | HTTP-edge cookie/redirect is expected. `list` composes `sending.enabled`, `mailboxes.fake`, and `mailboxes.senders()` (`:31-36`). |
| `MailboxesService.cipher()` | `new TokenCipher(...)` | Service constructs infrastructure (`mailboxes.service.ts:11`, `:258-264`). DIP smell (P1-A1-G5-010). |
| `index.ts` | Barrel | Exports module, `CampaignsService`, `DraftsService`, and view types. No other context imports the barrel except composition (`domain-modules.ts`). |

Services depend on repository and `MailProvider` ports. Prisma stays in `infrastructure/`. Gmail SDK stays in `gmail.adapter.ts`. `DraftsService` / `SendingService` inject `LlmClient` and query services from other barrels — allowed, wide.

`SendingService` constructor: 11 collaborators (`:47-59`). Public surface: `enabled`, `tick`, `send`, `recordComplaint`, `pauseIfBouncing`, `suppress` (6). Mixes pacing tick, per-draft send, complaint, bounce pause, and suppression writes.

`MailboxesService`: 265 lines, 7 constructor deps, **14** public members (`fake`, `redirectUri`, `senders`, `find`, `findByEmail`, `start`, `callback`, `disconnect`, `testSend`, `token`, `recordFailure`, `markSent`, `markSynced`, `connected`). Mixes sender allow-list, OAuth PKCE, token decrypt, test send, and mailbox status updates used by send/sync.

---

## 5. Eligibility stays one place?

**Rule body: yes.** `checkEligibility` lives only in `src/domains/outreach/domain/eligibility.ts:20-29`. Grep of the repo: production callers are `drafts.service.ts:138` (create) and `sending.service.ts:270` (send). Unit tests import the same function. No second copy of the seven rules.

**Call sites vs Decision 0013 / constitution:**

| Moment | Decision 0013 / CLAUDE.md | Code |
| --- | --- | --- |
| Draft created | Full eligibility | `checkEligibility` in `generate` (`drafts.service.ts:138-151`) |
| Draft approved | Decision 0013 parenthetical: suppressed contact’s draft is cancelled. Constitution: “eligibility rules in `eligibility.ts`” | `review` (`:236-241`) re-checks **suppression only**. Does not call `checkEligibility`. Replied / recontact / region / fresh jobs are not re-evaluated at approve. |
| Before send | Full eligibility | `recheck` (`sending.service.ts:255-281`) gathers facts and calls `checkEligibility` |

Fact-gathering is duplicated: `DraftsService.policy` (`:371-386`) and `SendingService.recheck` (`:263-268`) both default missing `companyId` to `"full"` and both copy the personal-data union instead of a shared helper. The **verdict function** is still one place.

Call-list writes (`drafts.service.ts:121-136`) use suppression matchers directly. That is phone outreach, outside `checkEligibility` (email rules).

`solid.md` still correctly cites `eligibility.ts` as the named rule set. Approve is a narrower suppression gate, which matches Decision 0013’s parenthetical and misses the constitution’s “when it is approved” wording if that sentence means the full rule set.

---

## 6. Single-letter names (outreach)

`solid.md`: names are words, except conventional loop indexes. Grep of `src/domains/outreach` found widespread single-letter bindings. Representative hotspot instances:

| File | Examples |
| --- | --- |
| `prisma-outreach.repository.ts` | `json(v)` `:28`; `toCampaign(r)` `:29`; `const r` `:107`; `let c` `:157`; `for (const d of drafts)` `:161`; `const s = out[r.variant]` `:284`; `const k` `:501` |
| `drafts.service.ts` | `list(f)` `:178`; `for (const g of groups)` `:116`; `const d` `:183`; `let c` `:273`; `group`: `p`, `c`, `g` `:405-410` |
| `sending.service.ts` | `for (const c of …)` `:72`; `const d` / `const c` `:103-105`; `catch (e)` `:180` |
| `mailboxes.service.ts` | `for (const p of …)` `:68`; `for (const s of …)` `:69`; `const m` `:84`; `const s = this.links.verifyState` `:128` |
| `gmail.adapter.ts` | `fetchImpl: (u, i)` `:32`; `oauth: (c, …)` `:33`; `const p` `:71`; `const r` `:82`; `const m` `:102`; `const h` `:152` |
| `fake-mail-provider.ts` | `const q` `:31`; `const m` `:56`; `const e` `:118` |
| `eligibility.ts` | `checkEligibility(f: EligibilityFacts)` `:20` |

Loop indexes (`page`, `i` in some maps) are the allowed exception. `r` for a Prisma row and `d` for a draft are the local dialect. Harm is readability in the 636-line repository and the 429-line drafts service, where the same letter means different things in nearby methods (`c` = campaign, counts, or hiring contact).

---

## Findings

### P2-A2-G5a-001

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-001 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/outreach/infrastructure/prisma-outreach.repository.ts:L1-L636` |
| Evidence | Two `@Injectable()` classes in one file: `PrismaOutreachRepository` (L67-566) and `PrismaMailboxRepository` (L572-636). Ports and tokens are already split. Inline mappers L28-40 and L568-569; no `*.mapper.ts`. `PrismaOutreachRepository` implements ~39 public methods. `tokenOf` L629-635 sits in the same file as draft/campaign/call queries. |
| Rule broken | `solid.md` file > 250, one exported concept, class > 7 methods; `modules.md` mapper at the boundary; Phase 1 asked to confirm harm (P1-A1-G5-009) |
| Impact | Now: mailbox-token work and draft-send work share one review unit. At 10× campaigns, every outreach persistence change still lands in this file. |
| Fix | Split `prisma-mailbox.repository.ts` (and a mailbox mapper). Move campaign/draft/call mapping to `outreach.mapper.ts`. Keep the existing two tokens. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G5a-002

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-002 |
| Severity | High |
| Category | ISP |
| Location | `src/domains/outreach/repositories/outreach.repository.ts:L24-L136` |
| Evidence | `OutreachRepository` declares 39 abstract methods spanning campaigns, drafts, send claims, reply/bounce marks, automatic-mode stats, summaries, and calls. `MailboxRepository` has 7 methods (within the ~8 flag). Consumers inject the 39-method port: `DraftsService` (draft/call/eligibility lookups), `SendingService` (send claims), `SyncService` (`findSentByThread`, `markReplied`, `markBounced`). |
| Rule broken | `solid.md` ISP: repository > ~8 methods; consumer uses a fraction of a port |
| Impact | Now: unit tests stub a 39-method surface. At 10×, a send-path edit can call draft-query methods on the same object; the port cannot express “send store” vs “draft store”. |
| Fix | Split by role: campaign store, draft store, send/claim store, call store (mailbox already split). Keep one Prisma implementation per role, or one class that implements several small ports. |
| Effort | L |
| Verified | Suspected |

### P2-A2-G5a-003

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-003 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/outreach/services/drafts.service.ts:L76-L429` |
| Evidence | 429 lines, 10 constructor deps (L79-90). Responsibilities: generate + call list L92-176; list/get L178-189; edit L192-215; review L221-264; footer view L272-302; createDraft + LLM L304-369; region snapshot L371-386; posting page loop L388-400; grouping L402-428. Public method count is 5. |
| Rule broken | `solid.md` file > 250, constructor > 5; service that orchestrates and does I/O; DDD anti-pattern “fat service (> 300 lines)” |
| Impact | Now: eligibility fact-gathering, approval, footer render, and Claude live in one class. At 10× leads/week, generate walks every fresh posting in process (L388-400) and every draft change reviews this file. |
| Fix | Split draft query/review/view from generation. Keep `checkEligibility` in `domain/`. Move grouping to a domain function. Queue already exists (`DraftGenerationService`); the generate body can shrink behind it. |
| Effort | L |
| Verified | Suspected |

### P2-A2-G5a-004

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-004 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/outreach/services/sending.service.ts:L44-L283` |
| Evidence | 283 lines, 11 constructor deps (L47-59). `tick` L66-99 paces mailboxes; `send` L102-191 claims, rechecks eligibility, calls Gmail; `recordComplaint` L194-207; `pauseIfBouncing` L210-220; `suppress` L222-228; `pause` L230-252; `recheck` L255-282. Depends on `DraftsService.get` to render the outbound text (L153). |
| Rule broken | `solid.md` file > 250, constructor > 5 |
| Impact | Now: complaint handling and bounce pause share a class with the send tick. At 10× sends, changing pacing means reading complaint/suppression paths. |
| Fix | Keep `tick` + `send` as the send service. Move complaint, bounce pause, and suppression writes to a campaign-safety service. Render outbound text without injecting the full `DraftsService`. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G5a-005

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-005 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/outreach/services/mailboxes.service.ts:L43-L265` |
| Evidence | 265 lines, 7 constructor deps, 14 public members. `start`/`callback` L94-159 run OAuth; `token` L217-229 decrypts; `testSend` L185-214 builds and sends mail; `recordFailure` / `markSent` / `markSynced` L232-252 are used by send and sync. |
| Rule broken | `solid.md` file > 250, class > 7 public methods, constructor > 5 |
| Impact | Now: send and sync depend on a class that also owns the Google connect round trip. At 10× mailboxes, a token-decrypt change and an OAuth change share one class. |
| Fix | Keep connect/disconnect/test-send on `MailboxesService`. Move `token`, `recordFailure`, `markSent`, `markSynced` behind a mailbox-session helper used by send and sync. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G5a-006

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-006 |
| Severity | Medium |
| Category | ISP |
| Location | `src/domains/outreach/adapters/mail-provider.port.ts:L50-L68`; consumers `sending.service.ts:49,143,165`; `sync.service.ts:43,72-83`; `mailboxes.service.ts:48,113-143,166,201` |
| Evidence | Eight methods plus `fake`, covering OAuth, send, and inbox history. `SendingService` uses `send` and `findByMessageIdHeader`. `SyncService` uses `profile`, `history`, `message`. `MailboxesService` uses connect, profile, revoke, and test `send`. |
| Rule broken | `solid.md` ISP (~8 methods; consumer uses a fraction) |
| Impact | Now: a send test must stub history and OAuth. At 10×, a second mailbox provider must implement inbox sync even if it only sends. |
| Fix | Split `MailboxConnectPort`, `MailSendPort`, `MailInboxPort`. Adapters may implement all three; services depend on the role they call. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G5a-007

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-007 |
| Severity | Medium |
| Category | LSP |
| Location | `src/domains/outreach/adapters/fake-mail-provider.ts:L30-L95`; `gmail.adapter.ts:L106-L176,L223`; `mailboxes.service.ts:L140`; `sync.service.ts:L76-80,L124-125` |
| Evidence | Fake `history` never returns `expired: true`. Fake `message` throws raw `Error`; Gmail throws `MailProviderError`. Fake `connect` maps a bad code to `unknown@example.com` and returns short scope names; `MailboxesService` skips the `/gmail.send` check when `provider.fake`. Fake `authorizationUrl` ignores PKCE. Fake `revoke` never fails. |
| Rule broken | `solid.md` LSP: adapters honor the same errors, empty results, and options; Decision 0004 |
| Impact | Now: expired-history, missing-message, and scope-denial paths are Gmail-only unless tests set `failNext`. The `fake` flag is a caller-side branch. At 10×, a third adapter that copies the fake will drift from Gmail. |
| Fix | Fake returns the same `MailProviderError` kinds, can expire history, returns full scope URLs (or the port documents short names), and honors PKCE parameters. Drop `provider.fake` branches in services; use the port’s `fake` only for UI labelling. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G5a-008

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-008 |
| Severity | Medium |
| Category | DIP |
| Location | `src/domains/outreach/services/mailboxes.service.ts:L11,L258-L264` |
| Evidence | `MailboxesService` imports `TokenCipher` from `../infrastructure/token-cipher.js` and constructs it with `new TokenCipher(key)`. Repository access goes through `MAILBOX_REPOSITORY`; the cipher does not. |
| Rule broken | `solid.md` D; `modules.md` ports as tokens |
| Impact | Now: mailbox unit tests need the real cipher or a path mock. At 10×, swapping encryption means editing the service. |
| Fix | Add a `TOKEN_CIPHER` port + token; bind `TokenCipher` in the module. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5a-009

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-009 |
| Severity | Medium |
| Category | SRP / eligibility home |
| Location | `src/domains/outreach/domain/eligibility.ts:L20-L29`; `drafts.service.ts:L138,L236-L241`; `sending.service.ts:L270` |
| Evidence | `checkEligibility` is the only copy of the seven rules. Create and send call it. Approve (`review`) re-checks suppression only and does not call `checkEligibility`. Fact-gathering for `personalData` is duplicated in `drafts.service.ts:371-386` and `sending.service.ts:263-268`, both defaulting missing `companyId` to `"full"`. |
| Rule broken | CLAUDE.md Outreach Rule (eligibility at create, approve, and send; new rules only in `eligibility.ts`); Decision 0013 (approve cancels suppressed contacts — narrower). `solid.md` cites `eligibility.ts` as the named rule set. |
| Impact | Now: a contact who replied or left the recontact window after draft create can still be approved; send `recheck` still cancels. At 10×, a new rule added only to `checkEligibility` will run at create and send, not at approve, unless `review` starts calling it. |
| Fix | Keep rules in `eligibility.ts`. Call `checkEligibility` at approve with the same facts as send (or document that approve is suppression-only and align CLAUDE.md). Share one fact-gathering helper for draft and send. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5a-010

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-010 |
| Severity | Low |
| Category | NestJS / processors |
| Location | `src/domains/outreach/services/outreach.processors.ts:L16-L61`; `outreach.module.ts:L49-L64,L103,L108-L111` |
| Evidence | Processors dispatch on `job.name` to one service method; no business rules. `OutreachSendProcessor` handles send tick, summary tick, and send-draft on one queue. `MAIL_PROVIDER` factory is a `GMAIL_FAKE` two-way choice. `OutreachModule` exports every shared provider plus `BullModule`. Processors sit in `services/`. |
| Rule broken | `modules.md` processor calls one service method; encapsulation (export only what others need); Decision 0004 add-a-file for a new provider |
| Impact | Now: thin enough. At 10×, a new job name edits the processor switch; a new mail provider edits the factory. |
| Fix | One processor class per job family, or a name→handler map. Register mail adapters in a small factory map. Narrow module exports (P1-A1-G5-008). |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5a-011

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-011 |
| Severity | Low |
| Category | SRP (function names) |
| Location | Outreach hotspot files; grep `src/domains/outreach` |
| Evidence | Single-letter bindings are the local dialect: `r` rows, `d` drafts, `c` campaigns/contacts/counts, `g` groups, `m` mailboxes, `f` filters, `e` errors. Examples: `prisma-outreach.repository.ts:107,157,161`; `drafts.service.ts:116,273,405-410`; `sending.service.ts:103-105`; `gmail.adapter.ts:32-33,71`. |
| Rule broken | `solid.md` function SRP: names are words, not single letters, except loop indexes; `progress.md` open question 3 |
| Impact | Now: readers decode `c` from context. At 10×, the 636-line repository and 429-line drafts service stay harder to review. |
| Fix | Rename to `row`, `draft`, `campaign`, `group`, `mailbox` in the hotspot files when those files are split. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G5a-012

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-012 |
| Severity | Low |
| Category | SRP / god-schema cousin |
| Location | `src/domains/projects/domain/project-config.schema.ts:L206-L231`; outreach readers `drafts.service.ts:95`, `sending.service.ts:75`, `mailboxes.service.ts:69` |
| Evidence | Outreach YAML is still a fragment of the projects god-schema. Outreach has no `config/outreach.config.schema.ts`. Same finding as P1-A1-G5-001; this pass confirms the hotspot services still depend on the full `ProjectConfig` via `getConfig`. |
| Rule broken | `solid.md` “another `project-config.schema.ts`?”; target shape L69-78 |
| Impact | Now: outreach config edits `projects`. At 10× projects, outreach cannot version its own keys. |
| Fix | Outreach-owned config fragment; `projects` composes. Narrow `getOutreachSettings` after the split. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G5a-013

| Field | Content |
| --- | --- |
| ID | P2-A2-G5a-013 |
| Severity | Info (positive) |
| Category | DIP / ports |
| Location | `outreach.tokens.ts`; `outreach.module.ts:67-70`; `gmail.adapter.ts:27,179-232`; `eligibility.ts:20-29` |
| Evidence | Repositories and `MailProvider` are injected by token. Prisma and the Google client stay in infrastructure/adapters. Gmail errors are typed `auth` / `retry` / `permanent`. Eligibility rules are one function. Processors contain no business rules. Cross-context imports in the files read use barrels. |
| Rule broken | none |
| Impact | Baseline for Phase 5. Keep these when splitting the hotspots. |
| Fix | No change. |
| Effort | — |
| Verified | Suspected |

---

## Counts (this pass)

| Severity | Count |
| --- | --- |
| High | 3 |
| Medium | 6 |
| Low | 3 |
| Info | 1 |
| **Total** | **13** |

---

## Open questions for G5b / Phase 5

1. Should approve call full `checkEligibility`, or is Decision 0013’s suppression-only approve the intended contract?
2. After the repository split, do send claims stay on the draft store or move to a send store?
3. Should `MailProvider.fake` remain on the port, given services already branch on it?
