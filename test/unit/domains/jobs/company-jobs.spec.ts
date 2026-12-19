import type { Queue } from "bullmq";
import { mock, type MockProxy } from "jest-mock-extended";
import type { AuditService } from "@core/audit";
import type { FetchOutcome, PoliteFetchService } from "@core/fetch";
import type { StorageService } from "@core/storage";
import { PageReader, type PageRecord, type Site, type SitesService } from "@domains/crawling";
import type { PageRenderer } from "../../../../src/domains/crawling/adapters/page-renderer";
import {
  JobSourceError,
  type JobSourceDetector,
  type JobSourceRegistry,
  type RawPosting,
} from "@domains/discovery";
import type { EnrichmentService } from "@domains/enrichment";
import { companyPosting, jobPageLinks, linksIn, readStatus } from "@domains/jobs/domain/company-jobs";
import type { CompanyJobRead } from "@domains/jobs/domain/company-jobs";
import type { CompanyJobReadRepository } from "@domains/jobs/repositories/job-posting.repository";
import { CompanyJobsController } from "@domains/jobs/controllers/company-jobs.controller";
import { CompanyJobsProcessor } from "@domains/jobs/services/company-jobs.processor";
import { CompanyJobsService } from "@domains/jobs/services/company-jobs.service";
import type { JobPostingsService } from "@domains/jobs/services/job-postings.service";
import { NotFoundError } from "@core/error";
import type { LeadsService } from "@domains/leads";
import type { ProjectsService } from "@domains/projects";
import { makeProvidersConfig } from "@test/helpers/providers-config";

const NOW = new Date("2026-12-18T16:00:00Z");
const RULES = { keywords: ["warehouse", "forklift", "picker"], excludes: ["sales"] };
const raw = (o: Partial<RawPosting> = {}): RawPosting => ({
  externalId: "e1",
  url: "https://acme.com/jobs/1",
  title: "Warehouse Picker",
  companyName: "ACME Corp",
  city: "Austin",
  state: "TX",
  country: "US",
  posted: "2026-12-16",
  updated: null,
  employmentType: null,
  text: "",
  ...o,
});
const ok = (url: string, body: string, contentType: string | null = "text/html"): FetchOutcome => ({
  kind: "ok",
  url,
  finalUrl: url,
  status: 200,
  contentType,
  body,
  bytes: body.length,
});
const ld = (o: object) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
const a = (href: string, text = "") => `<a href="${href}">${text}</a>`;

describe("company jobs rules", () => {
  it("lists every link on a page, absolute, skipping mail, phone and script links", () => {
    expect(
      linksIn(
        `${a("/careers", " Careers ")}${a("mailto:x@a.com")}${a("tel:1")}${a("#top")}${a("https://x.com/")}`,
        "https://acme.com/",
      ),
    ).toEqual([
      { url: "https://acme.com/careers", text: "Careers" },
      { url: "https://x.com/", text: "" },
    ]);
  });

  it("finds the job pages on the company's own site, best first, without list or filter pages", () => {
    const links = [
      "https://acme.com/careers/jobs/123-warehouse-picker",
      "https://careers.acme.com/job/forklift-operator",
      "https://acme.com/careers/jobs/123-warehouse-picker#apply",
      "https://acme.com/careers?gh_jid=555",
      "https://acme.com/careers/benefits/health",
      "https://acme.com/jobs/search/warehouse",
      "https://acme.com/careers",
      "https://other.com/jobs/1",
      "https://acme.com/careers/jobs/brochure.pdf",
      "https://acme.com/about",
    ].map((url) => ({ url, text: "" }));
    expect(jobPageLinks(links, "acme.com", ["https://acme.com/careers"], 10)).toEqual([
      "https://acme.com/careers/jobs/123-warehouse-picker",
      "https://careers.acme.com/job/forklift-operator",
      "https://acme.com/careers?gh_jid=555",
    ]);
    expect(jobPageLinks(links, "acme.com", [], 1)).toHaveLength(1);
  });

  const ctx = {
    projectSlug: "warehousejobs",
    companyDomain: "acme.com",
    companyName: "Acme",
    origin: "company_site" as const,
    adapter: "company_site",
    sourceName: "Company site",
    timeZone: "America/Chicago",
    today: "2026-12-18",
    rules: RULES,
    personalData: () => "full" as const,
  };

  it("keeps a relevant job as a posting of the company, fresh or not", () => {
    expect(companyPosting(raw({ posted: "2026-10-01" }), ctx)).toMatchObject({
      projectSlug: "warehousejobs",
      sourceId: null,
      runId: null,
      origin: "company_site",
      sourceName: "Company site",
      companyName: "Acme",
      companyDomain: "acme.com",
      canonicalUrl: "https://acme.com/jobs/1",
      postedOn: "2026-10-01",
      score: 0.7,
    });
    expect(companyPosting(raw({ title: "Sales Lead, Warehouse" }), ctx)).toBeNull();
    expect(companyPosting(raw({ title: "Accountant" }), ctx)).toBeNull();
    // A date after today is not a real posted date.
    expect(companyPosting(raw({ posted: "2026-12-25" }), ctx)?.postedOn).toBeNull();
    // The company's own name for itself is used when Lead Engine doesn't know the company yet.
    expect(companyPosting(raw(), { ...ctx, companyName: null })?.companyName).toBe("ACME Corp");
  });

  it("keeps only a generic inbox from the posting where the region policy says so (Decision 0006)", () => {
    const text = "Questions? Contact Dana Ruiz at dana.ruiz@acme.com or jobs@acme.com, +1 512 555 0100";
    expect(companyPosting(raw({ text }), ctx)).toMatchObject({
      contactName: "Dana Ruiz",
      contactEmail: "dana.ruiz@acme.com",
    });
    const eu = companyPosting(raw({ text, country: "DE" }), {
      ...ctx,
      personalData: () => "generic_inboxes_only",
    });
    expect([eu?.contactName, eu?.contactPhone]).toEqual([null, null]);
  });

  it("calls a read done when it kept jobs, failed when every source failed, otherwise no jobs", () => {
    const line = (status: "read" | "failed" | "nothing") => ({
      name: "x",
      kind: "job_board" as const,
      status,
      found: 0,
      kept: 0,
      note: null,
    });
    expect(readStatus([line("read")], 2)).toBe("done");
    expect(readStatus([line("failed"), line("failed")], 0)).toBe("failed");
    expect(readStatus([line("failed"), line("nothing")], 0)).toBe("no_jobs");
    expect(readStatus([], 0)).toBe("no_jobs");
  });
});

describe("CompanyJobsService", () => {
  let postings: MockProxy<JobPostingsService>;
  let reads: MockProxy<CompanyJobReadRepository>;
  let projects: MockProxy<ProjectsService>;
  let sites: MockProxy<SitesService>;
  let leads: MockProxy<LeadsService>;
  let registry: MockProxy<JobSourceRegistry>;
  let detector: MockProxy<JobSourceDetector>;
  let enrichment: MockProxy<EnrichmentService>;
  let fetcher: MockProxy<PoliteFetchService>;
  let storage: MockProxy<StorageService>;
  let audit: MockProxy<AuditService>;
  let queue: MockProxy<Queue>;
  let saved: { title: string; origin: string; adapter: string }[];

  const site = (o: Partial<Site> = {}): Site =>
    ({ id: "site-1", domain: "acme.com", status: "done", projects: ["warehousejobs"], ...o }) as Site;
  const page = (url: string, pageType: PageRecord["pageType"]): PageRecord =>
    ({ id: url, siteId: "site-1", url, pageType, storageKey: null }) as PageRecord;
  /** No headless browser in unit tests, unless a test passes one. */
  let renderer: PageRenderer = { available: false, render: () => Promise.resolve(null) };
  const service = (patch?: Parameters<typeof makeProvidersConfig>[0]) =>
    new CompanyJobsService(
      postings,
      reads,
      projects,
      sites,
      leads,
      registry,
      detector,
      enrichment,
      new PageReader(fetcher, makeProvidersConfig(patch), renderer),
      storage,
      makeProvidersConfig(patch),
      audit,
      queue,
      () => NOW,
    );
  /** The company's website: URL → HTML. */
  const website = (pages: Record<string, string>) =>
    fetcher.get.mockImplementation((url: string) =>
      Promise.resolve(
        pages[url] !== undefined ? ok(url, pages[url]) : { kind: "http_error", url, status: 404 },
      ),
    );
  const board = (...items: ({ kind: "posting"; posting: RawPosting } | { kind: "more_left" } | Error)[]) =>
    registry.build.mockReturnValue({
      type: "greenhouse",
      async *postings() {
        for (const i of items) {
          if (i instanceof Error) throw i;
          yield i.kind === "posting"
            ? { ...i, url: i.posting.url, version: "" }
            : { kind: "more_left", remaining: null };
        }
      },
    });

  beforeEach(() => {
    postings = mock();
    reads = mock();
    projects = mock();
    sites = mock();
    leads = mock();
    registry = mock();
    detector = mock();
    detector.detect.mockResolvedValue(null);
    enrichment = mock();
    fetcher = mock();
    storage = mock();
    audit = mock();
    queue = mock();
    saved = [];
    postings.save.mockImplementation((d) => {
      saved.push({ title: d.title, origin: d.origin, adapter: d.adapter });
      return Promise.resolve(`p-${saved.length}`);
    });
    postings.closeMissing.mockResolvedValue(1);
    projects.get.mockResolvedValue({
      regions: [{ code: "US", enabled: true, personalData: "full" }],
    } as never);
    projects.getConfig.mockResolvedValue({
      directed_searches: {
        timezone: "America/Chicago",
        max_age_days: 7,
        title_keywords: RULES.keywords,
        title_excludes: RULES.excludes,
      },
    } as never);
    leads.companyIdsByDomain.mockResolvedValue(new Map([["acme.com", "c1"]]));
    leads.getCompany.mockResolvedValue({ name: "Acme" } as never);
    reads.find.mockResolvedValue(null);
    leads.listCompanies.mockResolvedValue({
      data: [],
      meta: { page: 1, pageSize: 10, total: 0, totalPages: 0 },
    });
    Object.defineProperty(storage, "enabled", { get: () => false, configurable: true });
    sites.pageSources.mockResolvedValue({
      site: site(),
      pages: [page("https://acme.com/", "home"), page("https://acme.com/careers", "careers")],
    });
    website({
      "https://acme.com/":
        a("/careers", "Careers") +
        a("https://boards.greenhouse.io/acme", "Open roles") +
        a("https://acme.icims.com/jobs", "More"),
      "https://acme.com/careers":
        ld({
          "@type": "JobPosting",
          title: "Warehouse Picker",
          url: "https://acme.com/careers/jobs/1",
          datePosted: "2026-12-16",
        }) +
        a("/careers/jobs/2-forklift") +
        a("/careers/jobs/3-sales") +
        a("/careers/benefits/x"),
      "https://acme.com/careers/jobs/2-forklift": ld({ "@type": "JobPosting", title: "Forklift Operator" }),
      "https://acme.com/careers/jobs/3-sales": ld({ "@type": "JobPosting", title: "Sales Manager" }),
      // An applicant-tracking site with no feed and no job data: its page still names a job (Decision 0018).
      "https://acme.icims.com/jobs":
        "<h1>Warehouse Order Selector</h1><p>Austin, TX</p><a href='/apply'>Apply now</a>",
    });
    board({
      kind: "posting",
      posting: raw({
        externalId: "g1",
        url: "https://boards.greenhouse.io/acme/jobs/1",
        title: "Warehouse Lead",
      }),
    });
  });

  it("reads the careers page, its job pages and the job boards, keeping relevant jobs and closing missing ones", async () => {
    const [read] = await service().readSite("site-1");
    expect(saved).toEqual([
      { title: "Warehouse Picker", origin: "company_site", adapter: "company_site" },
      { title: "Forklift Operator", origin: "company_site", adapter: "company_site" },
      { title: "Warehouse Lead", origin: "job_board", adapter: "greenhouse:acme" },
      { title: "Warehouse Order Selector", origin: "job_board", adapter: "site:acme.icims.com" },
    ]);
    // robots.txt and pacing are the fetcher's job: every page goes through it, nothing else.
    expect(fetcher.get.mock.calls.map((c) => c[0])).toEqual([
      "https://acme.com/",
      "https://acme.com/careers",
      "https://acme.com/careers/jobs/2-forklift",
      "https://acme.com/careers/jobs/3-sales",
      "https://acme.icims.com/jobs",
    ]);
    expect(registry.build).toHaveBeenCalledWith(
      { name: "Greenhouse: acme", companyName: null },
      { type: "greenhouse", board: "acme" },
    );
    expect(postings.closeMissing).toHaveBeenCalledWith({
      projectSlug: "warehousejobs",
      companyDomain: "acme.com",
      origin: "company_site",
      adapter: "company_site",
      seen: ["p-1", "p-2"],
    });
    expect(postings.closeMissing).toHaveBeenCalledWith(
      expect.objectContaining({ adapter: "greenhouse:acme", seen: ["p-3"] }),
    );
    expect(postings.closeMissing).toHaveBeenCalledTimes(2);
    expect(read).toMatchObject({
      projectSlug: "warehousejobs",
      domain: "acme.com",
      siteId: "site-1",
      status: "done",
      found: 5,
      kept: 4,
      closed: 2,
    });
    expect(read.sources).toEqual([
      {
        name: "Company site",
        kind: "company_site",
        status: "read",
        found: 3,
        kept: 2,
        note: "2 job pages opened",
      },
      { name: "Greenhouse: acme", kind: "job_board", status: "read", found: 1, kept: 1, note: null },
      {
        name: "iCIMS (acme.icims.com)",
        kind: "job_board",
        status: "read",
        found: 1,
        kept: 1,
        note: "one page read",
      },
    ]);
    expect(reads.save).toHaveBeenCalledWith(read);
  });

  it("reads any board a careers link points at, the way a directed search reads a site", async () => {
    website({
      "https://acme.com/":
        a("https://jobs.acmehr.net/", "Careers") + a("https://www.linkedin.com/company/acme/jobs", "Jobs"),
    });
    sites.pageSources.mockResolvedValue({ site: site(), pages: [page("https://acme.com/", "home")] });
    const listing = {
      type: "job_pages" as const,
      sitemaps: [],
      list_pages: ["https://jobs.acmehr.net/"],
      url_contains: "/job/",
    };
    detector.detect.mockResolvedValue(listing);
    board({
      kind: "posting",
      posting: raw({ externalId: "h1", url: "https://jobs.acmehr.net/job/1", title: "Picker" }),
    });
    const [read] = await service().readSite("site-1");
    expect(detector.detect).toHaveBeenCalledWith("https://jobs.acmehr.net/");
    expect(detector.detect).toHaveBeenCalledTimes(1); // never LinkedIn
    expect(registry.build).toHaveBeenCalledWith({ name: "jobs.acmehr.net", companyName: null }, listing);
    expect(read.sources[1]).toEqual({
      name: "jobs.acmehr.net",
      kind: "job_board",
      status: "read",
      found: 1,
      kept: 1,
      note: null,
    });
    expect(saved.at(-1)).toEqual({ title: "Picker", origin: "job_board", adapter: "site:jobs.acmehr.net" });
  });

  it("names the job on a job page without structured data, and reads at most max_boards boards", async () => {
    website({
      "https://acme.com/":
        a("/careers") + a("https://a.jobs-one.test/", "Jobs") + a("https://b.jobs-two.test/", "Jobs"),
      "https://acme.com/careers": a("/careers/jobs/7-loader"),
      "https://acme.com/careers/jobs/7-loader": "<h1>Warehouse Loader</h1><a href='#'>Apply now</a>",
    });
    const [read] = await service((c) => {
      c.crawler.company_jobs.max_boards = 1;
    }).readSite("site-1");
    expect(saved[0]).toEqual({ title: "Warehouse Loader", origin: "company_site", adapter: "company_site" });
    expect(read.sources.map((x) => x.name)).toEqual(["Company site", "a.jobs-one.test"]);
    expect(read.sources[1]).toMatchObject({
      status: "nothing",
      note: "a.jobs-one.test could not be read (HTTP 404)",
    });
  });

  it("reads a board drawn by JavaScript through the headless renderer, and says how to enable it when there is none", async () => {
    const scripted = '<div id="root"></div><script src="a.js"></script><script src="b.js"></script>';
    website({
      "https://acme.com/": a("https://hire.acme-jobs.test/", "Careers"),
      "https://hire.acme-jobs.test/": scripted,
      "https://hire.acme-jobs.test/job/77-forklift": "<h1>Forklift Operator</h1><a>Apply now</a>",
    });
    sites.pageSources.mockResolvedValue({ site: site(), pages: [page("https://acme.com/", "home")] });
    const [without] = await service().readSite("site-1");
    expect(without.sources[1]).toMatchObject({
      status: "nothing",
      note: "hire.acme-jobs.test draws its jobs with JavaScript; set BROWSER_WS_ENDPOINT to read it",
    });
    renderer = {
      available: true,
      render: (url) =>
        Promise.resolve(
          url === "https://hire.acme-jobs.test/"
            ? { html: a("/job/77-forklift", "Forklift Operator"), status: 200 }
            : null,
        ),
    };
    const [rendered] = await service().readSite("site-1");
    expect(rendered.sources[1]).toEqual({
      name: "hire.acme-jobs.test",
      kind: "job_board",
      status: "read",
      found: 1,
      kept: 1,
      note: "1 job page opened",
    });
    renderer = { available: false, render: () => Promise.resolve(null) };
  });

  it("ties the jobs on a job-board search result to their employers, and crawls the employers' sites", async () => {
    detector.detect.mockResolvedValue({
      type: "job_pages",
      sitemaps: [],
      list_pages: [],
      url_contains: "/job/",
    });
    board(
      {
        kind: "posting",
        posting: raw({
          externalId: "1",
          url: "https://jobboard.test/job/1",
          title: "Warehouse Associate",
          companyName: "Acme",
          companyUrl: "https://www.acme.com/",
        }),
      },
      {
        kind: "posting",
        posting: raw({
          externalId: "2",
          url: "https://jobboard.test/job/2",
          title: "Forklift Operator",
          companyName: "Beta Freight, Inc.",
          companyUrl: null,
        }),
      },
      {
        kind: "posting",
        posting: raw({
          externalId: "3",
          url: "https://jobboard.test/job/3",
          title: "Picker",
          companyName: "Gamma LLC",
          companyUrl: "https://jobboard.test/cmp/gamma",
        }),
      },
      {
        kind: "posting",
        posting: raw({
          externalId: "4",
          url: "https://jobboard.test/job/4",
          title: "Accountant",
          companyName: "Acme",
        }),
      },
    );
    leads.listCompanies.mockImplementation(
      async (f) =>
        ({
          data: f.q?.startsWith("Beta")
            ? [{ name: "Beta Freight Inc", domain: "betafreight.com" }]
            : [{ name: "Gamma Group", domain: "gamma.com" }],
          meta: { page: 1, pageSize: 10, total: 1, totalPages: 1 },
        }) as never,
    );
    const read = await service().readListing(
      "warehousejobs",
      "https://www.jobboard.test/search?q=warehouse",
      "hit-1",
    );
    expect(postings.save.mock.calls.map((c) => [c[0].title, c[0].companyDomain, c[0].sourceName])).toEqual([
      ["Warehouse Associate", "acme.com", "Search result: www.jobboard.test"],
      ["Forklift Operator", "betafreight.com", "Search result: www.jobboard.test"],
    ]);
    expect(postings.closeMissing).not.toHaveBeenCalled();
    expect(sites.registerFromHit.mock.calls.map((c) => c[0])).toEqual([
      { domain: "acme.com", projectSlug: "warehousejobs", hitId: "hit-1", url: "https://acme.com/" },
      {
        domain: "betafreight.com",
        projectSlug: "warehousejobs",
        hitId: "hit-1",
        url: "https://betafreight.com/",
      },
    ]);
    expect(read).toMatchObject({
      projectSlug: "warehousejobs",
      domain: "jobboard.test",
      siteId: null,
      status: "done",
      found: 4,
      kept: 2,
    });
    expect(read?.sources[0].note).toBe(
      "2 employers found; their sites are crawled next; 1 warehouse job skipped: employer website unknown",
    );
  });

  it("says when a job-board search result has no warehouse jobs, or can't be read", async () => {
    website({ "https://board.test/a": "<p>Nothing here</p>" });
    const read = await service().readListing("warehousejobs", "https://board.test/a", "hit-2");
    expect(read).toMatchObject({ status: "no_jobs", kept: 0, note: "no warehouse jobs on this page" });
    fetcher.get.mockResolvedValue({ kind: "blocked_robots", url: "https://board.test/b" });
    const blocked = await service().readListing("warehousejobs", "https://board.test/b", "hit-3");
    expect(blocked?.sources[0]).toMatchObject({
      status: "failed",
      note: "https://board.test/b: robots.txt does not allow it",
    });
    projects.get.mockRejectedValueOnce(new NotFoundError("Project", "gone"));
    expect(await service().readListing("gone", "https://board.test/a", "hit-4")).toBeNull();
  });

  it("keeps a directed search's job-board posting only once its employer is known", async () => {
    postings.saveFound.mockResolvedValue("post-1");
    const found = {
      projectSlug: "warehousejobs",
      sourceId: "s1",
      sourceName: "Jooble",
      runId: "r1",
      adapter: "jooble",
      externalId: "x",
      url: "https://jooble.org/desc/1",
      canonicalUrl: "https://jooble.org/desc/1",
      title: "Warehouse Associate",
      companyName: "Unknown Co",
      companyDomain: null,
      city: null,
      state: null,
      country: "US",
      postedOn: null,
      sourceUpdatedOn: null,
      employmentType: null,
      excerpt: null,
      contactName: null,
      contactEmail: null,
      contactPhone: null,
      score: 0.7,
    };
    expect(await service().saveBoardPosting(found)).toBeNull();
    expect(postings.saveFound).not.toHaveBeenCalled();
    expect(await service().saveBoardPosting({ ...found, companyUrl: "https://acme.com/about" })).toBe(
      "post-1",
    );
    expect(postings.saveFound).toHaveBeenCalledWith(expect.objectContaining({ companyDomain: "acme.com" }));
    expect(sites.registerFromHit).toHaveBeenCalledWith({
      domain: "acme.com",
      projectSlug: "warehousejobs",
      hitId: "post-1",
      url: "https://acme.com/",
    });
  });

  it("queues a job-board search result once, unless reading company jobs is off", async () => {
    expect(
      await service().enqueueListing({ projectSlug: "warehousejobs", url: "https://b.test/x", hitId: "h1" }),
    ).toBe(true);
    expect(queue.add).toHaveBeenCalledWith(
      "read-listing",
      { projectSlug: "warehousejobs", url: "https://b.test/x", hitId: "h1" },
      expect.objectContaining({ jobId: "listing-h1" }),
    );
    const off = service((c) => {
      c.crawler.company_jobs.enabled = false;
    });
    expect(
      await off.enqueueListing({ projectSlug: "warehousejobs", url: "https://b.test/x", hitId: "h1" }),
    ).toBe(false);
  });

  it("closes nothing from a read that may have missed jobs", async () => {
    board(
      { kind: "posting", posting: raw({ externalId: "g1", title: "Warehouse Lead" }) },
      { kind: "more_left" },
    );
    const [read] = await service((c) => {
      c.crawler.company_jobs.max_job_pages = 1;
    }).readSite("site-1");
    expect(postings.closeMissing).not.toHaveBeenCalled();
    expect(read.sources[0]).toMatchObject({
      status: "partial",
      note: "1 job page opened; more job pages than max_job_pages (1)",
    });
    expect(read.sources[1]).toMatchObject({
      status: "partial",
      note: "more jobs than max_board_requests (10) allows",
    });
  });

  it("records a board that can't be read, and a site with no careers page, in words", async () => {
    board(new JobSourceError("Greenhouse: no such job board"));
    sites.pageSources.mockResolvedValue({ site: site(), pages: [page("https://acme.com/", "home")] });
    const [read] = await service().readSite("site-1");
    expect(read.sources).toEqual([
      {
        name: "Company site",
        kind: "company_site",
        status: "nothing",
        found: 0,
        kept: 0,
        note: "no careers page linked from the home page",
      },
      expect.objectContaining({
        name: "Greenhouse: acme",
        status: "failed",
        note: "Greenhouse: no such job board",
      }),
      expect.objectContaining({ name: "iCIMS (acme.icims.com)", status: "read" }),
    ]);
    // The iCIMS page still gave a job, so the company has one.
    expect(read.status).toBe("done");
    expect(postings.closeMissing).not.toHaveBeenCalled();
  });

  it("reads stored HTML when storage is on, and fetches only what isn't stored", async () => {
    Object.defineProperty(storage, "enabled", { get: () => true, configurable: true });
    storage.getText.mockResolvedValue(a("/careers", "Careers"));
    sites.pageSources.mockResolvedValue({
      site: site(),
      pages: [{ ...page("https://acme.com/", "home"), storageKey: "pages/aa/x.html" }],
    });
    await service().readSite("site-1");
    expect(storage.getText).toHaveBeenCalledWith("pages/aa/x.html");
    expect(fetcher.get).not.toHaveBeenCalled();
  });

  it("does nothing for a site that isn't crawled, has no project, or is gone", async () => {
    sites.pageSources.mockResolvedValueOnce({ site: site({ status: "crawling" }), pages: [] });
    expect(await service().readSite("site-1")).toEqual([]);
    sites.pageSources.mockResolvedValueOnce({ site: site({ projects: [] }), pages: [] });
    expect(await service().readSite("site-1")).toEqual([]);
    sites.pageSources.mockRejectedValueOnce(new NotFoundError("Site", "site-1"));
    expect(await service().readSite("site-1")).toEqual([]);
    projects.get.mockRejectedValueOnce(new NotFoundError("Project", "warehousejobs"));
    expect(await service().readSite("site-1")).toEqual([]);
    expect(postings.save).not.toHaveBeenCalled();
  });

  it("keeps an earlier Apollo read on the record when the site is read again", async () => {
    const apollo = {
      name: "Apollo",
      kind: "apollo" as const,
      status: "read" as const,
      found: 5,
      kept: 2,
      note: null,
    };
    reads.find.mockResolvedValue({ sources: [apollo] } as unknown as CompanyJobRead);
    const [read] = await service().readSite("site-1");
    expect(read.sources.at(-1)).toEqual(apollo);
    expect(read.kept).toBe(6);
  });

  it("queues one read per site, and explains when a company can't be read", async () => {
    const s = service();
    expect(await s.enqueue("site-1")).toBe(true);
    expect(queue.add).toHaveBeenCalledWith(
      "read-company-jobs",
      { siteId: "site-1" },
      expect.objectContaining({ jobId: "company-jobs-site-1" }),
    );

    sites.findByDomain.mockResolvedValueOnce(null);
    expect(await s.enqueueDomain("warehousejobs", "nope.com")).toEqual({
      queued: false,
      reason: "nope.com has not been crawled",
    });
    sites.findByDomain.mockResolvedValueOnce(site({ status: "crawling" }));
    expect((await s.enqueueDomain("warehousejobs", "acme.com")).reason).toBe(
      "acme.com has no finished crawl yet (crawling)",
    );
    sites.findByDomain.mockResolvedValueOnce(site());
    expect(await s.enqueueDomain("warehousejobs", "acme.com")).toEqual({ queued: true, reason: null });

    sites.crawledIds.mockResolvedValue(["a", "b"]);
    expect(await s.enqueueProject("warehousejobs")).toEqual({ queued: 2 });

    const off = service((c) => {
      c.crawler.company_jobs.enabled = false;
    });
    expect(await off.enqueue("site-1")).toBe(false);
    expect(await off.enqueueProject("warehousejobs")).toEqual({ queued: 0 });
    expect((await off.enqueueDomain("warehousejobs", "acme.com")).reason).toMatch(/switched off/);
  });

  it("finds jobs in Apollo after the admin confirmed the cost, keeps the relevant ones and audits the spend", async () => {
    enrichment.companyJobs.mockResolvedValue({
      organization: { id: "org-1", name: "ACME" },
      credits: 2,
      jobs: [
        {
          id: "j1",
          title: "Warehouse Associate",
          url: "https://www.linkedin.com/jobs/view/1",
          city: "Austin",
          state: "Texas",
          country: "United States",
          postedAt: "2026-12-15",
        },
        {
          id: "j2",
          title: "Software Engineer",
          url: "https://www.linkedin.com/jobs/view/2",
          city: null,
          state: null,
          country: null,
          postedAt: null,
        },
        {
          id: "j3",
          title: "Forklift Driver",
          url: null,
          city: null,
          state: null,
          country: null,
          postedAt: null,
        },
      ],
    });
    const site = {
      name: "Company site",
      kind: "company_site" as const,
      status: "read" as const,
      found: 3,
      kept: 2,
      note: null,
    };
    const oldApollo = {
      name: "Apollo",
      kind: "apollo" as const,
      status: "read" as const,
      found: 9,
      kept: 9,
      note: null,
    };
    reads.find.mockResolvedValue({
      siteId: "site-1",
      closed: 1,
      sources: [site, oldApollo],
      note: null,
    } as unknown as CompanyJobRead);
    const r = await service().findInApollo("warehousejobs", "ACME.com", 2, "ops@warehousejobs.com");
    expect(enrichment.companyJobs).toHaveBeenCalledWith("acme.com", 2);
    expect(saved).toEqual([{ title: "Warehouse Associate", origin: "apollo", adapter: "apollo" }]);
    expect(postings.save.mock.calls[0][0]).toMatchObject({
      state: "TX",
      country: "US",
      sourceName: "Apollo",
      companyName: "Acme",
    });
    expect(postings.closeMissing).toHaveBeenCalledWith(
      expect.objectContaining({ origin: "apollo", adapter: "apollo", seen: ["p-1"] }),
    );
    expect(r).toMatchObject({ found: 2, kept: 1, credits: 2 });
    expect(r.read.sources).toEqual([
      site,
      { name: "Apollo", kind: "apollo", status: "read", found: 2, kept: 1, note: null },
    ]);
    expect(r.read).toMatchObject({ siteId: "site-1", kept: 3, closed: 2, status: "done" });
    expect(audit.record).toHaveBeenCalledWith({
      actor: "ops@warehousejobs.com",
      action: "jobs.apollo_company_jobs",
      entityType: "Company",
      entityId: "acme.com",
      after: { projectSlug: "warehousejobs", credits: 2, found: 2, kept: 1, closed: 1 },
    });
  });

  it("says so when Apollo doesn't know the company, and closes nothing", async () => {
    enrichment.companyJobs.mockResolvedValue({ organization: null, jobs: [], credits: 1 });
    const r = await service().findInApollo("warehousejobs", "unknown.com", 1, "ops@x.com");
    expect(r.read.sources).toEqual([
      {
        name: "Apollo",
        kind: "apollo",
        status: "nothing",
        found: 0,
        kept: 0,
        note: "Apollo doesn't know unknown.com",
      },
    ]);
    expect(postings.closeMissing).not.toHaveBeenCalled();
    projects.get.mockRejectedValueOnce(new NotFoundError("Project", "gone"));
    await expect(service().findInApollo("gone", "acme.com", 1, "ops@x.com")).rejects.toThrow(NotFoundError);
  });

  it("returns the last read with the company's open postings, and passes the estimate through", async () => {
    postings.list.mockResolvedValue({
      data: [],
      meta: { page: 1, pageSize: 50, total: 0, totalPages: 0 },
    });
    await service().companyJobs("warehousejobs", "Acme.com", 2, 10);
    expect(postings.list).toHaveBeenCalledWith(
      { projectSlug: "warehousejobs", freshness: "all", companyDomain: "acme.com", status: "open" },
      2,
      10,
    );
    enrichment.companyJobsEstimate.mockResolvedValue({ credits: 2 } as never);
    expect(await service().apolloEstimate("acme.com")).toEqual({ credits: 2 });
  });
});

describe("CompanyJobsController and processor", () => {
  it("passes requests to the service with the signed-in admin as the actor", async () => {
    const svc = mock<CompanyJobsService>();
    const c = new CompanyJobsController(svc);
    await c.get({ projectSlug: "warehousejobs", domain: "acme.com", page: 2, pageSize: 10 });
    expect(svc.companyJobs).toHaveBeenCalledWith("warehousejobs", "acme.com", 2, 10);
    await c.read({ projectSlug: "warehousejobs", domain: "acme.com" });
    expect(svc.enqueueDomain).toHaveBeenCalledWith("warehousejobs", "acme.com");
    await c.readAll({ projectSlug: "warehousejobs" });
    expect(svc.enqueueProject).toHaveBeenCalledWith("warehousejobs");
    await c.apolloEstimate({ domain: "acme.com" });
    expect(svc.apolloEstimate).toHaveBeenCalledWith("acme.com");
    await c.apollo({ projectSlug: "warehousejobs", domain: "acme.com", confirmCredits: 2 }, {
      email: "ops@x.com",
    } as never);
    expect(svc.findInApollo).toHaveBeenCalledWith("warehousejobs", "acme.com", 2, "ops@x.com");
  });

  it("reads one site per job, as many at a time as configured", async () => {
    const svc = mock<CompanyJobsService>();
    const p = new CompanyJobsProcessor(
      svc,
      makeProvidersConfig((c) => {
        c.crawler.company_jobs.concurrency = 3;
      }),
    );
    const worker = { concurrency: 1 };
    Object.defineProperty(p, "worker", { get: () => worker });
    p.onApplicationBootstrap();
    expect(worker.concurrency).toBe(3);
    await p.process({ data: { siteId: "site-1" } } as never);
    expect(svc.readSite).toHaveBeenCalledWith("site-1");
    await p.process({
      name: "read-listing",
      data: { projectSlug: "warehousejobs", url: "https://b.test/x", hitId: "h1" },
    } as never);
    expect(svc.readListing).toHaveBeenCalledWith("warehousejobs", "https://b.test/x", "h1");
  });
});
