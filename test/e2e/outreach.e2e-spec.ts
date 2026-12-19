import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { PrismaService } from "@core/database";
import { ProjectsService } from "@domains/projects";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Outreach API (e2e)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let owner: string;
  const http = () => request(app.getHttpServer());
  const body = {
    projectSlug: "warehousejobs",
    name: "Texas warehouses",
    senderEmail: "bstaley@warehousejobs.com",
    subjectTemplate: "Your {{job_title}} opening",
    bodyTemplate: "Hi {{first_name}},\n\n{{personal_paragraph}}\n\n{{media_kit_link}}",
    salesCopy: "We help warehouses hire.",
    mediaKitUrl: "https://warehousejobs.com/media-kit",
  };

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
    const projects = app.get(ProjectsService);
    const real = projects.getConfig.bind(projects);
    jest.spyOn(projects, "getConfig").mockImplementation(async (slug) => {
      const cfg = await real(slug);
      return { ...cfg, outreach: { ...cfg.outreach, postal_address: "100 Congress Ave, Austin, TX 78701" } };
    });
  });
  beforeEach(async () => {
    await resetDatabase(app);
    admin = await signInAs(app, "ops@warehousejobs.com");
    owner = await signInAs(app, "owner@example.org");
  });
  afterAll(async () => app.close());

  it("needs a signed-in admin and the CSRF header", async () => {
    await http().get("/api/v1/outreach/campaigns").expect(401);
    await http().post("/api/v1/outreach/campaigns").set("Cookie", admin).send(body).expect(403);
  });

  it("creates, validates, activates and reports on a campaign; only a super admin ends the A/B test", async () => {
    await http()
      .post("/api/v1/outreach/campaigns")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ ...body, mediaKitUrl: "http://insecure.example" })
      .expect(422);
    await http()
      .post("/api/v1/outreach/campaigns")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ ...body, senderEmail: "me@gmail.com" })
      .expect(422);
    await http()
      .post("/api/v1/outreach/campaigns")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ ...body, bodyTemplate: "{{nope}}" })
      .expect(422);
    const c = (
      await http().post("/api/v1/outreach/campaigns").set("Cookie", admin).set(CSRF).send(body).expect(201)
    ).body;
    expect(c).toMatchObject({
      status: "draft",
      mode: "approval",
      abTestActive: true,
      senderName: "Brian Staley, CEO",
      dailyCap: 25,
      counts: { pending: 0 },
    });
    await http().post("/api/v1/outreach/campaigns").set("Cookie", admin).set(CSRF).send(body).expect(409);

    await http().post(`/api/v1/outreach/campaigns/${c.id}/drafts`).set("Cookie", admin).set(CSRF).expect(409);
    await http()
      .post(`/api/v1/outreach/campaigns/${c.id}/activate`)
      .set("Cookie", admin)
      .set(CSRF)
      .expect(200);
    // Draft creation is queued for the worker; the campaign shows it as queued, and a second request is refused.
    expect(
      (
        await http()
          .post(`/api/v1/outreach/campaigns/${c.id}/drafts`)
          .set("Cookie", admin)
          .set(CSRF)
          .expect(202)
      ).body.generation,
    ).toMatchObject({ status: "queued", requestedBy: "ops@warehousejobs.com", result: null });
    await http().post(`/api/v1/outreach/campaigns/${c.id}/drafts`).set("Cookie", admin).set(CSRF).expect(409);
    expect(
      (
        await http()
          .patch(`/api/v1/outreach/campaigns/${c.id}`)
          .set("Cookie", admin)
          .set(CSRF)
          .send({ dailyCap: 10 })
          .expect(200)
      ).body.dailyCap,
    ).toBe(10);
    expect(
      (
        await http()
          .get("/api/v1/outreach/campaigns?projectSlug=warehousejobs")
          .set("Cookie", admin)
          .expect(200)
      ).body,
    ).toHaveLength(1);
    expect(
      (await http().get(`/api/v1/outreach/campaigns/${c.id}/results`).set("Cookie", admin).expect(200)).body,
    ).toMatchObject({
      abTestActive: true,
      A: { sent: 0, replyRate: null },
    });

    await http()
      .post(`/api/v1/outreach/campaigns/${c.id}/ab-test/end`)
      .set("Cookie", admin)
      .set(CSRF)
      .send({ winner: "B" })
      .expect(403);
    await http()
      .post(`/api/v1/outreach/campaigns/${c.id}/ab-test/end`)
      .set("Cookie", owner)
      .set(CSRF)
      .send({ winner: "C" })
      .expect(422);
    expect(
      (
        await http()
          .post(`/api/v1/outreach/campaigns/${c.id}/ab-test/end`)
          .set("Cookie", owner)
          .set(CSRF)
          .send({ winner: "B" })
          .expect(200)
      ).body,
    ).toMatchObject({
      abTestActive: false,
      abWinner: "B",
    });
    await http().post(`/api/v1/outreach/campaigns/${c.id}/pause`).set("Cookie", admin).set(CSRF).expect(200);
    await http().get(`/api/v1/outreach/campaigns/${crypto.randomUUID()}`).set("Cookie", admin).expect(404);
  });

  it("lists, edits and reviews drafts; serves public unsubscribe and media-kit links without sign-in", async () => {
    const c = (
      await http().post("/api/v1/outreach/campaigns").set("Cookie", admin).set(CSRF).send(body).expect(201)
    ).body;
    const d = await prisma.outreachDraft.create({
      data: {
        campaignId: c.id,
        projectSlug: "warehousejobs",
        companyName: "Acme",
        companyDomain: "acme.test",
        contactEmail: "jobs@acme.test",
        contactSource: "posting",
        postingIds: [],
        jobs: [
          {
            id: "j1",
            title: "Picker",
            city: "Austin",
            state: "TX",
            postedOn: "2026-12-14",
            url: "https://acme.test/j1",
          },
        ],
        variant: "A",
        subject: "Your Picker opening",
        body: "Hi there",
      },
    });
    const list = (
      await http()
        .get(`/api/v1/outreach/drafts?campaignId=${c.id}&status=pending`)
        .set("Cookie", admin)
        .expect(200)
    ).body;
    expect(list.meta.total).toBe(1);
    const view = list.data[0];
    expect(view.text).toContain("/api/v1/o/u/");
    expect(view.text).toContain("100 Congress Ave");

    expect(
      (
        await http()
          .patch(`/api/v1/outreach/drafts/${d.id}`)
          .set("Cookie", admin)
          .set(CSRF)
          .send({ body: "Hello Acme" })
          .expect(200)
      ).body.body,
    ).toBe("Hello Acme");
    await http()
      .post("/api/v1/outreach/drafts/review")
      .set("Cookie", admin)
      .set(CSRF)
      .send({ decision: "maybe", ids: [d.id] })
      .expect(422);

    const unsub = new URL(view.unsubscribeUrl).pathname;
    expect((await http().get(unsub).expect(200)).text).toContain("jobs@acme.test");
    await http().get("/api/v1/o/u/forged.token").expect(404);
    // RFC 8058 one-click: a mail provider POSTs with no session and no CSRF header.
    await http().post(unsub).type("form").send("List-Unsubscribe=One-Click").expect(200);
    expect(await prisma.suppression.count({ where: { kind: "email", value: "jobs@acme.test" } })).toBe(1);

    const kit = await http().get(new URL(view.mediaKitLink).pathname).expect(302);
    expect(kit.headers.location).toBe("https://warehousejobs.com/media-kit");

    expect(
      (
        await http()
          .post("/api/v1/outreach/drafts/review")
          .set("Cookie", admin)
          .set(CSRF)
          .send({ decision: "approve", ids: [d.id] })
          .expect(200)
      ).body,
    ).toEqual({
      approved: 0,
      rejected: 0,
      cancelled: 1,
      skipped: 0,
    });
    await http()
      .patch(`/api/v1/outreach/drafts/${d.id}`)
      .set("Cookie", admin)
      .set(CSRF)
      .send({ subject: "x" })
      .expect(409);
  });

  it("records call outcomes", async () => {
    const c = (
      await http().post("/api/v1/outreach/campaigns").set("Cookie", admin).set(CSRF).send(body).expect(201)
    ).body;
    const call = await prisma.outreachCall.create({
      data: {
        campaignId: c.id,
        projectSlug: "warehousejobs",
        companyName: "Acme",
        phone: "+15125550100",
        postingIds: [],
        jobs: [],
        talkingPoints: "Acme is hiring",
      },
    });
    expect(
      (await http().get("/api/v1/outreach/calls?outcome=open").set("Cookie", admin).expect(200)).body.meta
        .total,
    ).toBe(1);
    expect(
      (
        await http()
          .patch(`/api/v1/outreach/calls/${call.id}`)
          .set("Cookie", admin)
          .set(CSRF)
          .send({ outcome: "left_message", notes: "Voicemail" })
          .expect(200)
      ).body,
    ).toMatchObject({
      outcome: "left_message",
      notes: "Voicemail",
      calledBy: "ops@warehousejobs.com",
    });
    await http()
      .patch(`/api/v1/outreach/calls/${call.id}`)
      .set("Cookie", admin)
      .set(CSRF)
      .send({ outcome: "hung_up" })
      .expect(422);
  });
});
