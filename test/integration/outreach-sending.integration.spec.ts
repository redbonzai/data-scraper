import { getQueueToken } from "@nestjs/bullmq";
import { Test, type TestingModule } from "@nestjs/testing";
import type { Queue } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import { PrismaService } from "@core/database";
import { SuppressionsService } from "@domains/compliance";
import { freshWindow } from "@domains/discovery";
import { HiringContactsService } from "@domains/jobs";
import { CampaignsService, DraftsService } from "@domains/outreach";
import { ProjectsService } from "@domains/projects";
import { FakeMailProvider } from "../../src/domains/outreach/adapters/fake-mail-provider";
import { MAIL_PROVIDER, OUTREACH_SEND_QUEUE } from "../../src/domains/outreach/outreach.tokens";
import { MailboxesService } from "../../src/domains/outreach/services/mailboxes.service";
import { SendingService } from "../../src/domains/outreach/services/sending.service";
import { SyncService } from "../../src/domains/outreach/services/sync.service";
import { truncateAllTables } from "@test/helpers/truncate";

/** Full path on a real database with the fake Gmail: connect → draft → approve → send → reply / bounce. */
describe("Outreach sending (integration)", () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let fake: FakeMailProvider;
  // A weekday inside the default window (Mon–Fri 9–16, America/Chicago).
  const now = new Date("2026-12-16T16:00:00Z");

  beforeAll(async () => {
    const { AppModule } = await import("../../src/app.module.js");
    app = await Test.createTestingModule({ imports: [AppModule] }).compile();
    prisma = app.get(PrismaService);
    await truncateAllTables(prisma);
    await app.get<Queue>(getQueueToken(OUTREACH_SEND_QUEUE)).obliterate({ force: true });
    await app.init();
    fake = app.get(MAIL_PROVIDER);
    app.get(ProvidersConfigService).config.outreach.gmail.enabled = true;
    const projects = app.get(ProjectsService);
    const real = projects.getConfig.bind(projects);
    jest.spyOn(projects, "getConfig").mockImplementation(async (slug) => {
      const cfg = await real(slug);
      return { ...cfg, outreach: { ...cfg.outreach, postal_address: "100 Congress Ave, Austin, TX 78701" } };
    });
    // Services use the real clock; pin it for the send window.
    jest.useFakeTimers({
      now,
      doNotFake: [
        "nextTick",
        "setImmediate",
        "setTimeout",
        "setInterval",
        "queueMicrotask",
        "clearTimeout",
        "clearInterval",
      ],
    });
  });
  afterAll(async () => {
    jest.useRealTimers();
    await app.close();
  });

  it("sends approved drafts once, then records replies and bounces", async () => {
    const mailboxes = app.get(MailboxesService);
    // 1. Brian connects his mailbox (fake Google round trip).
    const { url, cookie } = await mailboxes.start("bstaley@warehousejobs.com", "owner@example.org");
    const q = new URL(url).searchParams;
    expect(
      await mailboxes.callback(
        { code: q.get("code") ?? "", state: q.get("state") ?? "" },
        cookie,
        "owner@example.org",
      ),
    ).toEqual({
      ok: true,
      email: "bstaley@warehousejobs.com",
    });
    const stored = await prisma.outreachMailbox.findUniqueOrThrow({
      where: { email: "bstaley@warehousejobs.com" },
    });
    expect(stored.refreshTokenEncrypted).toMatch(/^v1\./);
    expect(stored.refreshTokenEncrypted).not.toContain("refresh");

    // 2. Two fresh postings with contacts → a campaign → two drafts, both approved.
    const today = freshWindow(now, "America/Chicago", 7).to;
    const contacts = app.get(HiringContactsService);
    for (const [domain, company, email] of [
      ["heb.com", "H-E-B", undefined],
      ["acme.test", "Acme", "jobs@acme.test"],
    ] as const) {
      const p = await prisma.jobPosting.create({
        data: {
          projectSlug: "warehousejobs",
          sourceId: crypto.randomUUID(),
          sourceName: company,
          externalId: crypto.randomUUID(),
          url: `https://jobs.example/${crypto.randomUUID()}`,
          canonicalUrl: `https://jobs.example/${crypto.randomUUID()}`,
          title: "Warehouse Associate",
          companyName: company,
          companyDomain: domain,
          city: "Austin",
          state: "TX",
          country: "US",
          postedOn: new Date(`${today}T00:00:00Z`),
          contactEmail: email ?? null,
          score: 1,
          adapter: "jibe",
          runId: crypto.randomUUID(),
          firstSeenAt: now,
          lastSeenAt: now,
        },
      });
      await contacts.resolve(p.id);
    }
    const campaigns = app.get(CampaignsService);
    const c = await campaigns.create(
      "warehousejobs",
      {
        name: "Sending test",
        senderEmail: "bstaley@warehousejobs.com",
        subjectTemplate: "Your {{job_title}} opening",
        bodyTemplate: "Hi {{first_name}},\n\n{{media_kit_link}}",
        salesCopy: "We help warehouses hire.",
        mediaKitUrl: "https://warehousejobs.com/kit",
        dailyCap: 25,
        sendDays: [1, 2, 3, 4, 5],
        sendStartHour: 9,
        sendEndHour: 16,
      },
      "owner@example.org",
    );
    await campaigns.setStatus(c.id, "active", "owner@example.org");
    const drafts = app.get(DraftsService);
    expect((await drafts.generate(c.id, "owner@example.org")).created).toBe(2);
    const list = (await drafts.list({ campaignId: c.id })).data;
    await drafts.review(
      list.map((d) => d.id),
      "approve",
      "owner@example.org",
    );

    // 3. The tick queues one draft (one per mailbox per tick); sending it goes through the fake Gmail.
    const sending = app.get(SendingService);
    expect(await sending.tick()).toEqual({ queued: 1 });
    const [first, second] = await prisma.outreachDraft.findMany({
      where: { campaignId: c.id },
      orderBy: [{ reviewedAt: "asc" }, { id: "asc" }],
    });
    expect(await sending.send(first.id)).toBe("sent");
    expect(await sending.send(first.id)).toBe("skipped"); // never twice
    const raw = Buffer.from(fake.sent[0].raw, "base64url").toString("utf8");
    expect(raw).toContain(`Message-ID: <${first.id}@warehousejobs.com>`);
    expect(raw).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click");
    // The body carries the footer with the postal address and the unsubscribe link.
    const body = Buffer.from(raw.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8");
    expect(body).toContain("100 Congress Ave, Austin, TX 78701");
    expect(body).toMatch(/Unsubscribe: \S+\/api\/v1\/o\/u\//);

    // Pacing: right after a send, the same mailbox gets nothing this tick.
    expect(await sending.tick()).toEqual({ queued: 0 });

    // 4. A suppression added after approval cancels the second draft at send time.
    await app
      .get(SuppressionsService)
      .create({ kind: "email", value: second.contactEmail, reason: "Asked us to stop" }, "test");
    expect(await sending.send(second.id)).toBe("cancelled");
    expect(fake.sent).toHaveLength(1);

    // 5. A reply, an out-of-office and a bounce arrive in Brian's inbox.
    const sentRow = await prisma.outreachDraft.findUniqueOrThrow({ where: { id: first.id } });
    expect(sentRow).toMatchObject({ status: "sent", gmailThreadId: fake.sent[0].threadId });
    fake.deliver({ threadId: sentRow.gmailThreadId!, from: "Out <x@heb.com>", subject: "Out of office" });
    fake.deliver({
      threadId: sentRow.gmailThreadId!,
      from: `Jordan <${sentRow.contactEmail}>`,
      subject: "Re: Your Warehouse Associate opening",
    });
    const sync = app.get(SyncService);
    const mailbox = await mailboxes.findByEmail("bstaley@warehousejobs.com");
    expect(await sync.sync(mailbox!.id)).toMatchObject({ replies: 1, autoReplies: 1, bounces: 0 });
    expect(
      (await prisma.outreachDraft.findUniqueOrThrow({ where: { id: first.id } })).repliedAt,
    ).not.toBeNull();

    fake.deliver({
      threadId: sentRow.gmailThreadId!,
      from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>",
      failedRecipients: sentRow.contactEmail,
    });
    expect(await sync.sync(mailbox!.id)).toMatchObject({ bounces: 1 });
    expect((await app.get(SuppressionsService).matcher()).matches("email", sentRow.contactEmail)).toBe(true);
    // Nothing new on the next sync.
    expect(await sync.sync(mailbox!.id)).toMatchObject({ read: 0 });

    // 6. Metrics on the campaign.
    expect((await campaigns.get(c.id)).counts).toMatchObject({
      sent: 1,
      cancelled: 1,
      replied: 1,
      bounced: 1,
    });

    // 7. Disconnect: the token is gone and nothing can be sent from it.
    await mailboxes.disconnect(mailbox!.id, "owner@example.org");
    expect(
      (await prisma.outreachMailbox.findUniqueOrThrow({ where: { id: mailbox!.id } })).refreshTokenEncrypted,
    ).toBeNull();
  });
});
