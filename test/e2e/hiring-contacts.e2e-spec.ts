import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { PrismaService } from "@core/database";
import { freshWindow } from "@domains/discovery";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Hiring contacts and enrichment usage (e2e, fake Apollo)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  const http = () => request(app.getHttpServer());
  const today = freshWindow(new Date(), "America/Chicago", 7).to;
  const posting = (domain: string, postedOn: string | null = today) =>
    prisma.jobPosting.create({
      data: {
        projectSlug: "warehousejobs",
        sourceId: crypto.randomUUID(),
        sourceName: "DHL",
        externalId: crypto.randomUUID(),
        url: "https://careers.dhl.com/job/1",
        canonicalUrl: `https://careers.dhl.com/job/${crypto.randomUUID()}`,
        title: "Forklift Operator",
        companyName: "DHL",
        companyDomain: domain,
        city: "Dallas",
        state: "TX",
        country: "US",
        postedOn: postedOn ? new Date(`${postedOn}T00:00:00Z`) : null,
        score: 1,
        adapter: "job_pages",
        runId: crypto.randomUUID(),
        firstSeenAt: new Date(),
        lastSeenAt: new Date(),
      },
    });

  beforeAll(async () => ({ app, prisma } = await createTestApp()));
  beforeEach(async () => {
    await resetDatabase(app);
    admin = await signInAs(app, "ops@warehousejobs.com");
  });
  afterAll(async () => app.close());

  it("finds a posting's hiring contact on request and shows it on the posting and in the list", async () => {
    const p = await posting("dhl.com");
    const body = (
      await http()
        .post(`/api/v1/job-postings/${p.id}/hiring-contact`)
        .set("Cookie", admin)
        .set(CSRF)
        .expect(200)
    ).body;
    expect(body.hiringContact).toMatchObject({
      status: "found",
      source: "enrichment",
      name: "Jordan Reyes",
      email: "jordan.reyes@dhl.com",
      emailStatus: "verified",
      credits: 1,
    });
    expect(body.hiringContact.steps.length).toBeGreaterThan(1);
    expect(body.companyId).toEqual(expect.any(String));

    const list = (
      await http()
        .get("/api/v1/job-postings")
        .query({ projectSlug: "warehousejobs", hiringContact: "found" })
        .set("Cookie", admin)
        .expect(200)
    ).body;
    expect(list.data.map((x: { id: string }) => x.id)).toEqual([p.id]);
    const none = (
      await http()
        .get("/api/v1/job-postings")
        .query({ projectSlug: "warehousejobs", hasContact: "false" })
        .set("Cookie", admin)
        .expect(200)
    ).body;
    expect(none.meta.total).toBe(1); // the posting itself names nobody: "false" must not be read as true

    const usage = (await http().get("/api/v1/enrichment/usage").set("Cookie", admin).expect(200)).body;
    expect(usage).toMatchObject({ provider: "apollo", usingFake: true, configured: true, usedThisMonth: 1 });

    await http().post(`/api/v1/job-postings/${p.id}/hiring-contact`).set("Cookie", admin).expect(403);
    await http()
      .post(`/api/v1/job-postings/${crypto.randomUUID()}/hiring-contact`)
      .set("Cookie", admin)
      .set(CSRF)
      .expect(404);
  });

  it("queues every fresh posting without a contact", async () => {
    await posting("ups.com");
    await posting("ups.com", "2026-01-02");
    await posting("ups.com", null);
    const res = (
      await http()
        .post("/api/v1/job-postings/hiring-contacts")
        .set("Cookie", admin)
        .set(CSRF)
        .send({ projectSlug: "warehousejobs" })
        .expect(202)
    ).body;
    // The dated one from this week, and the undated one first seen today (owner, 2026-12-18).
    expect(res).toEqual({ queued: 2 });
    await http()
      .post("/api/v1/job-postings/hiring-contacts")
      .set("Cookie", admin)
      .set(CSRF)
      .send({})
      .expect(422);
  });
});
