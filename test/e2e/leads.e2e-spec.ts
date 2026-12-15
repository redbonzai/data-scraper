import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { PrismaService } from "@core/database";
import { SitesService } from "../../src/domains/crawling/services/sites.service";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Findings, companies, contacts and suppressions (e2e)", () => {
  let app: NestExpressApplication;
  let admin: string;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => ({ app, prisma } = await createTestApp()));
  beforeEach(async () => {
    await resetDatabase(app);
    admin = await signInAs(app, "ops@warehousejobs.com");
  });
  afterAll(async () => app.close());

  it("shows per-page extraction status for a site and re-extracts on request", async () => {
    const site = await app.get(SitesService, { strict: false }).registerFromHit({
      domain: "acme.com",
      projectSlug: "warehousejobs",
      hitId: crypto.randomUUID(),
      url: "https://acme.com/",
    });
    await prisma.page.create({
      data: {
        siteId: site.id,
        url: "https://acme.com/",
        pageType: "home",
        httpStatus: 200,
        contentHash: "h",
        bytes: 1,
        storageKey: null,
        fetchedAt: new Date(),
      },
    });

    const before = (await http().get(`/api/v1/sites/${site.id}/findings`).set("Cookie", admin).expect(200))
      .body;
    expect(before).toMatchObject({ domain: "acme.com", pages: [{ status: "pending" }], findings: [] });

    const after = (
      await http().post(`/api/v1/sites/${site.id}/extract`).set("Cookie", admin).set(CSRF).expect(200)
    ).body;
    expect(after.pages[0]).toMatchObject({
      status: "skipped",
      reason: expect.stringContaining("not stored"),
    });
    await http().post(`/api/v1/sites/${site.id}/extract`).set("Cookie", admin).expect(403);
    await http().get(`/api/v1/sites/${crypto.randomUUID()}/findings`).set("Cookie", admin).expect(404);
  });

  it("lists and opens companies and contacts", async () => {
    const company = await prisma.company.create({
      data: {
        name: "Acme Logistics",
        domain: "acme.com",
        segment: "smb_employer",
        country: "US",
        region: "US",
        personalData: "full",
        firstFoundAt: new Date(),
        projects: { create: { projectSlug: "warehousejobs" } },
        contactPoints: {
          create: [
            { type: "email", value: "hr@acme.com", role: "hiring", confidence: 0.95, source: "scrape" },
            { type: "phone", value: "+17135550100", confidence: 0.9, source: "scrape", suppressed: true },
          ],
        },
        hiringSignals: {
          create: { roleTitle: "Forklift Operator", firstSeenAt: new Date(), lastSeenAt: new Date() },
        },
        contacts: { create: { name: "Jane Smith", title: "HR Director", source: "scrape" } },
      },
    });

    const list = (
      await http()
        .get("/api/v1/companies?hasEmail=true&hasPhone=false&hiring=true&projectSlug=warehousejobs")
        .set("Cookie", admin)
        .expect(200)
    ).body;
    expect(list.data).toEqual([
      expect.objectContaining({
        id: company.id,
        hasEmail: true,
        hasPhone: false,
        hiring: true,
        projects: ["warehousejobs"],
      }),
    ]);
    expect(
      (await http().get("/api/v1/companies?hasEmail=false").set("Cookie", admin).expect(200)).body.meta.total,
    ).toBe(0);
    await http().get("/api/v1/companies?country=USA").set("Cookie", admin).expect(422);

    const detail = (await http().get(`/api/v1/companies/${company.id}`).set("Cookie", admin).expect(200))
      .body;
    expect(detail.contactPoints.map((p: { type: string }) => p.type)).toEqual(["email", "phone"]);
    expect(detail.sources).toEqual([expect.objectContaining({ kind: "website", ref: "https://acme.com" })]);

    const contacts = (
      await http().get(`/api/v1/companies/${company.id}/contacts`).set("Cookie", admin).expect(200)
    ).body;
    expect(contacts.data).toEqual([
      expect.objectContaining({ name: "Jane Smith", companyName: "Acme Logistics", hasEmail: false }),
    ]);
    const all = (await http().get("/api/v1/contacts?q=jane").set("Cookie", admin).expect(200)).body;
    const contact = (await http().get(`/api/v1/contacts/${all.data[0].id}`).set("Cookie", admin).expect(200))
      .body;
    expect(contact).toMatchObject({
      title: "HR Director",
      lawfulBasis: "legitimate_interest",
      consent: { marketingEmail: "none" },
    });
    await http().get(`/api/v1/companies/${crypto.randomUUID()}`).set("Cookie", admin).expect(404);
  });

  it("adds suppressions with validation, conflicts and an audit entry", async () => {
    const created = (
      await http()
        .post("/api/v1/suppressions")
        .set("Cookie", admin)
        .set(CSRF)
        .send({ kind: "email", value: "Jane@Acme.com", reason: "Asked to be removed" })
        .expect(201)
    ).body;
    expect(created).toMatchObject({
      kind: "email",
      value: "jane@acme.com",
      createdBy: "ops@warehousejobs.com",
    });
    await http()
      .post("/api/v1/suppressions")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ kind: "email", value: "jane@acme.com", reason: "again" })
      .expect(409);
    await http()
      .post("/api/v1/suppressions")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ kind: "phone", value: "not a phone", reason: "x" })
      .expect(422);
    await http()
      .post("/api/v1/suppressions")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ kind: "fax", value: "x", reason: "x" })
      .expect(422);
    const list = (await http().get("/api/v1/suppressions?kind=email&q=jane").set("Cookie", admin).expect(200))
      .body;
    expect(list.meta.total).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "suppression.create" } })).toBe(1);
    expect(await prisma.outboxEvent.count({ where: { name: "SuppressionAdded" } })).toBe(1);
  });

  it("previews a backfill and refuses re-crawls while storage is off", async () => {
    const sites = app.get(SitesService, { strict: false });
    const hit = (domain: string) => ({
      domain,
      projectSlug: "warehousejobs",
      hitId: crypto.randomUUID(),
      url: `https://${domain}/`,
    });
    const unstored = await sites.registerFromHit(hit("unstored.com"));
    await prisma.site.update({
      where: { id: unstored.id },
      data: { status: "done", lastCrawledAt: new Date() },
    });
    await prisma.page.create({
      data: {
        siteId: unstored.id,
        url: "https://unstored.com/",
        pageType: "home",
        httpStatus: 200,
        contentHash: "h",
        bytes: 1,
        storageKey: null,
        fetchedAt: new Date(),
      },
    });
    const robots = await sites.registerFromHit(hit("robots.com"));
    await prisma.site.update({
      where: { id: robots.id },
      data: { status: "blocked", blockedReason: "robots.txt disallows crawling the site" },
    });

    const plan = (await http().get("/api/v1/backfill").set("Cookie", admin).expect(200)).body;
    expect(plan).toEqual({
      sites: 2,
      crawl: 1,
      read: 0,
      upToDate: 0,
      inProgress: 0,
      blocked: 1,
      storageEnabled: false,
    });

    const refused = (await http().post("/api/v1/backfill").set("Cookie", admin).set(CSRF).expect(409)).body;
    expect(refused.error.message).toContain("Object storage is off");
    await http().post("/api/v1/backfill").set("Cookie", admin).expect(403);
  });
});
