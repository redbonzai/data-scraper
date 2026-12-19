# A2 — SOLID & SRP — G4 rest (leads, extraction, enrichment)

Phase 2 Design conformance. Read-only assessment. Date: 2026-12-19.

Calibration: `src/domains/projects/domain/project-config.schema.ts`. Standards: `solid.md`, `modules.md`. Discovery: `phase-1-discovery.md`. Prior G4 notes: `raw/A1-G4.md`.

Load now / 10×: 500–1,000 leads/week → 10,000; 1 project → 10+.

Jobs (`company-jobs.service.ts` and siblings) are out of this pass. Every finding stays `Verified: Suspected`.

---

## Verdicts (the five questions)

| Question | Verdict | Harm? |
| --- | --- | --- |
| Is `prisma-lead.repository.ts` a god-repo (ISP + SRP)? | **Yes, SRP.** 536 lines, 9 public methods, two aggregates (Company + Contact), mappers + query filters + write rules in one class. **ISP at the port is weaker:** the only injector is `LeadsService`, and it calls all 9 methods. | **Yes for SRP.** Line count is the flag; harm is mixed reasons to change plus domain rules living in infrastructure. ISP harm sits on `LeadsService` (outreach only reads `getCompany`). |
| Is `company-draft.ts` cohesive? | **Mostly yes** as “fold site findings into a Company draft under a decided policy.” Extra jobs: shared types, `inferCountry`, `splitNameTitle`. 258 lines is a flag, not a failure. | **Limited today.** Harm is the 103-line `buildCompanyDraft` plus compile-time dependence on extraction/compliance types (P1-A1-G4-004). |
| Does `finder()` `new` adapters (DIP/OCP)? | **Confirmed.** `ContactFinder` exists; there is no `CONTACT_FINDER` token. `finder()` does `new FakeContactFinder()` / `new ApolloContactFinder()` and `if (provider !== "apollo")`. | **Yes.** Tests stub HTTP. Phase 10 “more providers” edits this service. Decision 0004. |
| Extractor files: one job or many? | **Many.** `contact-extractors.ts` is emails + phones + socials. `structured-extractors.ts` is JSON-LD (six finding kinds) + microdata addresses + US text addresses + `formatAddress`. | **Yes at file SRP.** Adding a social network and changing email junk-domains edit the same file. `extractRules` already composes functions, so a split is cheap. |
| NestJS roles | Controllers, handlers, and the backfill processor are thin. Repositories sit behind tokens. **EnrichmentService constructs adapters.** Modules export repository tokens. | Role mix is real on enrichment. Thin edges are in good shape. |

---

## Another `project-config.schema.ts`?

None of these files is a second Zod god-schema.

| File | Verdict |
| --- | --- |
| `project-config.schema.ts` | Still the canonical god-schema (P1-A1-001). This pass did not re-open it. |
| `prisma-lead.repository.ts` | Persistence god-file, not a config schema. Closest local cousin: one class owns every leads table write and read. |
| `company-draft.ts` | One aggregate builder. Not a god-schema. |
| `contact-extractors.ts` / `structured-extractors.ts` | Multi-extractor files, closer to `job-api.adapters.ts` than to the god-schema. |
| `enrichment.service.ts` | Local god-service for two paid flows plus provider construction. |

---

## NestJS roles

| Unit | Role expected | What the code does | Verdict |
| --- | --- | --- | --- |
| `LeadsController` | thin: DTO → one service call | Five GETs, each one `LeadsService` call. `defined()` drops unset query keys. | Good |
| `LeadsHandlers` | thin worker edge | One service call per event. Registered only on `LeadsWorkerModule`. | Good |
| `LeadsService` | orchestrate, no Prisma | Calls extraction, crawling, projects, compliance, then the repo. 10 public methods, 7 constructor deps. Mixes rebuild/write with list/get. | Flag: constructor > 5, methods > 7, ISP |
| `PrismaLeadRepository` | persist + map | Persist, map, filter, **and** keep-person / suppression-match / scrape-replace rules. No `*.mapper.ts`. | SRP harm |
| `ExtractionController` / `BackfillController` | thin | One service call each. Backfill `POST` returns 202. | Good |
| `PageExtractionsHandler` / `ReadSiteProcessor` | thin | Map payload / job data, call `ExtractionService`. | Good |
| `ExtractionService` | orchestrate storage + rules + outbox | Calls `extractRules` (pure), storage, repo, outbox. 6 constructor deps, 3 public methods, 163 lines. | Cohesive; constructor flag only |
| `EnrichmentController` | thin | `usage()` only. | Good |
| `EnrichmentService` | orchestrate spend + cache | Also constructs adapters, reads secrets, switches on provider name. 371 lines, 5 constructor deps, 4 public methods. | DIP/OCP harm |
| `ApolloContactFinder` | adapter behind port | Implements `ContactFinder`; timeout, typed `EnrichmentError`. 185 lines. | Good adapter; not injected |
| `EnrichmentLookupRepository` | cache + ledger | 4 methods, one table. `result: unknown` forces casts in the service. | Acceptable size; weak typing |
| Modules | encapsulate | `LeadsModule` / `ExtractionModule` / `EnrichmentModule` export repo tokens via `exports: shared`. No `forwardRef`, no feature `@Global()`. Worker modules exist for leads and extraction. Enrichment has no worker module (sync from jobs). | Encapsulation gap (P1-A1-011) |

`ExtractionService` constructor deps: repository, `SitesService`, `StorageService`, `TransactionRunner`, `OutboxService`, clock = 6.

`LeadsService` constructor deps: repository, extraction, sites, projects, suppressions, tx, clock = 7.

---

## Method and size flags

| File | Lines | Public methods | Constructor deps | Notes |
| --- | --- | --- | --- | --- |
| `prisma-lead.repository.ts` | 536 | 9 | 1 | `saveDraft` L97–228 (132 lines); `saveHiringContact` L456–535 (80); `findCompany` L312–360 (49) |
| `lead.repository.ts` | 46 | 9 abstract | — | Over ~8 ISP flag |
| `leads.service.ts` | 172 | 10 | 7 | Under 250 lines; method and dep flags |
| `company-draft.ts` | 258 | 4 exported functions + types | — | `buildCompanyDraft` L135–237 (103 lines) |
| `contact-extractors.ts` | 253 | 6 exported functions | — | Three extractor families |
| `structured-extractors.ts` | 230 | 6 exported functions | — | `extractJsonLd` L78–167 (90 lines) |
| `enrichment.service.ts` | 371 | 4 + `creditPrices` getter | 5 | `findHiringPerson` L267–347 (81 lines); `finder()` L120–129 |
| `apollo.adapter.ts` | 185 | 4 port methods | 2 | Under flags |
| `extraction.service.ts` | 163 | 3 | 6 | Constructor flag only |

---

## ISP detail: who uses which lead methods

`LeadRepository` is injected only in `LeadsService`. `LeadsService` calls every abstract method. So the Phase 1 “split if consumers use a fraction” test **does not fire at the repository**.

`LeadsService` consumers:

| Consumer | Methods used | Write methods received unused |
| --- | --- | --- |
| `LeadsController` | list/get companies and contacts | `rebuildFromSite`, `applySuppression`, `saveHiringContact`, `hiringOptions`, `companyIdsByDomain` |
| `LeadsHandlers` | `rebuildFromSite`, `applySuppression` | all query methods |
| jobs `JobPostingsService` | `companyIdsByDomain` | write methods |
| jobs `HiringContactsService` | `hiringOptions`, `saveHiringContact` | list/get |
| jobs `CompanyJobsService` | `listCompanies`, `companyIdsByDomain`, `getCompany` | write methods |
| outreach drafts/sending | `getCompany` only | every write method |

ISP harm is confirmed at **`LeadsService`**, not at `LeadRepository`. That matches P1-A1-G4-012; this pass confirms outreach and jobs list-reads take a write-capable service.

---

## Domain rules inside `PrismaLeadRepository`

These are reasons to change that belong in `domain/` or `LeadsService`:

- `saveDraft` L115–116: a hand-set segment is not downgraded to `"unknown"`.
- `saveDraft` L212–226: scrape rows missing from this draft are deleted; manual / CSV / enrichment rows stay.
- `applySuppression` L233–262: domain match includes emails ending `@domain` or `.domain`; contacts with a suppressed email become suppressed.
- `saveHiringContact` L485–532: named people kept only when `personalData === "full"` (Decision 0006); a person’s email is stored only with the person.
- `hiringOptions` L438–453: people without email dropped; hiring vs general inboxes; fax phones skipped.

Mappers `toSummary` / `toPoint` / `toContactSummary` live in the same 536-line file. `modules.md` rule 11 asks for mappers at the boundary. Leads has no `infrastructure/*.mapper.ts`.

---

## Enrichment `finder()` — confirmation

```120:129:src/domains/enrichment/services/enrichment.service.ts
  private finder(): ContactFinder | string {
    if (this.usingFake) return new FakeContactFinder();
    const { provider, account } = this.settings;
    if (!account) return `No enrichment provider named "${provider}" in providers.yaml`;
    if (!account.enabled) return `${provider} is turned off in providers.yaml`;
    if (provider !== "apollo") return `${provider} is not supported yet`;
    const key = this.providers.secret(account.api_key_env);
    if (!key) return `${account.api_key_env} is not set`;
    return new ApolloContactFinder(key, this.fetchFn);
  }
```

Evidence:

- Port: `contact-finder.port.ts` `ContactFinder` (4 methods — small, good ISP).
- Tokens: `enrichment.tokens.ts` has lookup repo, HTTP fetch, clock. **No finder token.**
- Module: `enrichment.module.ts` registers only the lookup repo and `EnrichmentService`.
- Service imports concrete `ApolloContactFinder` and `FakeContactFinder` (L5, L13).
- Tests construct `EnrichmentService` with a fake `fetchFn` (`enrichment.spec.ts` L299+). Adapter unit tests `new ApolloContactFinder(...)` directly. No test substitutes a `ContactFinder`.
- `FakeContactFinder.provider` is `"apollo"` (L10), so cache keys collide with the real provider by design.
- Return type `ContactFinder | string` mixes a port with an admin-facing reason.
- Step and error strings hardcode `"Apollo"` (`companyJobs` L237, `findHiringPerson` L289+).

Decision 0004: the context that needs a provider owns the port **and** a Symbol token; every port has a fake. The port and fake exist. The token and injection do not.

---

## Extractor composition

`extract-rules.ts` `extractRules` calls ten functions from three files. Adding a finding kind edits `extract-rules.ts` **and** one extractor file. That is a short closed list, not a registry. Harm is smaller than `jobAdapterSchema` because extractors are intra-context and already split by function.

`structured-extractors.ts` imports `canonicalSocial` from `contact-extractors.ts`. JSON-LD socials depend on the contact-extractor file.

`formatAddress` is exported from the extraction barrel (`index.ts` L7). Grep of `src/` found no importer outside extraction. Outreach has its own `formatAddress` in `message.ts`.

`defaultCountryFor` in `extract-rules.ts` and `CC_TLDS` in `company-draft.ts` are two ccTLD→country maps.

---

## Single-letter names

`solid.md`: names are words, except conventional loop indexes. Sort comparators `a`/`b` treated as conventional. Query DTO `q` is the OpenAPI search param; still a single letter in controller locals.

### leads

| File:line | Name | Role |
| --- | --- | --- |
| `prisma-lead.repository.ts:17` | `v` | json helper arg |
| `:27,:46,:64` | `r`,`p`,`c` | mapper args |
| `:97` | `d` | `CompanyDraft` param |
| `:131,:155,:180,:198` | `c`,`p`,`l`,`h` | loop items (contacts, points, locations, signals) |
| `:232` | `n` | suppression count |
| `:268,:313,:371,:408,:423` | `f`,`r`,`c` | filter / row locals |
| `leads.service.ts:51,:59,:99,:130,:140,:160` | `p`,`c`,`w`,`o`,`m` | project, config, company, contact, options, matcher |
| `company-draft.ts:81–84,:89,:94,:103,:119,:139,:173,:186,:199,:241` | `m`,`k`,`w`,`f`,`s`,`p`,`a` | tally, findings, name string, person, address, point |
| `leads.controller.ts:7,:15,:28,:34` | `o`,`v`,`q` | defined() helper and query DTOs |
| `hiring.ts:38–47` | `p`,`t`,`w` | person, title, wanted title (`i` is an index) |

### extraction

| File:line | Name | Role |
| --- | --- | --- |
| `contact-extractors.ts:67,:81,:123–132,:161–174,:217–238` | `l`,`e`,`m`,`p`,`u`,`s` | local-part, email, match, phone, URL, social spec |
| `structured-extractors.ts:24,:32,:46,:51,:62,:64,:95,:111,:125,:173,:211` | `v`,`a`,`p`,`t`,`f`,`s`,`m` | raw value, address, phone, telephone, finding, sameAs, match |
| `extraction.service.ts:120,:144,:157` | `p`,`e` | page, extraction |
| `page-extractions.handler.ts:13` | `p` | event payload |
| `extraction.repository.ts:7` / prisma repo | `e`,`r` | extraction / row |
| `html-document.ts`, `finding.ts`, `profile-extractors.ts` | `s`,`m`,`a`,`v`,`o`,`b`,`t`,`d`,`p` | parse helpers and loops |

### enrichment

| File:line | Name | Role |
| --- | --- | --- |
| `enrichment.service.ts:90,:105,:110,:267,:291` | `d`,`u`,`i`,`e`,`q`,`c` | date, url, init, enrichment config, query, candidate |
| `enrichment-lookup.repository.ts:18` | `l` | lookup record |
| `apollo.adapter.ts:13,:84,:88,:89` | `s`,`q`,`t`,`l` | zod string, query, title, location |
| `contact-finder.port.ts:34` | `q` | people query |
| `fake-contact-finder.ts:12,:52,:69` | `q`,`n`,`m` | query, job index, regex match |
| `people.ts:94,:107–121,:129` | `c`,`t`,`i`,`p`,`q` | country, title, index, person, query |
| prisma lookup repo `:39` | `r` | aggregate row |

This is widespread. Harm is readability in the 536-line repository and the extractor files, where `p` means point, phone, person, or page depending on the function.

---

## Findings

IDs: `P2-A2-G4R-nnn`. All `Verified: Suspected`.

### P2-A2-G4R-001

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-001 |
| Severity | High |
| Category | SRP |
| Location | `src/domains/leads/infrastructure/prisma-lead.repository.ts:L1-L536`; `src/domains/leads/repositories/lead.repository.ts:L13-L46` |
| Evidence | 536 lines, 9 public methods. One class writes Company, CompanyProject, Contact, CompanyContactPoint, CompanyLocation, HiringSignal and serves company/contact list+detail plus hiring options. `saveDraft` is 132 lines. Domain rules listed above live in infrastructure. No mapper file. `domain-design.md` names two aggregates: Company and Contact. |
| Rule broken | `solid.md` SRP (file > 250, class > 7 methods); `modules.md` rule 11 mappers at the boundary; one owner per aggregate cluster |
| Impact | Now: a list-filter change, a hiring-contact ingest change, and a scrape-replace change share one file and one integration suite (`test/integration/leads.integration.spec.ts`). At 10× leads/week, this class is the leads persistence bottleneck and the hardest unit to change without touching unrelated queries. |
| Fix | Split persistence by aggregate: company write (draft + locations + signals + scrape replace), contact/hiring write, company queries, contact queries. Move keep-person, suppression match, and scrape-replace rules to `domain/`. Add `lead.mapper.ts`. Keep advisory locks in the write adapters. |
| Effort | L |
| Verified | Suspected |

### P2-A2-G4R-002

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-002 |
| Severity | Medium |
| Category | ISP |
| Location | `src/domains/leads/repositories/lead.repository.ts:L13-L46`; `src/domains/leads/services/leads.service.ts:L23-L171`; `src/domains/outreach/services/drafts.service.ts:L380-L382`; `src/domains/outreach/services/sending.service.ts:L264-L267` |
| Evidence | Port has 9 methods (flag ~8). Sole injector `LeadsService` uses all 9, so port-level “fraction consumer” harm is **not** confirmed. `LeadsService` has 10 public methods mixing rebuild/write and list/get. Outreach injects `LeadsService` and calls only `getCompany`. Jobs list-reads call `companyIdsByDomain` / `listCompanies` / `getCompany`. Design names `LeadsQueryService`. |
| Rule broken | `solid.md` ISP; `domain-design.md` sync reads through the owner’s query service; P1-A1-G4-012 / P1-A1-017 |
| Impact | Now: outreach can call `saveHiringContact` or `rebuildFromSite`. At 10× consumers (pipeline, reporting), every reader compiles against write methods. |
| Fix | Export `LeadsQueryService` for reads. Keep rebuild, suppression, and hiring-contact save on the application service used by handlers and jobs. Split the repository only after that, by the query vs write split. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G4R-003

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-003 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/leads/services/leads.service.ts:L26-L34`; public methods L40–L170 |
| Evidence | Constructor injects 7 collaborators. Ten public methods. `rebuildFromSite` loads findings, site, per-project regions, watchlists, policy, suppressions, then writes draft and links the site. File is 172 lines, so the line flag does not fire. |
| Rule broken | `solid.md` constructor > 5, class > 7 public methods |
| Impact | Now: HTTP list tests construct the rebuild graph. At 10×, query traffic and rebuild orchestration stay one class. Harm is real but smaller than 001: the file is still one leads application service. |
| Fix | After 002, the query service takes the repository only. Rebuild stays on a command service with extraction, sites, projects, suppressions, tx. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G4R-004

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-004 |
| Severity | Low |
| Category | SRP |
| Location | `src/domains/leads/domain/company-draft.ts:L1-L258` |
| Evidence | Cohesive core: `buildCompanyDraft` folds findings into a Company draft and applies an already-decided policy (generic vs full, suppressions, staffing/enterprise segment). Same file also exports `Provenance`, `ContactPointType`, `Segment`, `inferCountry`, `hasNanpPhone`, `splitNameTitle`. `views.ts` and `hiring.ts` import types from this file. `buildCompanyDraft` is 103 lines. Domain imports extraction and compliance types (P1-A1-G4-004). `splitNameTitle` is used only inside this file. |
| Rule broken | `solid.md` file > 250, function > 40; one exported concept per file |
| Impact | Now: country inference, name split, and draft fold share reviews. Harm is limited: one rebuild path, pure functions, unit-testable. At 10× finding kinds, `buildCompanyDraft`’s `if (f.kind === …)` chain grows. |
| Fix | Keep `buildCompanyDraft` as the file’s job. Move types to `domain/views.ts` or `types.ts`. Move `inferCountry` / `hasNanpPhone` next to country rules. Split the kind fold into named helpers (`addEmail`, `addPerson`, …) so the main function stays one level of abstraction. Map extraction/compliance types at the service edge (P1-A1-G4-004). |
| Effort | M |
| Verified | Suspected |

### P2-A2-G4R-005

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-005 |
| Severity | High |
| Category | DIP / OCP |
| Location | `src/domains/enrichment/services/enrichment.service.ts:L5-L13,L120-L129`; `src/domains/enrichment/enrichment.tokens.ts:L1-L4`; `src/domains/enrichment/enrichment.module.ts:L7-L16` |
| Evidence | Confirmed Phase 1 P1-A1-016 / P1-A1-G4-010. `finder()` news the fake and Apollo adapters, switches on `"apollo"`, reads the API secret, and returns `ContactFinder \| string`. No `CONTACT_FINDER` token. Module does not register a finder. Unit tests stub `fetchFn`. |
| Rule broken | `solid.md` DIP and OCP; `modules.md` ports as tokens; Decision 0004; CLAUDE.md STOP on a new closed type switch |
| Impact | Now: one provider, tests tied to HTTP. Phase 10 “more providers” edits `EnrichmentService`, the closed name check, and every `"Apollo"` step string. At 10×, a second people-data vendor cannot land as one adapter file. |
| Fix | Register `CONTACT_FINDER` with `useFactory` (fake vs named adapter from config). Service depends on the port. New provider = new adapter file + factory branch or registry. Keep estimate/confirm/cap in the service. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G4R-006

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-006 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/enrichment/services/enrichment.service.ts:L1-L371` |
| Evidence | 371 lines. One service owns usage, hiring-person search/reveal, organization lookup, organization jobs, credit estimate/confirm, cache TTLs, and monthly cap. `findHiringPerson` is 81 lines. `companyJobs` is 53 lines. Public method count is 4 (under 7). Constructor is 5 deps (at the flag). Cache constants `REVEAL_CACHE_DAYS` / `ORGANIZATION_*` live in code. |
| Rule broken | `solid.md` file > 250; service that orchestrates and holds rules; `findHiringPerson` > 40 lines |
| Impact | Now: hiring-contact spend and company-jobs spend share one class. A cache-TTL or cap change risks the other paid flow. At 10× directed runs, this is the enrichment merge hotspot. Harm is confirmed beyond line count because two Decision 0018 spend flows and provider selection share reasons to change. |
| Fix | After 005: keep a thin `EnrichmentService` facade if jobs need one type. Split hiring-person lookup, organization/jobs lookup, and usage/ledger. Move cache TTLs to `providers.yaml` `enrichment.*`. |
| Effort | M |
| Verified | Suspected |

### P2-A2-G4R-007

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-007 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/extraction/domain/contact-extractors.ts:L1-L253` |
| Evidence | 253 lines. Three sections: emails (junk domains, roles, obfuscation, `extractEmails`), phones (`extractPhones`), socials (`SOCIAL` table, `canonicalSocial`, `extractSocials`). `structured-extractors.ts` imports `canonicalSocial` from this file. |
| Rule broken | `solid.md` file SRP: one exported concept; file > 250 |
| Impact | Now: a new social network, a new role inbox, and a phone-fax tweak edit one file. At 10× extractor rules, this is a merge hotspot. Functions themselves are mostly under 40 lines (`extractEmails` 22, `extractPhones` 32, `canonicalSocial` 19). Harm is file-level, not function-level. |
| Fix | `email-extractors.ts`, `phone-extractors.ts`, `social-extractors.ts`. `extract-rules.ts` already composes by function. Point JSON-LD socials at the social file. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4R-008

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-008 |
| Severity | Medium |
| Category | SRP |
| Location | `src/domains/extraction/domain/structured-extractors.ts:L1-L230` |
| Evidence | JSON-LD walker emits company_name, description, phone, email, social, address, person, job_title (`extractJsonLd` 90 lines). Same file: `countryCode`, `addressKey`, `formatAddress`, microdata addresses, US text-address regex. Under 250 lines. |
| Rule broken | `solid.md` function > 40; file with several extractor jobs |
| Impact | Now: address-format changes and JSON-LD Person mapping share a file. `extractJsonLd` mixes six finding kinds in one loop. At 10× schema.org types, the walker grows without a per-type function. Harm is moderate: still “structured data from one page.” |
| Fix | Split `extractJsonLd` into per-type helpers. Move address key/format/country to an address module used by JSON-LD, microdata, and text extractors. Drop unused barrel export of `formatAddress` or document the consumer. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4R-009

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-009 |
| Severity | Low |
| Category | OCP |
| Location | `src/domains/extraction/domain/extract-rules.ts:L41-L54` |
| Evidence | `extractRules` spreads ten extractor calls. A new extractor edits this list. Intra-context, 55-line file, deterministic order documented. |
| Rule broken | `solid.md` OCP (hand-maintained adapter/extractor list) — mild |
| Impact | Now: one extra line per extractor. Harm is low next to 007/008. At 10× extractors (LLM in Phase 4b is a separate method, not this list), a registry would help; today the list is readable. |
| Fix | Keep the list until extractor count grows. If Phase 4b adds many rule extractors, register `{ name, extract }` in this file or a small registry. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4R-010

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-010 |
| Severity | Low |
| Category | SRP |
| Location | `src/domains/extraction/services/extraction.service.ts:L47-L54` |
| Evidence | 6 constructor deps (repository, sites, storage, tx, outbox, clock). 163 lines, 3 public methods. Orchestrates skip/fail/extract, persist, outbox. Calls pure `extractRules`. |
| Rule broken | `solid.md` constructor > 5 |
| Impact | Now: no evidence of mixed jobs. Clock is optional for tests. Harm not confirmed. |
| Fix | Leave as is unless a later pass finds extraction doing leads or crawl policy. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4R-011

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-011 |
| Severity | Medium |
| Category | Module boundary |
| Location | `src/domains/leads/leads.module.ts:L12-L23`; `src/domains/extraction/extraction.module.ts:L13-L28`; `src/domains/enrichment/enrichment.module.ts:L7-L16` |
| Evidence | Each module `exports: shared` includes the repository token. Barrels hide the tokens. Nest still exports them to importers (`LeadsModule` is imported by jobs and outreach). Confirms P1-A1-011 / P1-A1-G4-007 for this group. |
| Rule broken | `modules.md` rule 2 encapsulation |
| Impact | Now: convention keeps other contexts on services. At 10× a new consumer can inject `LEAD_REPOSITORY` and skip region/suppression rules in `LeadsService.saveHiringContact`. |
| Fix | Export only the services other contexts call (`LeadsService` or the future query/command split; `ExtractionService`; `EnrichmentService`). Keep tokens private. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4R-012

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-012 |
| Severity | Low |
| Category | ISP / barrel |
| Location | `src/domains/extraction/index.ts:L1-L7` |
| Evidence | Barrel exports `BackfillService` and `formatAddress`. Other contexts import `ExtractionService`, finding types, `FINDINGS_EXTRACTED`. Grep found no `formatAddress` importer outside extraction. Confirms P1-A1-G4-008 for extraction. |
| Rule broken | `modules.md` barrel = public surface |
| Impact | Low. Wider barrel invites the next feature to skip the service. |
| Fix | Export `ExtractionService`, finding types, events, worker module. Keep backfill and `formatAddress` off the barrel unless a consumer appears. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4R-013

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-013 |
| Severity | Low |
| Category | DIP |
| Location | `src/domains/enrichment/repositories/enrichment-lookup.repository.ts:L5,L16`; `src/domains/enrichment/services/enrichment.service.ts:L253,L263,L300,L362` |
| Evidence | Lookup `result` is `unknown`. Service casts to `ProviderOrganization`, `OrganizationJob[]`, `RevealedPerson`, `PersonCandidate[]`. Four repository methods; cache and ledger share one table, matching domain-design. |
| Rule broken | Ports should type the payload they store; Liskov/empty-result is otherwise fine |
| Impact | Now: a wrong `kind` cast fails at runtime. At 10× lookup kinds, casts multiply. |
| Fix | Type `findSince` by kind, or parse with Zod at the repository boundary. Keep one repository: 4 methods is within ISP. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4R-014

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-014 |
| Severity | Low |
| Category | SRP (naming) |
| Location | folders `src/domains/leads`, `src/domains/extraction`, `src/domains/enrichment` (tables above) |
| Evidence | Single-letter locals and params are common: `d` for draft, `f` for finding/filter, `p` for point/page/person/phone, `c` for company/contact/candidate. Loop indexes and `a`/`b` comparators excluded. |
| Rule broken | `solid.md` function names are words (`region`, not `r`) |
| Impact | Readability in the 536-line repository and extractor files. Not a runtime fault. At 10× contributors, review cost rises. |
| Fix | Rename on touch: `draft`, `finding`, `point`, `page`, `company`, `contact`. Do not do a drive-by rename of every loop index. |
| Effort | S |
| Verified | Suspected |

### P2-A2-G4R-015

| Field | Content |
| --- | --- |
| ID | P2-A2-G4R-015 |
| Severity | Low |
| Category | DIP |
| Location | `src/domains/leads/domain/company-draft.ts:L2-L3`; `src/domains/leads/services/leads.service.ts:L58-L59` |
| Evidence | Draft domain typed on extraction `SiteFinding` and compliance `PolicyDecision`. `rebuildFromSite` calls `projects.getConfig(slug)` and reads only `enterprise_watchlist`. Confirms P1-A1-G4-004 and P1-A1-015 for leads. |
| Rule broken | `solid.md` DIP; consumers depend on the fragment they enforce |
| Impact | Now: leads recompiles when unrelated project YAML keys change. Phase 4b finding-shape changes edit leads domain. |
| Fix | Leads-owned rebuild input DTO; `getWatchlist(slug)` or a leads config fragment after the schema split. |
| Effort | M |
| Verified | Suspected |

---

## What is in good shape

- Controllers, `LeadsHandlers`, `PageExtractionsHandler`, and `ReadSiteProcessor` are thin.
- `LeadsWorkerModule` / `ExtractionWorkerModule` keep handlers off the API module.
- Extraction domain has no `@domains/` imports. Enrichment is a leaf (no other-context imports).
- `ExtractionRepository` has 3 methods. `ContactFinder` has 4. `EnrichmentLookupRepository` has 4.
- `ApolloContactFinder` honors timeout, typed errors, and the port’s empty/`null` shapes.
- Prisma stays in `infrastructure/`. Services depend on abstract repositories via tokens (except the finder).
- Cross-context imports in this group go through barrels.
- No `forwardRef`, no feature `@Global()`, no `process.env` in these three folders.
- `company-draft.ts` applies a policy it receives; it does not call `decidePolicy` itself. `LeadsService` does.

---

## Counts (this pass)

| Severity | Count |
| --- | --- |
| Critical | 0 |
| High | 2 |
| Medium | 6 |
| Low | 7 |
| **Total** | **15** |

High: god-repo SRP (001), finder DIP/OCP (005).

---

## Files read

Required first: `project-config.schema.ts`, `solid.md`, `modules.md`, `phase-1-discovery.md`.

This pass: the 19 G4 files named in the prompt, plus `extract-rules.ts`, `profile-extractors.ts` (head), `hiring.ts`, `views.ts` (head), `enrichment.tokens.ts`, `leads.tokens.ts`, `leads.dto.ts`, extraction handler/processor/controllers/repository, enrichment lookup Prisma repo, Decision 0004, `domain-design.md` context table, `progress.md`, `raw/A1-G4.md`.

Grep: single-letter bindings in the three folders; `LeadRepository` / `LeadsService` consumers; `new ApolloContactFinder` / `new FakeContactFinder`; `formatAddress`; `process.env`; `forwardRef` / `@Global()`.
