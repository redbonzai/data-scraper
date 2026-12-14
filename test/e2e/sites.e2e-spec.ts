import { getQueueToken } from "@nestjs/bullmq";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Queue } from "bullmq";
import request from "supertest";
import { PrismaService } from "@core/database";
import { SITE_CRAWLS_QUEUE } from "../../src/domains/crawling/crawling.tokens";
import { SitesService } from "../../src/domains/crawling/services/sites.service";
import { createTestApp, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Sites and pages (e2e)", () => {
  let app: NestExpressApplication;
  let admin: string;
  let prisma: PrismaService;
  let sites: SitesService;
  let queue: Queue;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    sites = app.get(SitesService, { strict: false });
    queue = app.get(getQueueToken(SITE_CRAWLS_QUEUE), { strict: false });
  });
  beforeEach(async () => {
    await resetDatabase(app);
    await queue.obliterate({ force: true });
    admin = await signInAs(app, "ops@warehousejobs.com");
  });
  afterAll(async () => {
    await queue.obliterate({ force: true });
    await app.close();
  });

  const hit = (domain: string) => ({
    domain,
    projectSlug: "warehousejobs",
    hitId: crypto.randomUUID(),
    url: `https://${domain}/x`,
  });

  it("registers a site once per domain from accepted hits and queues one crawl", async () => {
    const a = await sites.registerFromHit(hit("acme.com"));
    const b = await sites.registerFromHit(hit("acme.com"));
    expect(b.id).toBe(a.id);
    expect(b.projects).toEqual(["warehousejobs"]);
    expect(await prisma.siteSource.count({ where: { siteId: a.id } })).toBe(2);
    const jobs = await queue.getJobs(["waiting", "delayed"]);
    expect(jobs.map((j) => j.id)).toEqual([`crawl-${a.id}`]);
    expect(jobs[0].opts).toMatchObject({ attempts: 5, backoff: { type: "exponential", delay: 60000 } });
  });

  it("does not re-crawl a site crawled within recrawl_after_days", async () => {
    const s = await sites.registerFromHit(hit("fresh.com"));
    await queue.obliterate({ force: true });
    await prisma.site.update({ where: { id: s.id }, data: { status: "done", lastCrawledAt: new Date() } });
    await sites.registerFromHit(hit("fresh.com"));
    expect((await queue.getJobCounts("waiting")).waiting).toBe(0);
    await prisma.site.update({
      where: { id: s.id },
      data: { lastCrawledAt: new Date(Date.now() - 31 * 86_400_000) },
    });
    await sites.registerFromHit(hit("fresh.com"));
    expect((await queue.getJobCounts("waiting")).waiting).toBe(1);
  });

  it("lists, filters and shows sites with their pages", async () => {
    const a = await sites.registerFromHit(hit("acme-logistics.com"));
    await sites.registerFromHit(hit("blocked.com"));
    await prisma.site.update({
      where: { domain: "blocked.com" },
      data: {
        status: "blocked",
        robotsDecision: "disallowed",
        blockedReason: "robots.txt disallows crawling the site",
      },
    });
    await prisma.page.create({
      data: {
        siteId: a.id,
        url: "https://acme-logistics.com/",
        pageType: "home",
        httpStatus: 200,
        contentHash: "a".repeat(64),
        bytes: 1200,
        title: "Acme",
        storageKey: `pages/aa/${"a".repeat(64)}.html`,
        fetchedAt: new Date(),
      },
    });
    const all = await http().get("/api/v1/sites").set("Cookie", admin).expect(200);
    expect(all.body.meta.total).toBe(2);
    const q = await http()
      .get("/api/v1/sites?q=ACME&projectSlug=warehousejobs")
      .set("Cookie", admin)
      .expect(200);
    expect(q.body.data.map((s: { domain: string }) => s.domain)).toEqual(["acme-logistics.com"]);
    const blocked = await http()
      .get("/api/v1/sites?status=blocked&robotsDecision=disallowed")
      .set("Cookie", admin)
      .expect(200);
    expect(blocked.body.data[0]).toMatchObject({
      domain: "blocked.com",
      blockedReason: "robots.txt disallows crawling the site",
    });
    await http().get("/api/v1/sites?status=nope").set("Cookie", admin).expect(422);

    const site = await http().get(`/api/v1/sites/${a.id}`).set("Cookie", admin).expect(200);
    expect(site.body).toMatchObject({
      domain: "acme-logistics.com",
      status: "pending",
      projects: ["warehousejobs"],
    });
    const pages = await http().get(`/api/v1/sites/${a.id}/pages`).set("Cookie", admin).expect(200);
    expect(pages.body.data[0]).toMatchObject({ pageType: "home", title: "Acme", rawHtmlUrl: null });
    expect(pages.body.data[0].storageKey).toBeUndefined();
    const page = await http().get(`/api/v1/pages/${pages.body.data[0].id}`).set("Cookie", admin).expect(200);
    expect(page.body).toMatchObject({ url: "https://acme-logistics.com/", rawHtmlUrl: null }); // storage off in tests
    await http().get("/api/v1/sites/00000000-0000-4000-8000-000000000000").set("Cookie", admin).expect(404);
    await http().get("/api/v1/pages/00000000-0000-4000-8000-000000000000").set("Cookie", admin).expect(404);
    await http().get("/api/v1/sites/not-a-uuid").set("Cookie", admin).expect(400);
  });

  it("requires a session", async () => {
    await http().get("/api/v1/sites").expect(401);
  });
});
