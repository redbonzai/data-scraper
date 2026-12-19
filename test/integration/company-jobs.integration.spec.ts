import { randomUUID } from "node:crypto";
import { Test, type TestingModule } from "@nestjs/testing";
import { ConflictError } from "@core/error";
import { PoliteFetchService, type FetchOutcome } from "@core/fetch";
import { PrismaService } from "@core/database";
import { freshWindow, JobSourceRegistry } from "@domains/discovery";
import { CompanyJobsService, JobPostingsService } from "@domains/jobs";
import { truncateAllTables } from "@test/helpers/truncate";

const TZ = "America/Chicago";
const ld = (o: object) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
const a = (href: string) => `<a href="${href}">link</a>`;

/** The companies' websites, served through the (normally robots-aware) fetcher. */
const WEBSITES: Record<string, string> = {
  "https://acme.test/": a("/careers") + a("https://boards.greenhouse.io/acme"),
  "https://acme.test/careers":
    ld({
      "@type": "JobPosting",
      title: "Warehouse Picker",
      url: "https://acme.test/careers/jobs/1",
      datePosted: "2026-12-16",
    }) +
    a("/careers/jobs/2-forklift-operator") +
    a("/careers/jobs/3-sales-rep"),
  "https://acme.test/careers/jobs/2-forklift-operator": ld({
    "@type": "JobPosting",
    title: "Forklift Operator",
    datePosted: "2026-10-01",
  }),
  "https://acme.test/careers/jobs/3-sales-rep": ld({ "@type": "JobPosting", title: "Sales Representative" }),
  "https://beta.test/": a("https://beta.wd5.myworkdayjobs.com/en-US/Careers"),
  "https://empty.test/": "<p>Welcome</p>",
};

/**
 * Acceptance for plan.md Task 5.7a: crawled companies' jobs are read from their careers pages, the job pages those
 * link to and the job boards (Greenhouse, Workday) their careers links point at; read again without duplicates,
 * with jobs that disappeared closed; Apollo only after the cost is confirmed.
 */
describe("Company jobs (integration)", () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let companyJobs: CompanyJobsService;
  let postings: JobPostingsService;
  let greenhouse: object[];
  const asked: string[] = [];
  const today = freshWindow(new Date(), TZ, 1).to;

  const fetcher = {
    get: (url: string): Promise<FetchOutcome> => {
      asked.push(url);
      const body = WEBSITES[url];
      return Promise.resolve(
        body === undefined
          ? { kind: "http_error", url, status: 404 }
          : {
              kind: "ok",
              url,
              finalUrl: url,
              status: 200,
              contentType: "text/html",
              body,
              bytes: body.length,
            },
      );
    },
  };
  /** The job boards' public APIs. */
  const boards = (url: string) => {
    if (url.startsWith("https://boards-api.greenhouse.io/v1/boards/acme/jobs"))
      return Promise.resolve(new Response(JSON.stringify({ jobs: greenhouse })));
    if (url === "https://beta.wd5.myworkdayjobs.com/wday/cxs/beta/Careers/jobs")
      return Promise.resolve(
        new Response(
          JSON.stringify({
            total: 2,
            jobPostings: [
              {
                title: "Order Picker",
                externalPath: "/job/Austin-TX/Order-Picker_R1",
                locationsText: "Austin, TX",
                postedOn: "Posted Today",
                bulletFields: ["R1"],
              },
              {
                title: "Accountant",
                externalPath: "/job/Austin-TX/Accountant_R2",
                locationsText: "Austin, TX",
                postedOn: "Posted Today",
                bulletFields: ["R2"],
              },
            ],
          }),
        ),
      );
    return Promise.resolve(new Response("", { status: 404 }));
  };

  const crawledSite = async (domain: string, pages: [string, "home" | "careers"][]) => {
    const site = await prisma.site.create({ data: { domain, status: "done", lastCrawledAt: new Date() } });
    await prisma.siteSource.create({
      data: { siteId: site.id, projectSlug: "warehousejobs", hitId: randomUUID(), url: `https://${domain}/` },
    });
    for (const [url, pageType] of pages)
      await prisma.page.create({
        data: {
          siteId: site.id,
          url,
          pageType,
          httpStatus: 200,
          contentHash: randomUUID(),
          bytes: 10,
          fetchedAt: new Date(),
        },
      });
    return site.id;
  };
  const open = (domain: string) =>
    prisma.jobPosting.findMany({
      where: { companyDomain: domain, closedAt: null },
      orderBy: { title: "asc" },
      select: { id: true, title: true, origin: true, adapter: true, sourceName: true, postedOn: true },
    });

  beforeAll(async () => {
    const { AppModule } = await import("../../src/app.module.js");
    app = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PoliteFetchService)
      .useValue(fetcher)
      .compile();
    prisma = app.get(PrismaService);
    await truncateAllTables(prisma);
    await app.init();
    // Read the boards' real APIs (stubbed above) rather than the fake job source tests use by default.
    const registry = app.get(JobSourceRegistry);
    jest.spyOn(registry, "usingFake", "get").mockReturnValue(false);
    (registry as unknown as { fetchFn: typeof boards }).fetchFn = boards;
    companyJobs = app.get(CompanyJobsService);
    postings = app.get(JobPostingsService);
  });
  afterAll(async () => {
    await truncateAllTables(prisma);
    await app.close();
  });

  it("reads each company's jobs, again without duplicates, and closes the ones that disappeared", async () => {
    greenhouse = [
      {
        id: 11,
        title: "Warehouse Lead",
        absolute_url: "https://boards.greenhouse.io/acme/jobs/11",
        location: { name: "Dallas, TX" },
        first_published: "2026-12-17T09:00:00-06:00",
      },
      {
        id: 13,
        title: "Warehouse Supervisor",
        absolute_url: "https://boards.greenhouse.io/acme/jobs/13",
        location: { name: "Dallas, TX" },
      },
      { id: 12, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/12" },
    ];
    // A directed search found job 11 first: it stays the directed search's posting.
    await prisma.jobPosting.create({
      data: {
        projectSlug: "warehousejobs",
        sourceId: randomUUID(),
        sourceName: "Acme (directed)",
        externalId: "11",
        url: "https://boards.greenhouse.io/acme/jobs/11",
        canonicalUrl: "https://boards.greenhouse.io/acme/jobs/11",
        title: "Warehouse Lead",
        companyDomain: "acme.test",
        score: 0.8,
        adapter: "greenhouse",
        runId: randomUUID(),
        firstSeenAt: new Date(),
        lastSeenAt: new Date(),
      },
    });
    const acme = await crawledSite("acme.test", [
      ["https://acme.test/", "home"],
      ["https://acme.test/careers", "careers"],
    ]);
    const beta = await crawledSite("beta.test", [["https://beta.test/", "home"]]);
    const empty = await crawledSite("empty.test", [["https://empty.test/", "home"]]);

    const [acmeRead] = await companyJobs.readSite(acme);
    await companyJobs.readSite(beta);
    const [emptyRead] = await companyJobs.readSite(empty);

    const first = await open("acme.test");
    expect(first.map((p) => [p.title, p.origin, p.adapter])).toEqual([
      ["Forklift Operator", "company_site", "company_site"],
      ["Warehouse Lead", "directed", "greenhouse"],
      ["Warehouse Picker", "company_site", "company_site"],
      ["Warehouse Supervisor", "job_board", "greenhouse:acme"],
    ]);
    // Every open job is kept, fresh or not: the October one too.
    expect(first[0].postedOn?.toISOString().slice(0, 10)).toBe("2026-10-01");
    expect(first[1].sourceName).toBe("Acme (directed)");
    expect(acmeRead).toMatchObject({ status: "done", kept: 4, closed: 0 });
    expect(acmeRead.sources.map((s) => [s.name, s.status, s.found, s.kept])).toEqual([
      ["Company site", "read", 3, 2],
      ["Greenhouse: acme", "read", 3, 2],
    ]);
    // Only the careers page's job links were opened; the sales job was read but not kept.
    expect(asked).toContain("https://acme.test/careers/jobs/3-sales-rep");

    const betaJobs = await open("beta.test");
    expect(betaJobs.map((p) => [p.title, p.adapter])).toEqual([
      ["Order Picker", "workday:beta.wd5.myworkdayjobs.com/careers"],
    ]);
    expect(betaJobs[0].postedOn?.toISOString().slice(0, 10)).toBe(today);

    expect(emptyRead).toMatchObject({ status: "no_jobs", kept: 0 });
    expect(emptyRead.sources).toEqual([
      {
        name: "Company site",
        kind: "company_site",
        status: "nothing",
        found: 0,
        kept: 0,
        note: "no careers page linked from the home page",
      },
    ]);

    // Read again: Greenhouse no longer lists 11 or 13.
    greenhouse = [
      { id: 12, title: "Software Engineer", absolute_url: "https://boards.greenhouse.io/acme/jobs/12" },
    ];
    const [again] = await companyJobs.readSite(acme);
    const second = await open("acme.test");
    expect(second.map((p) => p.title)).toEqual(["Forklift Operator", "Warehouse Lead", "Warehouse Picker"]);
    // Same rows, not copies.
    expect(second.map((p) => p.id)).toEqual(
      first.filter((p) => p.title !== "Warehouse Supervisor").map((p) => p.id),
    );
    expect(await prisma.jobPosting.count({ where: { companyDomain: "acme.test" } })).toBe(4);
    expect(again).toMatchObject({ closed: 1 });

    const closed = await postings.list({
      projectSlug: "warehousejobs",
      freshness: "all",
      companyDomain: "acme.test",
      status: "closed",
    });
    expect(closed.data.map((p) => p.title)).toEqual(["Warehouse Supervisor"]);
    const company = await companyJobs.companyJobs("warehousejobs", "acme.test");
    expect(company.postings.meta.total).toBe(3);
    expect(company.read?.sources.map((s) => s.name)).toEqual(["Company site", "Greenhouse: acme"]);
  });

  it("finds jobs in Apollo only at the confirmed cost, and keeps them on the company's record", async () => {
    const estimate = await companyJobs.apolloEstimate("acme.test");
    expect(estimate).toMatchObject({ credits: 2, available: true, usingFake: true });
    await expect(
      companyJobs.findInApollo("warehousejobs", "acme.test", 1, "ops@warehousejobs.com"),
    ).rejects.toThrow(ConflictError);
    expect(await prisma.jobPosting.count({ where: { origin: "apollo" } })).toBe(0);

    const r = await companyJobs.findInApollo("warehousejobs", "acme.test", 2, "ops@warehousejobs.com");
    expect(r).toMatchObject({ found: 3, kept: 2, credits: 2 });
    expect((await open("acme.test")).filter((p) => p.origin === "apollo").map((p) => p.title)).toEqual([
      "Forklift Operator",
      "Warehouse Associate",
    ]);
    expect(r.read.sources.map((s) => s.name)).toEqual(["Company site", "Greenhouse: acme", "Apollo"]);
    const audit = await prisma.auditLog.findFirst({ where: { action: "jobs.apollo_company_jobs" } });
    expect(audit).toMatchObject({ actor: "ops@warehousejobs.com", entityId: "acme.test" });
    // The same list today costs nothing more.
    expect((await companyJobs.apolloEstimate("acme.test")).credits).toBe(0);

    // A later site read keeps the Apollo source on the record.
    const site = await prisma.site.findUniqueOrThrow({ where: { domain: "acme.test" } });
    const [read] = await companyJobs.readSite(site.id);
    expect(read.sources.map((s) => s.name)).toEqual(["Company site", "Greenhouse: acme", "Apollo"]);
  });
});
