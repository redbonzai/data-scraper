import type { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { PrismaService } from "@core/database";
import { createTestApp, CSRF, signInAs } from "../helpers/app";
import { resetDatabase } from "../helpers/db";

describe("Outreach mailboxes and sending (e2e)", () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let admin: string;
  let owner: string;
  const http = () => request(app.getHttpServer());

  /** Runs the fake Google round trip from the browser's side: connect → (Google) → callback. */
  const connect = async (cookie: string, email: string) => {
    const start = await http()
      .get(`/api/v1/outreach/mailboxes/connect?email=${encodeURIComponent(email)}`)
      .set("Cookie", cookie)
      .expect(302);
    const state = (start.headers["set-cookie"] as unknown as string[])
      .find((c) => c.startsWith("le_mailbox_oauth="))!
      .split(";")[0];
    const google = new URL(start.headers.location);
    expect(google.pathname).toBe("/api/v1/outreach/mailboxes/google/callback");
    return http().get(`${google.pathname}${google.search}`).set("Cookie", [cookie, state]).expect(302);
  };

  beforeAll(async () => ({ app, prisma } = await createTestApp()));
  beforeEach(async () => {
    await resetDatabase(app);
    admin = await signInAs(app, "ops@warehousejobs.com");
    owner = await signInAs(app, "owner@example.org");
  });
  afterAll(async () => app.close());

  it("needs a session for every mailbox route", async () => {
    await http().get("/api/v1/outreach/mailboxes").expect(401);
    await http().get("/api/v1/outreach/mailboxes/connect?email=bstaley@warehousejobs.com").expect(401);
    await http().get("/api/v1/outreach/mailboxes/google/callback?code=x&state=y").expect(401);
  });

  it("lists senders, connects a listed sender, and refuses others", async () => {
    const list = (await http().get("/api/v1/outreach/mailboxes").set("Cookie", admin).expect(200)).body as {
      sendingEnabled: boolean;
      fake: boolean;
      senders: { email: string; mailbox: unknown }[];
    };
    expect(list).toMatchObject({ sendingEnabled: false, fake: true });
    const before = list.senders;
    expect(before.map((s) => s.email)).toEqual(["bstaley@warehousejobs.com", "support@warehousejobs.com"]);
    expect(before.every((s) => s.mailbox === null)).toBe(true);

    const done = await connect(admin, "bstaley@warehousejobs.com");
    expect(done.headers.location).toMatch(/\/settings\/mailboxes\?connected=bstaley%40warehousejobs\.com$/);
    const after = (
      (await http().get("/api/v1/outreach/mailboxes").set("Cookie", admin).expect(200)).body as {
        senders: { email: string; mailbox: Record<string, unknown> | null }[];
      }
    ).senders;
    expect(after[0].mailbox).toMatchObject({ status: "connected", connectedBy: "ops@warehousejobs.com" });
    expect(JSON.stringify(after)).not.toMatch(/refresh/i); // the token never leaves the server

    await http()
      .get("/api/v1/outreach/mailboxes/connect?email=someone@gmail.com")
      .set("Cookie", admin)
      .expect(422);
    await http()
      .get("/api/v1/outreach/mailboxes/connect?email=not-an-email")
      .set("Cookie", admin)
      .expect(422);
    // A callback without the state cookie (e.g. forged link) is refused.
    const forged = await http()
      .get("/api/v1/outreach/mailboxes/google/callback?code=fake:x@y.z&state=s")
      .set("Cookie", admin)
      .expect(302);
    expect(forged.headers.location).toMatch(/error=expired$/);
  });

  it("sends a test email to the signed-in admin, disconnects, and needs the CSRF header", async () => {
    await connect(admin, "support@warehousejobs.com");
    const m = await prisma.outreachMailbox.findUniqueOrThrow({
      where: { email: "support@warehousejobs.com" },
    });
    await http().post(`/api/v1/outreach/mailboxes/${m.id}/test`).set("Cookie", admin).expect(403);
    expect(
      (
        await http()
          .post(`/api/v1/outreach/mailboxes/${m.id}/test`)
          .set("Cookie", admin)
          .set(CSRF)
          .expect(200)
      ).body,
    ).toEqual({ to: "ops@warehousejobs.com" });
    expect(
      (
        await http()
          .post(`/api/v1/outreach/mailboxes/${m.id}/disconnect`)
          .set("Cookie", admin)
          .set(CSRF)
          .expect(200)
      ).body,
    ).toMatchObject({ status: "disconnected" });
    await http().post(`/api/v1/outreach/mailboxes/${m.id}/test`).set("Cookie", admin).set(CSRF).expect(409);
    await http()
      .post(`/api/v1/outreach/mailboxes/${crypto.randomUUID()}/disconnect`)
      .set("Cookie", admin)
      .set(CSRF)
      .expect(404);
  });

  it("lets only a super admin record a spam complaint, on a sent email", async () => {
    const c = await prisma.outreachCampaign.create({
      data: {
        projectSlug: "warehousejobs",
        name: "C",
        senderEmail: "bstaley@warehousejobs.com",
        senderName: "B",
        subjectTemplate: "s",
        bodyTemplate: "b",
        salesCopy: "",
        mediaKitUrl: "https://w.com/k",
        status: "active",
      },
    });
    const d = await prisma.outreachDraft.create({
      data: {
        campaignId: c.id,
        projectSlug: "warehousejobs",
        companyName: "Acme",
        contactEmail: "jobs@acme.test",
        contactSource: "posting",
        postingIds: [],
        jobs: [],
        variant: "A",
        subject: "s",
        body: "b",
        status: "sent",
        sentAt: new Date(),
      },
    });
    await http().post(`/api/v1/outreach/drafts/${d.id}/complaint`).set("Cookie", admin).set(CSRF).expect(403);
    await http().post(`/api/v1/outreach/drafts/${d.id}/complaint`).set("Cookie", owner).set(CSRF).expect(204);
    expect(await prisma.outreachCampaign.findUniqueOrThrow({ where: { id: c.id } })).toMatchObject({
      status: "paused",
      pausedReason: "Spam complaint reported",
    });
    expect(await prisma.suppression.count({ where: { kind: "email", value: "jobs@acme.test" } })).toBe(1);
    const pending = await prisma.outreachDraft.create({
      data: {
        campaignId: c.id,
        projectSlug: "warehousejobs",
        companyName: "B",
        contactEmail: "b@b.test",
        contactSource: "posting",
        postingIds: [],
        jobs: [],
        variant: "A",
        subject: "s",
        body: "b",
      },
    });
    await http()
      .post(`/api/v1/outreach/drafts/${pending.id}/complaint`)
      .set("Cookie", owner)
      .set(CSRF)
      .expect(409);
  });

  it("sets security headers, including on the public unsubscribe page", async () => {
    const h = (await http().get("/api/v1/o/u/forged.token").expect(404)).headers;
    expect(h["content-security-policy"]).toContain("default-src 'none'");
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("no-referrer");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-powered-by"]).toBeUndefined();
  });
});
