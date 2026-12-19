import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { PrismaService } from "@core/database";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Company jobs (e2e)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => ({ app, prisma } = await createTestApp()));
  beforeEach(async () => {
    await resetDatabase(app);
    admin = await signInAs(app, "ops@warehousejobs.com");
  });
  afterAll(async () => app.close());

  it("needs a session and a valid domain", async () => {
    await http().get("/api/v1/company-jobs?projectSlug=warehousejobs&domain=acme.com").expect(401);
    await http().get("/api/v1/company-jobs/apollo-estimate?domain=acme.com").expect(401);
    const bad = await http()
      .get("/api/v1/company-jobs?projectSlug=warehousejobs&domain=https://acme.com/x")
      .set("Cookie", admin)
      .expect(422);
    expect(bad.body.error.message).toMatch(/domain must be a domain like example.com/);
  });

  it("shows a company's read and open postings", async () => {
    await prisma.companyJobRead.create({
      data: {
        projectSlug: "warehousejobs",
        domain: "acme.com",
        status: "no_jobs",
        sources: [
          {
            name: "Company site",
            kind: "company_site",
            status: "nothing",
            found: 0,
            kept: 0,
            note: "no careers page linked from the home page",
          },
        ],
        readAt: new Date("2026-12-18T12:00:00Z"),
      },
    });
    const r = (
      await http()
        .get("/api/v1/company-jobs?projectSlug=warehousejobs&domain=acme.com")
        .set("Cookie", admin)
        .expect(200)
    ).body;
    expect(r.read).toMatchObject({
      domain: "acme.com",
      status: "no_jobs",
      sources: [{ name: "Company site", status: "nothing" }],
    });
    expect(r.postings).toMatchObject({ data: [], meta: { total: 0 } });
  });

  it("queues a read only for a crawled company, and only with the CSRF header", async () => {
    const body = { projectSlug: "warehousejobs", domain: "acme.com" };
    await http().post("/api/v1/company-jobs/read").set("Cookie", admin).send(body).expect(403);
    expect(
      (await http().post("/api/v1/company-jobs/read").set("Cookie", admin).set(CSRF).send(body).expect(202))
        .body,
    ).toEqual({
      queued: false,
      reason: "acme.com has not been crawled",
    });
    await http()
      .post("/api/v1/company-jobs/read")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ ...body, projectSlug: "nope" })
      .expect(404);
    expect(
      (
        await http()
          .post("/api/v1/company-jobs/read-all")
          .set("Cookie", admin)
          .set(CSRF)
          .send({ projectSlug: "warehousejobs" })
          .expect(202)
      ).body,
    ).toEqual({ queued: 0 });
  });

  it("finds jobs in Apollo only at the confirmed cost", async () => {
    const est = (
      await http()
        .get("/api/v1/company-jobs/apollo-estimate?domain=acme.com")
        .set("Cookie", admin)
        .expect(200)
    ).body;
    expect(est).toMatchObject({ credits: 2, available: true, usingFake: true });
    const send = (confirmCredits: unknown) =>
      http()
        .post("/api/v1/company-jobs/apollo")
        .set("Cookie", admin)
        .set(CSRF)
        .send({ projectSlug: "warehousejobs", domain: "acme.com", confirmCredits });
    await send(undefined).expect(422);
    expect((await send(1).expect(409)).body.error.message).toBe(
      "This now costs 2 Apollo credits; confirm again",
    );
    const r = (await send(2).expect(200)).body;
    expect(r).toMatchObject({
      found: 3,
      kept: 2,
      credits: 2,
      read: { domain: "acme.com", sources: [{ name: "Apollo", kept: 2 }] },
    });
    expect(
      await prisma.auditLog.count({
        where: { action: "jobs.apollo_company_jobs", actor: "ops@warehousejobs.com" },
      }),
    ).toBe(1);
  });

  it("lists postings by company, origin and status", async () => {
    const page = (
      await http()
        .get(
          "/api/v1/job-postings?projectSlug=warehousejobs&freshness=all&companyDomain=acme.com&origin=apollo&status=closed",
        )
        .set("Cookie", admin)
        .expect(200)
    ).body;
    expect(page.meta.total).toBe(0);
    await http()
      .get("/api/v1/job-postings?projectSlug=warehousejobs&origin=elsewhere")
      .set("Cookie", admin)
      .expect(422);
  });
});
