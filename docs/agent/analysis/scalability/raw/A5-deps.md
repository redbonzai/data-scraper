# A5 — Maintenance, Security & Dependencies · Phase 4

**Agent:** A5 (packages, legacy leftovers, dead code)  
**Date:** 2026-12-19  
**Mode:** read-only assessment. This file is the only write.  
**Out of this pass:** auth/session crypto depth (separate A5 pass). Package-level auth libraries are named only.  
**Commands run (read-only):** `npm audit --omit=dev`, `npm --prefix web audit --omit=dev`, `npm outdated`, `npm --prefix web outdated`, plus `npm audit --json` / `npm ls` to record GHSA/CVE ids and installed versions. No `npm update`, no `npm audit fix`.  
**Calibration:** `src/domains/projects/domain/project-config.schema.ts` (255 lines). Not a dependency finding.

Owner confirmed Phase 4. `.env` was not read. Secrets were not printed.

---

## Files and sources read

- `package.json`, `web/package.json`, `package-lock.json` (root engines + vulnerable package nodes), `web/package-lock.json` (dialog node)
- `.nvmrc`, `Dockerfile`, `legacy/Dockerfile`, `legacy/package.json`, `docker/entrypoint.sh`, `.dockerignore`
- `CLAUDE.md` stack line (NestJS 11 · Node 24 Docker · Prisma 7)
- `docs/architecture-decisions/0001-rebuild-instead-of-refactor.md`
- `README.md` prerequisites, `docs/plan.md` Task 1.1, `docs/agent/standards/common/security.md` known gaps
- `.dependency-cruiser.cjs`, `.github/actions/setup-api/action.yml`, `.github/actions/setup-web/action.yml`, `.github/workflows/ci.yml`
- `src/main.ts`, `src/worker.ts`, `src/core/database/prisma-client.ts`, `src/core/config/config.module.ts`, `src/domains/crawling/adapters/page-renderer.ts`
- Grep: `src/`, `web/`, `test/` for `legacy/`; production dependency import scan; selected barrel re-exports
- `legacy/` top-level listing only (no quality audit of the old app)

Assessment host Node was `v26.13.1` / npm `11.20.0`. That is this machine, not a repo pin.

---

## Stack vs pins

| Source | Node | Nest / Prisma |
| --- | --- | --- |
| `CLAUDE.md:17` | Node 24 (Docker) | NestJS 11 · Prisma 7 |
| `.nvmrc:1` | `24` | — |
| `Dockerfile:5,12,19` | `node:24-alpine` | — |
| CI setup | `node-version-file: .nvmrc` (`setup-api/action.yml:8`, `setup-web/action.yml:8`) | — |
| `README.md:72` | 24 from `.nvmrc`; 22 is the minimum | — |
| `package.json:7-9` | `engines.node`: `>=22` | `@nestjs/*` `^11.2.12`; `@prisma/client` / `prisma` `^7.10.1` |
| `web/package.json` | no `engines` field | React 19 |
| Installed (lock) | — | Nest 11.2.12 · Prisma 7.10.1 · `@prisma/client` engines `^20.19 \|\| ^22.12 \|\| >=24.0` |

Prisma 7.10.1 accepts Node 24. Nest 11 matches the constitution. Node **engine floor** does not match the Docker / `.nvmrc` pin (finding DEP-007).

`npm outdated` latest majors (Nest 12, Prisma 8.0.0-rc, BullMQ 6, Vite 8, TypeScript 7) are recorded as drift, not as automatic upgrade work. Constitution still names NestJS 11 and Prisma 7.

---

## `npm audit --omit=dev` (API, production tree)

**Result:** 8 vulnerabilities (5 moderate, 3 high). 0 critical.  
`npm ls prisma --omit=dev` shows `prisma@7.10.1` still installed because `@prisma/client@7.10.1` lists optional peer `prisma: *` (`package-lock.json:4510-4516`). Prisma is also copied into the production image for `prisma migrate deploy` (`Dockerfile:33-36`, `docker/entrypoint.sh:10`).

### High

| Package | Installed | Advisory | CVE | Notes |
| --- | --- | --- | --- | --- |
| `effect` | 3.20.0 (`package-lock.json:9483-9486`, `devOptional`) | GHSA-7589-6fvf-x4pw ReDoS in `Schema.TemplateLiteral` compiled regex. CVSS v4 `VA:H`. Range `<=3.22.0`. | **CVE-2026-121707** | Transitive of `@prisma/config@7.10.1` → `prisma@7.10.1`. |
| `@prisma/config` | 7.10.1 | via `effect` | (same) | Counted high by npm. |
| `prisma` | 7.10.1 (`package.json:106` dev; peer of client) | via `@prisma/config` | (same) | npm `fixAvailable` proposes `prisma@6.12.0` (breaking **downgrade**). Do not follow that suggestion. Constitution requires Prisma 7. |

### Moderate (production)

| Package | Installed | Advisory | CVE | Path |
| --- | --- | --- | --- | --- |
| `css-what` | 6.2.2 | GHSA-4x64-245j-54h4 CSS injection / scope-escape. Range `>=3.0.0 <8.1.0`. CVSS 5.3 | **CVE-2026-141401** | `node-html-parser@7.1.0` → `css-select@5.2.2` → `css-what` |
| `css-what` | 6.2.2 | GHSA-2xp8-p559-r942 nested selector stack overflow. Range `>=2.0.0 <8.1.0` | **CVE-2026-141400** | same |
| `css-what` | 6.2.2 | GHSA-9j36-46c5-8qff serialize nested AST stack exhaustion | **CVE-2026-141399** | same |
| `css-select` | 5.2.2 | via `css-what` | (parent) | |
| `node-html-parser` | 7.1.0 (`package.json:71`) | via `css-select`. Range 3.0.0–9.0.19 | (parent) | Direct production dep. Used to parse crawled HTML (`extraction`, `discovery`, `crawling`, `jobs`). npm suggests `node-html-parser@9.0.22` (major). |
| `semver` | 7.8.5 (`bullmq` pins `semver: 7.8.5`, lock `:7816`) | GHSA-rfgr-cjwv-66j6 ReDoS in range parsing. Range `>=7.0.0 <7.8.6`. CVSS 6.2 | **CVE-2026-137201** | `bullmq@5.81.6` |
| `bullmq` | 5.81.6 | via `semver`. Range 5.66.1–6.7.0 | (parent) | Direct production dep. npm suggests `bullmq@6.9.0` (major). |

---

## `npm --prefix web audit --omit=dev`

**Result:** found 0 vulnerabilities.

---

## Full `npm audit` (includes dev) — extra, not the omit=dev gate

44 vulnerabilities (39 moderate, 5 high). Extra highs beyond the Prisma/`effect` chain:

- `tar@7.5.22` bundled under `npm@12.2.3` (`package-lock.json` `node_modules/npm/node_modules/tar`), pulled by `semantic-release` → `@semantic-release/npm`. Many GHSA ids. Two mapped here: GHSA-hqgx-p3r3-2cfg → **CVE-2026-140246**; GHSA-25mm-r35j-6hgm → **CVE-2026-140252**. Dev/release toolchain, not the API runtime image (`npm ci --omit=dev` in `Dockerfile:27`).
- `npm` counted high via `tar` / `glob` / `minimatch`.

Dev moderates include `glob@13.0.6` (GHSA-3g3m-2fjr-6pw4 / CVE-2026-118773; GHSA-qxr8-q827-836c / CVE-2026-137196; GHSA-c6wh-w8c3-cv3g / CVE-2026-144291) and `minimatch` (GHSA-g3hv-75wg-m249 / CVE-2026-118764; GHSA-c859-jr93-m5j4 / CVE-2026-140006), reaching `jest`, `@nestjs/cli`, `semantic-release`.

---

## `npm outdated` (root) — selected

Wanted vs latest, installed current:

| Package | Current | Wanted | Latest | Kind |
| --- | --- | --- | --- | --- |
| `@nestjs/common` / `core` / `platform-express` | 11.2.12 | 11.2.14 | 12.7.3 | patch wanted; major latest |
| `@prisma/client` / `prisma` | 7.10.1 | 7.10.1 | 8.0.0-rc.45 | RC latest; stay on 7 per constitution |
| `bullmq` | 5.81.6 | 5.81.6 | 6.9.0 | major |
| `node-html-parser` | 7.1.0 | 7.1.0 | 9.0.22 | major; audit path |
| `@types/node` | 22.20.8 | 22.20.8 | 26.6.12 | types lag runtime 24 |
| `playwright-core` | 1.66.0 | 1.66.1 | 1.66.1 | patch |
| `google-auth-library` | 10.9.1 | 10.9.1 | 11.4.1 | major (auth lib; not deep-read) |
| `@aws-sdk/client-s3` | 3.1189.0 | 3.1194.0 | 3.1194.0 | patch |
| `typescript` | 5.9.3 | 5.9.3 | 7.1.2 | major |

Patch-wanted on Nest 11: `@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express`, `@nestjs/testing` → 11.2.14.

## `npm --prefix web outdated` — selected

| Package | Current | Wanted | Latest |
| --- | --- | --- | --- |
| `@radix-ui/react-dialog` | 1.3.4 | 1.3.6 | 1.3.6 |
| `@tanstack/react-query` | 5.108.7 | 5.108.9 | 5.108.9 |
| `vite` | 7.3.8 | 7.3.8 | 8.4.4 |
| `vitest` | 3.2.7 | 3.2.7 | 5.1.2 |
| `@types/node` | 22.20.8 | 22.20.8 | 26.6.12 |
| `typescript` | 5.9.3 | 5.9.3 | 7.1.2 |

---

## Legacy leftovers

**Decision 0001:** rebuild; move old code to `legacy/` (reference only, never imported); owner tags `legacy-v0`.

**Top-level `legacy/`:** `.env.template`, `.prettierrc`, `Dockerfile`, `README.md`, `build-deploy.sh`, `docker-compose.yml`, `eslint.config.mjs`, `kubernetes/`, `libs/`, `nest-cli.json`, `package.json`, `pnpm-lock.yaml`, `src/`, `terraform/`, `test/`, `tsconfig.build.json`, `tsconfig.json`.

`legacy/package.json` still describes the old app (`puppeteer`, `typeorm`, `axios`, `cheerio`, `newrelic`). `legacy/Dockerfile` is `node:24-alpine` plus Chromium. `.dockerignore:6` excludes `legacy` from the Lead Engine image. Root `tsconfig.json:16` and `eslint.config.mjs:8` exclude `legacy`.

**Import grep**

| Scope | Pattern | Result |
| --- | --- | --- |
| `src/` | `legacy/` | no matches |
| `web/` | `legacy/` | no matches |
| `test/` | `/legacy/` | no matches |
| repo `*.{ts,tsx,js,mjs,cjs}` | `from '…legacy` / `require('legacy` | no matches |
| current `src/` | `puppeteer` / `typeorm` / `axios` / `cheerio` | no matches |

Current renderer is `playwright-core` talking to optional `BROWSER_WS_ENDPOINT` (`page-renderer.ts:2,15-21`; `crawling.module.ts:17-22`). Decision 0001 said old Puppeteer flags were the only code worth reusing; current code does not import `legacy/`.

**Guards:** `.dependency-cruiser.cjs:23-27` `no-legacy-imports` (`from: ^src/`, `to: ^legacy/`). CI runs `npm run depcruise` (`ci.yml:90`). Plan Task 1.1 acceptance: nothing in `src/` or `web/` imports `legacy/`. Grep confirms that. Depcruise `from` does not include `web/` (DEP-014).

**Tag:** Decision 0001 and `docs/plan.md:100` say the owner tags `legacy-v0`. Local `git tag -l 'legacy*'` is empty. `git ls-remote --tags origin` returned **0 tags**. Tag is absent locally and on origin (DEP-013).

---

## Dead code / unused packages (grep only)

Production import scan (`src`, `test`, `scripts`, `prisma.config.ts`):

| Package | Direct import? | Verdict |
| --- | --- | --- |
| `@nestjs/schedule@6.1.3` | **No.** Only `package.json:55` and lockfile. No `ScheduleModule` / `@nestjs/schedule` in `src/` or `test/`. | Unused direct dependency (DEP-010). |
| `@prisma/client` | App imports generated client (`prisma-client.ts:5`). Generated files import `@prisma/client/runtime/client`. | Keep. |
| `pg`, `ioredis` | No app `from "pg"` / `from "ioredis"`. `@prisma/adapter-pg` depends on `pg`. BullMQ depends on `ioredis`. Health casts `queue.client` (`health.service.ts:48`). | Direct pins; not claimed unused. |
| `pino`, `pino-http`, `rxjs` | No direct app import. Peers of `nestjs-pino` / Nest. | Keep as peers. |
| `reflect-metadata` | No app import. `@nestjs/core/index.js:11` `require("reflect-metadata")`. | Keep. |
| `dotenv` | `prisma.config.ts:1`, `test/helpers/setup-env.ts:2`. `@nestjs/config` also depends on dotenv. | Keep. |

Web: `@radix-ui/react-dialog` appears only in `web/package.json:16` and the lockfile. Grep of `web/` for `react-dialog` and `Dialog` found no source use. No dialog component under `web/src/components/ui/`. Unused (DEP-011).

Barrel re-exports grepped (not a full unused-export census):

- `src/domains/extraction/index.ts:7` re-exports `formatAddress`. Call sites import `@domains/extraction/domain/structured-extractors` in tests; other contexts import other extraction symbols from the barrel. No `src/` importer of `formatAddress` from `@domains/extraction`.
- `src/core/fetch/index.ts:4` re-exports `defaultTransport`. Grep hits: definition + barrel only.
- `src/core/fetch/index.ts:10-11` `HostScheduler` and `isNonPublicIp` are imported by tests from `@core/fetch`.

No knip/ts-prune in the repo. No further dead-export claims.

---

## Auth libraries (package-level only)

Present and imported: `google-auth-library` (`google-oidc.client.ts`, `gmail.adapter.ts`), `helmet` + `cookie-parser` (`configure-app.ts:3-4`), `@nestjs/throttler`. Session crypto was not read.

---

## CI / maintenance process

- `npm ci --no-audit --no-fund` in API and web setup (`setup-api/action.yml:17`, `setup-web/action.yml:18`). CI does not fail on the High findings above.
- No `.github/dependabot.yml` (already listed in `security.md:103`).
- Quality-gate list in `CLAUDE.md` does not include `npm audit`.

---

## Findings

### P4-A5-DEP-001 — High — Security — `effect@3.20.0` / `prisma@7.10.1` / CVE-2026-121707

**Evidence:** `npm audit --omit=dev` reports 3 high. GHSA-7589-6fvf-x4pw, CVE-2026-121707, `effect <=3.22.0`. Installed `effect@3.20.0` via `@prisma/config@7.10.1` via `prisma@7.10.1`. `@prisma/client` optional peer keeps Prisma on the production tree (`package-lock.json:4510-4516`). Production image copies the Prisma CLI (`Dockerfile:33-36`) because the API entrypoint runs `prisma migrate deploy` (`docker/entrypoint.sh:8-10`).  
**Impact:** ReDoS in Effect schema regex. Reachable wherever Prisma CLI/config loads Effect (migrate deploy, generate). Runtime `@prisma/client` path was not traced into `effect` in this pass.  
**Note:** npm’s suggested fix is `prisma@6.12.0`, a downgrade. Stay on Prisma 7; wait for a 7.x line that lifts `effect` above 3.22.0, or confirm Prisma 7 no longer loads the vulnerable API.

### P4-A5-DEP-002 — Medium — Security — `css-what@6.2.2` via `node-html-parser@7.1.0`

**Evidence:** Three moderate advisories: CVE-2026-141401, CVE-2026-141400, CVE-2026-141399. Direct dep `node-html-parser@^7.1.0` (`package.json:71`). Parser is used on crawled HTML.  
**Impact:** CPU exhaustion / selector issues if attacker-controlled HTML or selectors reach `css-what`. Crawled pages are untrusted (`CLAUDE.md` security).  
**Note:** audit wants `node-html-parser@9.0.22` (major). `css-what` patched range starts at 8.1.0.

### P4-A5-DEP-003 — Medium — Security — `semver@7.8.5` via `bullmq@5.81.6` / CVE-2026-137201

**Evidence:** GHSA-rfgr-cjwv-66j6, CVSS 6.2, range `<7.8.6`. BullMQ 5.81.6 pins `semver@7.8.5` (`package-lock.json:7816`).  
**Impact:** ReDoS if untrusted version ranges are parsed. BullMQ is on every queue path.  
**Note:** audit wants BullMQ 6 (major). A 5.x release that bumps `semver` to `>=7.8.6` would be the smaller fix if one exists; `npm outdated` shows wanted=current 5.81.6.

### P4-A5-DEP-004 — Medium — Security — CI install skips audit

**Evidence:** `setup-api/action.yml:17` and `setup-web/action.yml:18` run `npm ci --no-audit --no-fund`. No workflow greps for `npm audit`. `security.md:103` already records missing Dependabot.  
**Impact:** High CVE-2026-121707 can land and stay without a CI signal.

### P4-A5-DEP-005 — Low — Security — full-tree High via `semantic-release` / `tar@7.5.22`

**Evidence:** `npm audit` (with dev) 5 high. Extra chain: `semantic-release` → bundled `npm@12.2.3` → `tar@7.5.22`. Example CVEs CVE-2026-140246, CVE-2026-140252. Not in `--omit=dev` API runtime set.  
**Impact:** Release job / developer machines, not the Railway runtime image.

### P4-A5-DEP-006 — Low — Maintenance — Nest 11 patch drift; major latest recorded

**Evidence:** `npm outdated`: `@nestjs/common` 11.2.12 wanted 11.2.14 latest 12.7.3. Same for `core` and `platform-express`. Constitution stack is NestJS 11.  
**Impact:** Missed 11.2.14 patches. Nest 12 is out of current constitution until an owner decision.

### P4-A5-DEP-007 — Medium — Maintenance — `engines.node` `>=22` vs Node 24 pin

**Evidence:** `package.json:8` `>=22`. `.nvmrc` is `24`. `Dockerfile` `FROM node:24-alpine`. `CLAUDE.md:17` Node 24 (Docker). README documents 22 as minimum. `web/package.json` has no `engines`. CI uses `.nvmrc`.  
**Impact:** `npm ci` on Node 22 succeeds while production and CI run 24. Local engines do not enforce the documented runtime.

### P4-A5-DEP-008 — Low — Maintenance — `@types/node` 22 vs Node 24 runtime

**Evidence:** `package.json:95` `@types/node`: `^22.18.0` (installed 22.20.8). `web/package.json:34` `^22.20.8`. Runtime is 24. Latest types 26.6.12.  
**Impact:** Typecheck uses Node 22 lib defs on a Node 24 process.

### P4-A5-DEP-009 — Low — Maintenance — `web/package.json` has no `engines`

**Evidence:** only root `package.json` declares engines. Frontend CI still installs Node from `.nvmrc`.  
**Impact:** a web-only `npm ci` does not refuse Node 22.

### P4-A5-DEP-010 — Low — Maintenance — unused `@nestjs/schedule@6.1.3`

**Evidence:** `package.json:55`. Repo grep excluding lockfile: only that line. Schedules in code use `cron-parser` and `setInterval` (outbox relay), not Nest Schedule.  
**Impact:** extra production dependency (`cron@4.4.0`) with no caller.

### P4-A5-DEP-011 — Low — Maintenance — unused `@radix-ui/react-dialog@1.3.4`

**Evidence:** `web/package.json:16`. No `react-dialog` import under `web/`. Outdated wanted 1.3.6.  
**Impact:** unused admin-app dependency.

### P4-A5-DEP-012 — Info — Maintenance — legacy import rule holds

**Evidence:** grep of `src/`, `web/`, `test/` for `legacy/` is empty. Current crawler does not import Puppeteer. `.dockerignore` drops `legacy`.  
**Impact:** Decision 0001 import ban holds in source. Not a defect.

### P4-A5-DEP-013 — Low — Maintenance — `legacy-v0` tag missing

**Evidence:** Decision 0001:11 and `docs/plan.md:100` require tag `legacy-v0`. Local tags: none matching. Origin tags: 0.  
**Impact:** rebuild baseline is not marked in git; history of the move is harder to pin.

### P4-A5-DEP-014 — Low — Maintenance — depcruise legacy rule is `src/` only

**Evidence:** `.dependency-cruiser.cjs:26` `from: { path: "^src/" }`. `web/` is outside `npm run depcruise` (`package.json:27` `depcruise src`). Grep of `web/` found no legacy import today.  
**Impact:** a future `web/` import of `legacy/` would not fail the boundary job.

### P4-A5-DEP-015 — Low — Maintenance — unused barrel re-exports (grep)

**Evidence:** `formatAddress` re-exported at `src/domains/extraction/index.ts:7` with no `@domains/extraction` importer of that name. `defaultTransport` re-exported at `src/core/fetch/index.ts:4` with no importer besides the barrel. Symbols themselves are used inside their modules.  
**Impact:** public surface wider than callers. Not unused implementations.

### P4-A5-DEP-016 — Info — Maintenance — production `dotenv` versions split

**Evidence:** root `dotenv@17.4.2`; `@nestjs/config` nests `dotenv@17.4.1` (`package-lock.json:3630,3640`). Direct dotenv is used by Prisma config and tests.  
**Impact:** two dotenv copies; not a CVE in this audit.

---

## Cleared / not claimed

- Web production audit: 0 vulnerabilities.
- No `src/` or `web/` import of `legacy/`.
- NestJS 11 and Prisma 7 match `CLAUDE.md`. Docker and `.nvmrc` and CI Node are 24.
- `@prisma/client` is required by generated client runtime imports.
- `playwright-core` is used; Chromium is remote via `BROWSER_WS_ENDPOINT`, so the API image not installing Chrome is intentional (`page-renderer.ts:23-26`).
- Auth/session implementation not reviewed here.

---

## Summary counts

| Severity | Count | IDs |
| --- | --- | --- |
| High | 1 | DEP-001 |
| Medium | 4 | DEP-002, DEP-003, DEP-004, DEP-007 |
| Low | 9 | DEP-005, DEP-006, DEP-008–011, DEP-013–015 |
| Info | 2 | DEP-012, DEP-016 |

High CVE in omit=dev: **CVE-2026-121707** (`effect` / Prisma 7.10.1).  
Node: Docker/`.nvmrc`/CI = 24; `engines` = `>=22`.  
Legacy imports: **none** in `src/` or `web/`.
