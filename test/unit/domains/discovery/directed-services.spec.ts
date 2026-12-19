import type { Queue } from "bullmq";
import { mock, type MockProxy } from "jest-mock-extended";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import type { AuditService } from "@core/audit";
import type { OutboxService, TransactionRunner } from "@core/database";
import type { FetchOutcome, PoliteFetchService } from "@core/fetch";
import type { JobAdapterConfig, ProjectsService, ProjectView } from "@domains/projects";
import { projectConfigSchema } from "@domains/projects/domain/project-config.schema";
import { JobSourceError, type JobSourceItem } from "@domains/discovery/adapters/job-source.port";
import { JobSourceRegistry } from "@domains/discovery/adapters/job-source.registry";
import type { RawPosting } from "@domains/discovery/domain/posting";
import {
  keywordsFor,
  normalizeSourceInput,
  notRunnableReason,
  type DirectedRun,
  type TargetSource,
} from "@domains/discovery/domain/target-source";
import type { DirectedRunRepository } from "@domains/discovery/repositories/directed-run.repository";
import type { TargetSourceRepository } from "@domains/discovery/repositories/target-source.repository";
import { DirectedRunExecutor } from "@domains/discovery/services/directed-run-executor.service";
import {
  DIRECTED_RUN_JOB,
  DIRECTED_SCHEDULED_JOB,
  DirectedRunsService,
  SURVEY_JOB,
} from "@domains/discovery/services/directed-runs.service";
import { DirectedSearchesProcessor } from "@domains/discovery/services/directed-searches.processor";
import { JobSourceDetector } from "@domains/discovery/services/job-source-detector.service";
import { SourceSurveyService } from "@domains/discovery/services/source-survey.service";
import { TargetSourcesService } from "@domains/discovery/services/target-sources.service";
import { makeProvidersConfig } from "@test/helpers/providers-config";

const now = new Date("2026-12-15T18:00:00Z");
const config = projectConfigSchema.parse(
  parse(readFileSync(resolve(__dirname, "../../../../config/projects/warehousejobs.yaml"), "utf8")),
);
const tx = { run: <T>(fn: (t: unknown) => Promise<T>) => fn("TX") } as unknown as TransactionRunner;
const pages: JobAdapterConfig = {
  type: "job_pages",
  sitemaps: ["https://careers.acme.com/s.xml"],
  list_pages: [],
  url_contains: "/job/",
};
const source = (o: Partial<TargetSource> = {}): TargetSource => ({
  id: "s1",
  projectSlug: "warehousejobs",
  origin: "ui",
  name: "Acme",
  kind: "employer",
  url: "https://careers.acme.com/",
  companyName: "Acme",
  companyDomain: "acme.com",
  adapter: pages,
  adapterPinned: false,
  countries: ["US"],
  locations: [],
  keywords: [],
  schedule: null,
  active: true,
  termsStatus: "unreviewed",
  termsUrl: null,
  termsNote: null,
  termsBy: null,
  termsAt: null,
  support: "supported",
  supportReason: null,
  robots: "allowed",
  hasPostedDate: true,
  surveyedAt: now,
  createdAt: now,
  updatedAt: now,
  ...o,
});
const run = (o: Partial<DirectedRun> = {}): DirectedRun => ({
  id: "r1",
  sourceId: "s1",
  sourceName: "Acme",
  projectSlug: "warehousejobs",
  status: "queued",
  trigger: "manual",
  requestedBy: null,
  pagesFetched: 0,
  apiRequests: 0,
  found: 0,
  fresh: 0,
  undated: 0,
  stale: 0,
  notRelevant: 0,
  unchanged: 0,
  blockedRobots: 0,
  note: null,
  error: null,
  startedAt: null,
  finishedAt: null,
  createdAt: now,
  ...o,
});
const projectsMock = () => {
  const p = mock<ProjectsService>();
  p.getConfig.mockResolvedValue(config);
  p.get.mockResolvedValue({
    slug: "warehousejobs",
    regions: config.regions.map((r) => ({ code: r.code, enabled: r.enabled, personalData: r.personal_data })),
  } as ProjectView);
  return p;
};

describe("source rules", () => {
  it("never runs a restricted, inactive, unchecked or unsupported source", () => {
    expect(notRunnableReason(source())).toBeNull();
    expect(notRunnableReason(source({ termsStatus: "restricted" }))).toContain("prohibit");
    expect(notRunnableReason(source({ active: false }))).toContain("inactive");
    expect(notRunnableReason(source({ support: "pending" }))).toContain("not been checked");
    expect(notRunnableReason(source({ support: "unsupported", supportReason: "why" }))).toContain("why");
    expect(notRunnableReason(source({ adapter: null }))).toContain("no way to read");
  });
  it("normalizes input and lists every problem", () => {
    const base = {
      name: " A ",
      kind: "employer" as const,
      url: "careers.acme.com",
      companyName: " ",
      companyDomain: "https://www.Acme.com/x",
      adapter: null,
      adapterPinned: false,
      countries: ["us", "US"],
      locations: [" TX ", ""],
      keywords: [],
      schedule: " ",
      active: true,
    };
    expect(normalizeSourceInput(base)).toMatchObject({
      name: "A",
      url: "https://careers.acme.com/",
      companyName: null,
      companyDomain: "acme.com",
      countries: ["US"],
      locations: ["TX"],
      schedule: null,
    });
    const bad = (o: object) => {
      try {
        normalizeSourceInput({ ...base, ...o });
        return [];
      } catch (e) {
        return (e as { details: { issues: string[] } }).details.issues;
      }
    };
    expect(
      bad({ name: "", url: "http://localhost", companyDomain: "x", countries: [], schedule: "daily" }),
    ).toHaveLength(5);
    expect(
      bad({
        url: "https://u:p@acme.com",
        countries: ["USA"],
        locations: Array.from({ length: 201 }, (_, i) => `k${i}`),
        keywords: Array.from({ length: 51 }, (_, i) => `k${i}`),
      }),
    ).toHaveLength(4);
  });
  it("uses the source's keywords, then the title list, then relevance", () => {
    expect(keywordsFor(source({ keywords: ["x"] }), config)).toEqual(["x"]);
    expect(keywordsFor(source(), config)).toEqual(config.directed_searches.title_keywords);
    expect(
      keywordsFor(source(), {
        ...config,
        directed_searches: { ...config.directed_searches, title_keywords: [] },
      }),
    ).toEqual(config.relevance.keywords_positive);
  });
});

describe("DirectedRunExecutor", () => {
  let runs: MockProxy<DirectedRunRepository>;
  let sources: MockProxy<TargetSourceRepository>;
  let outbox: MockProxy<OutboxService>;
  let registry: MockProxy<JobSourceRegistry>;
  let projects: MockProxy<ProjectsService>;
  let limits: number[];
  const job = (o: Partial<RawPosting> = {}): RawPosting => ({
    externalId: "1",
    url: "https://careers.acme.com/job/1?utm_source=x",
    title: "Forklift Operator",
    companyName: "ACMEDIST",
    city: "Houston",
    state: "TX",
    country: "US",
    posted: "2026-12-14",
    updated: null,
    employmentType: null,
    text: "Contact Dana Reyes at dana.reyes@acme.com",
    ...o,
  });
  const item = (o: Partial<RawPosting> = {}): JobSourceItem => ({
    kind: "posting",
    url: "https://careers.acme.com/job/1",
    version: "v1",
    posting: job(o),
  });
  const reading = (items: JobSourceItem[], error?: Error) =>
    registry.build.mockReturnValue({
      type: "job_pages",

      async *postings(c) {
        limits.push(c.maxRequests);
        yield* items;
        if (error) throw error;
      },
    });
  const executor = () =>
    new DirectedRunExecutor(runs, sources, registry, projects, makeProvidersConfig(), tx, outbox, () => now);
  const events = () => outbox.record.mock.calls.map((c) => c[1].payload);

  beforeEach(() => {
    runs = mock();
    sources = mock();
    outbox = mock();
    registry = mock();
    projects = projectsMock();
    limits = [];
    runs.findById.mockResolvedValue(run());
    sources.findById.mockResolvedValue(source());
  });

  it("saves fresh postings with their contact and counts the rest", async () => {
    reading([
      { kind: "request", metered: false },
      { kind: "request", metered: true },
      { kind: "unchanged" },
      { kind: "blocked_robots", url: "u" },
      { kind: "not_a_posting", url: "gone", version: "", reason: "no data" },
      item(),
      item({ posted: "2026-12-08" }),
      item({ posted: null, updated: "2026-12-14" }),
      item({ posted: "2027-01-01" }),
      item({ country: "CA" }),
      item({ title: "Nurse" }),
      item({ country: null }),
    ]);
    await executor().execute("r1");
    const counted = runs.count.mock.calls.map((c) => c[1]);
    expect(counted).toEqual([
      { pagesFetched: 1 },
      { apiRequests: 1 },
      { unchanged: 1 },
      { blockedRobots: 1 },
      { found: 1, fresh: 1 },
      { found: 1, stale: 1 },
      { found: 1, undated: 1 },
      { found: 1, undated: 1 },
      { found: 1, notRelevant: 1 },
      { found: 1, notRelevant: 1 },
      { found: 1, fresh: 1 },
    ]);
    expect(events()).toHaveLength(4);
    expect(events()[0]).toMatchObject({
      canonicalUrl: "https://careers.acme.com/job/1",
      postedOn: "2026-12-14",
      companyName: "Acme",
      companyDomain: "acme.com",
      contactName: "Dana Reyes",
      contactEmail: "dana.reyes@acme.com",
      adapter: "job_pages",
    });
    expect(events()[1]).toMatchObject({ postedOn: null, sourceUpdatedOn: "2026-12-14" });
    expect(events()[2]).toMatchObject({ postedOn: null });
    expect(runs.finish).toHaveBeenCalledWith("r1", "completed", now, { note: null });
    expect(limits).toEqual([200]);
  });

  it("keeps no personal contact where the region policy forbids it, and no company domain from job boards", async () => {
    sources.findById.mockResolvedValue(source({ kind: "job_board", countries: ["US", "DE"] }));
    reading([
      item({ country: "DE" }),
      item({ country: "DE", text: "jobs@acme.de" }),
      item({ text: "" }),
      item({ country: null }),
    ]);
    await executor().execute("r1");
    expect(events().map((e) => [e.contactEmail, e.contactName, e.companyDomain])).toEqual([
      [null, null, null],
      ["jobs@acme.de", null, null],
      [null, null, null],
    ]);
  });

  it("treats a URL as read only with the same version and the same filters", async () => {
    const asked: boolean[] = [];
    registry.build.mockReturnValue({
      type: "jibe",
      async *postings(c) {
        asked.push(await c.isKnown("u", "v1"));
        yield item();
      },
    });
    await executor().execute("r1");
    const { fingerprint } = runs.saveUrlCheck.mock.calls[0][0];
    runs.urlFingerprint.mockResolvedValue(fingerprint);
    await executor().execute("r1");
    sources.findById.mockResolvedValue(source({ keywords: ["picker"] }));
    await executor().execute("r1");
    expect(asked).toEqual([false, true, false]);
  });

  it("notes what is left and what failed", async () => {
    reading([
      { kind: "failed", url: "u", reason: "503" },
      { kind: "more_left", remaining: 12 },
    ]);
    await executor().execute("r1");
    expect(runs.finish.mock.calls[0][3]!.note).toBe(
      "Stopped at the request limit for one run; 12 left for the next run. 1 page(s) could not be read and will be tried again.",
    );
    reading([{ kind: "more_left", remaining: null }]);
    await executor().execute("r1");
    expect(runs.finish.mock.calls[1][3]!.note).toContain("more results are left");
  });

  it("fails with the reason, and lets unexpected errors reach the queue's retry", async () => {
    const reason = () =>
      runs.finish.mock.calls
        .at(-1)!
        .slice(1)
        .map((x) => (x as { error?: string }).error ?? x);
    reading([], new JobSourceError("feed gone"));
    await executor().execute("r1");
    expect(reason()).toEqual(["failed", now, "feed gone"]);
    reading([], new Error("db down"));
    await expect(executor().execute("r1")).rejects.toThrow("db down");
    sources.findById.mockResolvedValue(source({ termsStatus: "restricted" }));
    registry.build.mockClear();
    await executor().execute("r1");
    expect(reason()[2]).toContain("prohibit");
    expect(registry.build).not.toHaveBeenCalled();
    sources.findById.mockResolvedValue(null);
    await executor().execute("r1");
    expect(reason()[2]).toContain("no longer exists");
    sources.findById.mockResolvedValue(source());
    projects.getConfig.mockRejectedValueOnce(new Error("x"));
    await executor().execute("r1");
    expect(reason()[2]).toContain("not loaded");
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    await executor()
      .execute("r1")
      .finally(() => (process.env.NODE_ENV = env));
    expect(reason()[2]).toContain("Crawler identity not set");
  });

  it("does nothing for a finished or missing run", async () => {
    runs.findById.mockResolvedValueOnce(null).mockResolvedValueOnce(run({ status: "completed" }));
    await executor().execute("r1");
    await executor().execute("r1");
    expect(runs.finish).not.toHaveBeenCalled();
  });

  it("stays inside Jooble's daily limit across all sources", async () => {
    sources.findById.mockResolvedValue(source({ adapter: { type: "jooble", company_names: [] } }));
    reading([]);
    runs.apiRequestsSince.mockResolvedValueOnce(10).mockResolvedValueOnce(95).mockResolvedValueOnce(100);
    for (let i = 0; i < 3; i++) await executor().execute("r1");
    expect(limits).toEqual([20, 5]);
    expect(runs.apiRequestsSince).toHaveBeenCalledWith(new Date("2026-12-15T00:00:00Z"));
    expect(runs.finish).toHaveBeenLastCalledWith("r1", "stopped_budget", now, {
      error: expect.stringContaining("resets at midnight UTC") as string,
    });
  });
});

describe("SourceSurveyService", () => {
  let fetcher: MockProxy<PoliteFetchService>;
  const ok = (url: string, body: string): FetchOutcome => ({
    kind: "ok",
    url,
    finalUrl: url,
    status: 200,
    contentType: null,
    body,
    bytes: 1,
  });
  const posting = `<script type="application/ld+json">{"@type":"JobPosting","title":"Warehouse Worker","datePosted":"2026-12-14"}</script>`;
  const map = (b: string, p = "/job/") =>
    `<urlset>${[1, 2, 3].map((n) => `<url><loc>${b}${p}${n}</loc></url>`).join("")}</urlset>`;
  const web = (p: Record<string, string>) =>
    fetcher.get.mockImplementation((u) =>
      Promise.resolve(p[u] === undefined ? { kind: "http_error", url: u, status: 404 } : ok(u, p[u])),
    );
  const survey = (s: TargetSource, fake = false, http?: object) => {
    const registry = new JobSourceRegistry(makeProvidersConfig(), { get: () => fake } as never, fetcher, () =>
      Promise.resolve(new Response(JSON.stringify(http ?? {}))),
    );
    return new SourceSurveyService(
      registry,
      fetcher,
      new JobSourceDetector(fetcher),
      projectsMock(),
      () => now,
    ).survey(s);
  };
  const fresh = (o: Partial<TargetSource> = {}) => source({ adapter: null, support: "pending", ...o });
  const b = "https://careers.acme.com";

  beforeEach(() => {
    fetcher = mock();
    fetcher.robotsStatus.mockResolvedValue({ decision: "allowed", crawlDelaySeconds: null, failure: null });
    fetcher.sitemaps.mockResolvedValue([]);
  });

  it("contacts nothing on a site whose terms prohibit it", async () => {
    const r = await survey(fresh({ termsStatus: "restricted" }));
    expect(r).toMatchObject({
      support: "unsupported",
      supportReason: expect.stringContaining("prohibit") as string,
    });
    expect(fetcher.get).not.toHaveBeenCalled();
    expect(fetcher.robotsStatus).not.toHaveBeenCalled();
  });
  it("reports robots.txt and unreachable sites", async () => {
    fetcher.robotsStatus.mockResolvedValueOnce({
      decision: "disallowed",
      crawlDelaySeconds: null,
      failure: null,
    });
    expect((await survey(fresh())).supportReason).toContain("robots.txt");
    fetcher.robotsStatus.mockResolvedValueOnce({
      decision: "unknown",
      crawlDelaySeconds: null,
      failure: "dns",
    });
    expect((await survey(fresh())).supportReason).toContain("dns");
    fetcher.robotsStatus.mockResolvedValueOnce({
      decision: "unknown",
      crawlDelaySeconds: null,
      failure: null,
    });
    expect((await survey(fresh())).supportReason).toContain("unknown");
    web({});
    expect((await survey(fresh())).supportReason).toContain("HTTP 404");
  });
  it("finds job pages through the sitemap for the same country path", async () => {
    fetcher.sitemaps.mockResolvedValue([
      `${b}/dach/de/sitemap.xml`,
      `${b}/us/en/jobs.xml.gz`,
      `${b}/us/en/index.xml`,
    ]);
    web({
      [`${b}/us/en`]: "<html>",
      [`${b}/dach/de/sitemap.xml`]: map(`${b}/dach/de`),
      [`${b}/us/en/index.xml`]: `<sitemapindex><sitemap><loc>${b}/us/en/1.xml</loc></sitemap></sitemapindex>`,
      [`${b}/us/en/1.xml`]: map(`${b}/us/en`),
      [`${b}/us/en/job/1`]: posting,
    });
    expect(await survey(fresh({ url: `${b}/us/en` }))).toEqual({
      support: "supported",
      supportReason: null,
      robots: "allowed",
      hasPostedDate: true,
      adapter: {
        type: "job_pages",
        sitemaps: [`${b}/us/en/index.xml`],
        list_pages: [],
        url_contains: "/job/",
      },
    });
  });
  it("falls back to job links on the page, and gives up honestly", async () => {
    web({
      [`${b}/`]: [1, 2, 3].map((n) => `<a href="/jobs/${n}">x</a>`).join(""),
      [`${b}/sitemap.xml`]: "<urlset></urlset>",
      [`${b}/jobs/1`]: posting,
    });
    expect((await survey(fresh())).adapter).toEqual({
      type: "job_pages",
      sitemaps: [],
      list_pages: [`${b}/`],
      url_contains: "/jobs/",
    });
    web({ [`${b}/`]: "<a href='/about'>x</a>" });
    expect((await survey(fresh())).supportReason).toContain("No job feed");
    web({ [`${b}/s.xml`]: map(b), [`${b}/job/1`]: "x", [`${b}/job/2`]: "x", [`${b}/job/3`]: "x" });
    expect((await survey(fresh({ adapter: pages, adapterPinned: true }))).supportReason).toContain(
      "could not be read: not a job page (no job data, no call to apply)",
    );
    fetcher.get.mockImplementation((u) =>
      Promise.resolve(u.endsWith(".xml") ? ok(u, map(b)) : { kind: "blocked_robots", url: u }),
    );
    expect((await survey(fresh({ adapter: pages, adapterPinned: true }))).supportReason).toContain(
      "robots.txt does not allow reading its job pages",
    );
  });
  it("recognises applicant-tracking feeds and Jibe sites", async () => {
    const gh = {
      jobs: [{ id: 1, title: "T", absolute_url: "https://g.test/1", first_published: "2026-12-14" }],
    };
    expect(
      (await survey(fresh({ url: "https://job-boards.greenhouse.io/acme" }), false, gh)).adapter,
    ).toEqual({ type: "greenhouse", board: "acme" });
    expect(fetcher.robotsStatus).not.toHaveBeenCalled();
    web({ [`${b}/`]: '<iframe src="https://boards.greenhouse.io/embed/job_board?for=acme2">' });
    expect((await survey(fresh(), false, gh)).adapter).toEqual({ type: "greenhouse", board: "acme2" });
    web({
      [`${b}/`]: "cms.jibecdn.com",
      [`${b}/api/jobs?page=1&sortBy=posted_date&descending=true`]: '{"jobs":[]}',
    });
    expect(await survey(fresh())).toMatchObject({
      support: "supported",
      adapter: { type: "jibe", base_url: b },
    });
  });
  it("marks Jooble as having no posted date", async () => {
    process.env.JOOBLE_API_KEY = "k";
    const r = await survey(fresh({ url: "https://jooble.org/" }), false, {
      totalCount: 1,
      jobs: [{ id: "1", title: "Warehouse", link: "https://jooble.org/jdp/1", updated: "2026-12-14" }],
    });
    delete process.env.JOOBLE_API_KEY;
    expect(r).toMatchObject({
      support: "supported",
      hasPostedDate: false,
      supportReason: expect.stringContaining("never used for outreach") as string,
    });
  });
  it("accepts everything offline, and passes unexpected errors on", async () => {
    expect(await survey(fresh(), true)).toMatchObject({ support: "supported" });
    expect((await survey(fresh({ adapter: pages, adapterPinned: true }), true)).adapter).toEqual(pages);
    fetcher.robotsStatus.mockRejectedValue(new Error("bug"));
    await expect(survey(fresh())).rejects.toThrow("bug");
  });
});

describe("TargetSourcesService", () => {
  let repo: MockProxy<TargetSourceRepository>;
  let outbox: MockProxy<OutboxService>;
  let audit: MockProxy<AuditService>;
  let projects: MockProxy<ProjectsService>;
  const svc = () => new TargetSourcesService(repo, projects, tx, outbox, audit, () => now);
  const rechecks = () =>
    outbox.record.mock.calls.map((c) => (c[1].payload as { needsSurvey: boolean }).needsSurvey);
  beforeEach(() => {
    repo = mock();
    outbox = mock();
    audit = mock();
    projects = projectsMock();
    repo.create.mockImplementation((i) => Promise.resolve(source(i as Partial<TargetSource>)));
    repo.update.mockImplementation((_, p) => Promise.resolve(source(p as Partial<TargetSource>)));
    repo.findByName.mockResolvedValue(null);
    repo.listByProject.mockResolvedValue([]);
  });

  it("creates app sources unreviewed and asks for a check; refuses duplicates", async () => {
    const s = await svc().create("warehousejobs", { name: "Acme", url: "careers.acme.com" }, "a@b.c");
    expect(s).toMatchObject({ origin: "ui", termsStatus: "unreviewed", adapter: null, countries: ["US"] });
    expect(rechecks()).toEqual([true]);
    repo.findByName.mockResolvedValue(source());
    await expect(
      svc().create("warehousejobs", { name: "Acme", url: "careers.acme.com" }, "a"),
    ).rejects.toThrow("already exists");
    await expect(svc().create("warehousejobs", {}, "a")).rejects.toThrow("Invalid target source");
  });
  it("edits app sources; a new address resets everything known about the old one", async () => {
    repo.findById.mockResolvedValue(source({ termsStatus: "allowed", termsNote: "ok" }));
    await svc().update("s1", { keywords: ["picker"] }, "a");
    expect(repo.update.mock.calls[0][1]).not.toHaveProperty("support");
    await svc().update("s1", { url: "https://other.com" }, "a");
    expect(repo.update.mock.calls[1][1]).toMatchObject({
      support: "pending",
      termsStatus: "unreviewed",
      adapter: null,
    });
    expect(rechecks()).toEqual([false, true]);
    repo.findByName.mockResolvedValue(source({ id: "s2" }));
    await expect(svc().update("s1", { name: "Other" }, "a")).rejects.toThrow("already exists");
  });
  it("only lets the app toggle YAML sources", async () => {
    repo.findById.mockResolvedValue(source({ origin: "config" }));
    await expect(svc().update("s1", { url: "https://x.com" }, "a")).rejects.toThrow(
      "config/projects/warehousejobs.yaml",
    );
    await svc().update("s1", { active: false }, "a");
    expect(repo.update.mock.calls[0][1]).toMatchObject({ active: false });
  });
  it("needs a basis to clear a site's terms, and records who decided", async () => {
    repo.findById.mockResolvedValue(source({ termsStatus: "restricted", termsNote: "prohibits" }));
    await expect(svc().setTerms("s1", { status: "allowed", note: " " }, "boss")).rejects.toThrow(
      "on what basis",
    );
    await svc().setTerms("s1", { status: "allowed", note: "written permission" }, "boss");
    expect(repo.update.mock.calls[0][1]).toMatchObject({
      termsStatus: "allowed",
      termsNote: "written permission",
      termsBy: "boss",
      termsAt: now,
      support: "pending",
    });
    await svc().setTerms("s1", { status: "restricted", note: null }, "boss");
    expect(repo.update.mock.calls[1][1]).toMatchObject({ termsNote: "prohibits" });
    expect(audit.record.mock.calls.map((c) => c[0].action)).toEqual([
      "target_source.terms_decided",
      "target_source.terms_decided",
    ]);
  });
  it("re-checks on request, stores results, lists and reports missing sources", async () => {
    repo.findById.mockResolvedValueOnce(source()).mockResolvedValue(null);
    await svc().requestSurvey("s1", "a");
    expect(rechecks()).toEqual([true]);
    await expect(svc().require("nope")).rejects.toThrow("TargetSource");
    await svc().applySurvey("s1", {
      support: "unsupported",
      supportReason: "r",
      robots: "allowed",
      hasPostedDate: null,
      adapter: null,
    });
    expect(repo.update).toHaveBeenLastCalledWith("s1", expect.objectContaining({ surveyedAt: now }));
    repo.listAll.mockResolvedValue([source()]);
    expect(await svc().listAll()).toHaveLength(1);
    expect(await svc().list("warehousejobs")).toEqual([]);
  });

  describe("YAML sync", () => {
    /** The rows the first sync creates, as the database would return them. */
    const synced = async () => {
      const rows: TargetSource[] = [];
      repo.create.mockImplementation((i) => {
        const s = source({ ...i, id: `id-${rows.length}` });
        rows.push(s);
        return Promise.resolve(s);
      });
      await svc().syncProject("warehousejobs");
      repo.listByProject.mockResolvedValue(rows);
      outbox.record.mockClear();
      return rows;
    };
    const named = (rows: TargetSource[], n: string) => rows.find((r) => r.name === n)!;

    it("creates every source, then changes nothing when the file is unchanged", async () => {
      const rows = await synced();
      expect(rows.map((r) => r.name)).toEqual(config.target_sources.map((t) => t.name));
      expect(rows.filter((r) => r.termsStatus === "restricted").map((r) => r.name)).toEqual([
        "Target",
        "FedEx",
        "Trabajo.org (US)",
      ]);
      await svc().syncProject("warehousejobs");
      expect(repo.update).not.toHaveBeenCalled();
    });
    it("keeps the app's toggle and terms decision, and applies file changes", async () => {
      const rows = await synced();
      Object.assign(named(rows, "Target"), {
        termsStatus: "allowed",
        termsBy: "boss",
        termsNote: "permission",
      });
      Object.assign(named(rows, "DHL"), { active: false });
      await svc().syncProject("warehousejobs");
      expect(repo.update).not.toHaveBeenCalled();
      const changed = structuredClone(config);
      const at = (n: string) => changed.target_sources.find((t) => t.name === n)!;
      at("DHL").keywords = ["forklift"];
      at("UPS").terms.status = "restricted";
      at("H-E-B").url = "https://careers2.heb.com/";
      projects.getConfig.mockResolvedValue(changed);
      await svc().syncProject("warehousejobs");
      const patches = repo.update.mock.calls.map((c) => c[1]);
      expect(patches).toHaveLength(3);
      expect(patches.find((p) => p.name === "DHL")).toMatchObject({ active: false, keywords: ["forklift"] });
      expect(patches.find((p) => p.name === "UPS")).toMatchObject({
        termsStatus: "restricted",
        support: "pending",
      });
      expect(rechecks().filter(Boolean)).toHaveLength(2);
    });
    it("deactivates removed sources, leaves app sources alone and skips invalid ones", async () => {
      repo.listByProject.mockResolvedValue([
        source({ origin: "config", name: "Gone" }),
        source({ name: "DHL" }),
      ]);
      const changed = structuredClone(config);
      changed.target_sources = changed.target_sources.filter((t) => ["DHL", "UPS"].includes(t.name));
      changed.target_sources[1].schedule = "nonsense";
      projects.getConfig.mockResolvedValue(changed);
      await svc().syncProject("warehousejobs");
      expect(repo.create).not.toHaveBeenCalled();
      expect(repo.update.mock.calls.map((c) => c[1])).toEqual([{ active: false }]);
    });
    it("runs at API start only, and survives a project that isn't loaded", async () => {
      projects.list.mockResolvedValue([{ slug: "warehousejobs" } as ProjectView]);
      projects.getConfig.mockRejectedValue(new Error("nope"));
      await svc().onApplicationBootstrap();
      process.env.PROCESS_ROLE = "worker";
      await svc().onApplicationBootstrap();
      delete process.env.PROCESS_ROLE;
      expect(projects.list).toHaveBeenCalledTimes(1);
      expect(repo.create).not.toHaveBeenCalled();
    });
  });
});

describe("DirectedRunsService and worker", () => {
  let runs: MockProxy<DirectedRunRepository>;
  let repo: MockProxy<TargetSourceRepository>;
  let queue: MockProxy<Queue>;
  const svc = () => new DirectedRunsService(runs, repo, tx, mock<AuditService>(), queue);
  beforeEach(() => {
    runs = mock();
    repo = mock();
    queue = mock();
    repo.findById.mockResolvedValue(source());
    runs.findActive.mockResolvedValue(null);
    runs.create.mockResolvedValue(run());
    queue.getJobSchedulers.mockResolvedValue([]);
  });

  it("starts one run per source and explains refusals", async () => {
    expect((await svc().start("s1", "manual", "a"))!.id).toBe("r1");
    expect(queue.add).toHaveBeenCalledWith(
      DIRECTED_RUN_JOB,
      { runId: "r1" },
      expect.objectContaining({ jobId: "r1" }),
    );
    runs.findActive.mockResolvedValue(run());
    await expect(svc().start("s1", "manual", "a")).rejects.toThrow("already has a run");
    expect(await svc().start("s1", "schedule", null)).toBeNull();
    repo.findById.mockResolvedValue(source({ termsStatus: "restricted" }));
    await expect(svc().start("s1", "manual", "a")).rejects.toThrow("can't run");
    expect(await svc().start("s1", "schedule", null)).toBeNull();
    repo.findById.mockResolvedValue(null);
    await expect(svc().start("s1", "manual", "a")).rejects.toThrow("TargetSource");
  });
  it("lists runs and recovers interrupted ones", async () => {
    runs.list.mockResolvedValue({ rows: [run()], total: 1 });
    expect((await svc().list({})).meta.total).toBe(1);
    runs.listUnfinishedIds.mockResolvedValueOnce(["r1", "r2"]).mockResolvedValueOnce([]);
    expect([await svc().recoverUnfinished(), await svc().recoverUnfinished()]).toEqual([2, 0]);
  });

  it("checks, runs, schedules and follows changes", async () => {
    const surveys = mock<SourceSurveyService>();
    const executor = mock<DirectedRunExecutor>();
    const sourcesService = mock<TargetSourcesService>();
    const runsService = mock<DirectedRunsService>();
    const on = makeProvidersConfig((c) => (c.discovery.schedules_enabled = true));
    const p = new DirectedSearchesProcessor(repo, sourcesService, surveys, executor, runsService, on, queue);
    const job = (name: string, data: object) => p.process({ name, data } as never);

    repo.listAll.mockResolvedValue([
      source({ schedule: "0 11 * * *" }),
      source({ id: "s2", support: "pending" }),
    ]);
    queue.getJobSchedulers.mockResolvedValue([{ key: "source-old" }, { key: "source-s1" }] as never);
    await p.onApplicationBootstrap();
    expect(queue.removeJobScheduler).toHaveBeenCalledWith("source-old");
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      "source-s1",
      { pattern: "0 11 * * *", tz: "UTC" },
      expect.anything(),
    );
    expect(queue.add).toHaveBeenCalledWith(SURVEY_JOB, { sourceId: "s2" }, expect.anything());

    await job(DIRECTED_RUN_JOB, { runId: "r1" });
    expect(executor.execute).toHaveBeenCalledWith("r1");
    runsService.start.mockResolvedValueOnce(null).mockResolvedValueOnce(run());
    await job(DIRECTED_SCHEDULED_JOB, { sourceId: "s1" });
    await job(DIRECTED_SCHEDULED_JOB, { sourceId: "s1" });
    await job("other", {});

    await job(SURVEY_JOB, { sourceId: "s1" }); // already checked
    expect(surveys.survey).not.toHaveBeenCalled();
    repo.findById.mockResolvedValue(source({ support: "pending" }));
    await job(SURVEY_JOB, { sourceId: "s1" });
    expect(sourcesService.applySurvey).toHaveBeenCalledTimes(1);
    // The terms were marked restricted while the check ran: its result is dropped.
    repo.findById
      .mockResolvedValueOnce(source({ support: "pending" }))
      .mockResolvedValueOnce(source({ support: "pending", termsStatus: "restricted" }));
    await job(SURVEY_JOB, { sourceId: "s1" });
    expect(sourcesService.applySurvey).toHaveBeenCalledTimes(1);

    queue.add.mockClear();
    const changed = (needsSurvey: boolean) =>
      p.onSourceChanged({ payload: { sourceId: "s1", projectSlug: "w", needsSurvey } } as never);
    await changed(true);
    await changed(false);
    repo.findById.mockResolvedValue(null);
    await changed(true);
    expect(queue.add).toHaveBeenCalledTimes(1);
    await p.onProjectConfigChanged({ payload: { slug: "w" } } as never);
    expect(sourcesService.syncProject).toHaveBeenCalledWith("w");
  });
});
