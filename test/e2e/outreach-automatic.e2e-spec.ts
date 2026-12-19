import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { PrismaService } from "@core/database";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Outreach automatic mode (e2e)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let owner: string;
  const http = () => request(app.getHttpServer());
  const campaign = () =>
    prisma.outreachCampaign.create({
      data: {
        projectSlug: "warehousejobs",
        name: `C ${crypto.randomUUID()}`,
        senderEmail: "bstaley@warehousejobs.com",
        senderName: "B",
        subjectTemplate: "s",
        bodyTemplate: "b",
        salesCopy: "",
        mediaKitUrl: "https://w.com/k",
        status: "active",
      },
    });

  beforeAll(async () => ({ app, prisma } = await createTestApp()));
  beforeEach(async () => {
    await resetDatabase(app);
    admin = await signInAs(app, "ops@warehousejobs.com");
    owner = await signInAs(app, "owner@example.org");
  });
  afterAll(async () => app.close());

  it("shows readiness with reasons and rates, and needs a session", async () => {
    const c = await campaign();
    await http().get(`/api/v1/outreach/campaigns/${c.id}/automatic`).expect(401);
    const r = (
      await http().get(`/api/v1/outreach/campaigns/${c.id}/automatic`).set("Cookie", admin).expect(200)
    ).body;
    expect(r).toMatchObject({
      ready: false,
      personApprovedSends: 0,
      minApprovedSends: 25,
      rates: { bounce: null, reply: null, unsubscribe: null },
    });
    expect(r.reasons).toEqual(
      expect.arrayContaining([
        "It needs 25 emails approved by a person and sent; it has 0",
        "Sending is switched off (outreach.gmail.enabled)",
      ]),
    );
  });

  it("refuses automatic for a regular admin, and for a super admin until ready; switching back needs no super admin", async () => {
    const c = await campaign();
    await http()
      .post(`/api/v1/outreach/campaigns/${c.id}/mode`)
      .set("Cookie", owner)
      .send({ mode: "automatic" })
      .expect(403); // no CSRF header
    await http()
      .post(`/api/v1/outreach/campaigns/${c.id}/mode`)
      .set("Cookie", admin)
      .set(CSRF)
      .send({ mode: "automatic" })
      .expect(403);
    const notReady = await http()
      .post(`/api/v1/outreach/campaigns/${c.id}/mode`)
      .set("Cookie", owner)
      .set(CSRF)
      .send({ mode: "automatic" })
      .expect(422);
    expect(notReady.body.error.message).toMatch(/^Not ready for automatic mode: /);
    await http()
      .post(`/api/v1/outreach/campaigns/${c.id}/mode`)
      .set("Cookie", owner)
      .set(CSRF)
      .send({ mode: "sometimes" })
      .expect(422);
    await http()
      .post(`/api/v1/outreach/campaigns/${c.id}/mode`)
      .set("Cookie", admin)
      .set(CSRF)
      .send({ mode: "approval" })
      .expect(409);

    // A campaign already in automatic mode (set directly) is switched back by a regular admin, at once.
    await prisma.outreachCampaign.update({
      where: { id: c.id },
      data: { mode: "automatic", automaticSince: new Date(), automaticBy: "owner@example.org" },
    });
    await prisma.outreachDraft.create({
      data: {
        campaignId: c.id,
        projectSlug: "warehousejobs",
        companyName: "A",
        contactEmail: "a@a.test",
        contactSource: "posting",
        postingIds: [],
        jobs: [],
        variant: "A",
        subject: "s",
        body: "b",
        status: "approved",
        reviewedBy: "system:automatic",
        reviewedAt: new Date(),
      },
    });
    const off = (
      await http()
        .post(`/api/v1/outreach/campaigns/${c.id}/mode`)
        .set("Cookie", admin)
        .set(CSRF)
        .send({ mode: "approval" })
        .expect(200)
    ).body;
    expect(off).toMatchObject({ draftsBackToQueue: 1, campaign: { mode: "approval", automaticSince: null } });
    expect(
      await prisma.outreachDraft.count({ where: { campaignId: c.id, status: "pending", reviewedBy: null } }),
    ).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "outreach.campaign.automatic_off" } })).toBe(1);
  });
});
