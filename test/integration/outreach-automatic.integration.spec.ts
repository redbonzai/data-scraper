import { getQueueToken } from "@nestjs/bullmq";
import { Test, type TestingModule } from "@nestjs/testing";
import type { Queue } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import { PrismaService } from "@core/database";
import { SuppressionsService } from "@domains/compliance";
import { freshWindow } from "@domains/discovery";
import { HiringContactsService } from "@domains/jobs";
import { CampaignsService } from "@domains/outreach";
import { ProjectsService } from "@domains/projects";
import { FakeMailProvider } from "../../src/domains/outreach/adapters/fake-mail-provider";
import { AUTOMATIC_REVIEWER } from "../../src/domains/outreach/domain/automatic";
import { localTime } from "../../src/domains/outreach/domain/schedule";
import {
  MAIL_PROVIDER,
  OUTREACH_CLOCK,
  OUTREACH_DRAFTS_QUEUE,
  OUTREACH_SEND_QUEUE,
} from "../../src/domains/outreach/outreach.tokens";
import { AutomaticService } from "../../src/domains/outreach/services/automatic.service";
import {
  DraftGenerationService,
  type GenerateJobData,
} from "../../src/domains/outreach/services/draft-generation.service";
import { MailboxesService } from "../../src/domains/outreach/services/mailboxes.service";
import { SendingService, type SendJobData } from "../../src/domains/outreach/services/sending.service";
import { SummaryService } from "../../src/domains/outreach/services/summary.service";
import { truncateAllTables } from "@test/helpers/truncate";

/**
 * Acceptance for plan.md Task 5.6: a scheduled run on a fake clock, across a week, sends only inside the window,
 * never over the daily cap, and never to an ineligible contact. The worker's ticks are driven by hand; jobs they
 * queue are run in place, in order.
 */
describe("Automatic mode over a simulated week (integration, fake clock)", () => {
  const TZ = "America/Chicago";
  let clock = new Date("2026-12-18T13:00:00Z"); // Friday 07:00 in Chicago
  let app: TestingModule;
  let prisma: PrismaService;
  let fake: FakeMailProvider;
  const queuedSends: string[] = [];
  const queuedGenerations: GenerateJobData[] = [];

  beforeAll(async () => {
    const { AppModule } = await import("../../src/app.module.js");
    app = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OUTREACH_CLOCK)
      .useValue(() => clock)
      .compile();
    prisma = app.get(PrismaService);
    await truncateAllTables(prisma);
    await app.init();
    // Capture what the ticks queue instead of letting Redis deliver it to a worker.
    jest
      .spyOn(app.get<Queue>(getQueueToken(OUTREACH_SEND_QUEUE)), "add")
      .mockImplementation(async (_n, data) => {
        queuedSends.push((data as SendJobData).draftId);
        return undefined as never;
      });
    jest
      .spyOn(app.get<Queue>(getQueueToken(OUTREACH_DRAFTS_QUEUE)), "add")
      .mockImplementation(async (_n, data) => {
        queuedGenerations.push(data as GenerateJobData);
        return undefined as never;
      });
    fake = app.get(MAIL_PROVIDER);
    app.get(ProvidersConfigService).config.outreach.gmail.enabled = true;
    const projects = app.get(ProjectsService);
    const real = projects.getConfig.bind(projects);
    jest.spyOn(projects, "getConfig").mockImplementation(async (slug) => {
      const cfg = await real(slug);
      return { ...cfg, outreach: { ...cfg.outreach, postal_address: "100 Congress Ave, Austin, TX 78701" } };
    });
  });
  afterAll(async () => app.close());

  it("sends only inside the window, under the daily cap, never to an ineligible contact; summary once a day", async () => {
    const mailboxes = app.get(MailboxesService);
    const { url, cookie } = await mailboxes.start("bstaley@warehousejobs.com", "owner@example.org");
    const q = new URL(url).searchParams;
    await mailboxes.callback(
      { code: q.get("code") ?? "", state: q.get("state") ?? "" },
      cookie,
      "owner@example.org",
    );

    const campaigns = app.get(CampaignsService);
    const c = await campaigns.create(
      "warehousejobs",
      {
        name: "Automatic test",
        senderEmail: "bstaley@warehousejobs.com",
        subjectTemplate: "Your {{job_title}} opening",
        bodyTemplate: "Hi {{first_name}},\n\n{{media_kit_link}}",
        salesCopy: "We help warehouses hire.",
        mediaKitUrl: "https://warehousejobs.com/kit",
        dailyCap: 3,
        sendDays: [1, 2, 3, 4, 5],
        sendStartHour: 9,
        sendEndHour: 16,
      },
      "owner@example.org",
    );
    await campaigns.setStatus(c.id, "active", "owner@example.org");

    // History that earns automatic mode: 25 emails a person approved and sent. One of them was answered.
    const base = {
      campaignId: c.id,
      projectSlug: "warehousejobs",
      contactSource: "posting",
      postingIds: [],
      jobs: [],
      variant: "A" as const,
      subject: "s",
      body: "b",
      status: "sent" as const,
      reviewedBy: "owner@example.org",
      sentAt: new Date("2026-12-01T15:00:00Z"),
    };
    for (let i = 0; i < 25; i++)
      await prisma.outreachDraft.create({
        data: { ...base, companyName: `Seed ${i}`, contactEmail: `seed${i}@seed.test` },
      });
    await prisma.outreachDraft.create({
      data: {
        ...base,
        companyName: "Replied Co",
        contactEmail: "jobs@co4.test",
        repliedAt: new Date("2026-12-02T15:00:00Z"),
      },
    });

    const automatic = app.get(AutomaticService);
    expect(await automatic.readiness(c.id)).toMatchObject({ ready: true, personApprovedSends: 26 });
    await expect(
      automatic.setMode(c.id, "automatic", { email: "ops@warehousejobs.com", superAdmin: false }),
    ).rejects.toThrow(/super admin/);
    await automatic.setMode(c.id, "automatic", { email: "owner@example.org", superAdmin: true });

    // Ten fresh postings with recruiting inboxes. co3.test asks not to be contacted; jobs@co4.test already replied.
    const today = freshWindow(new Date(), TZ, 7).to;
    const contacts = app.get(HiringContactsService);
    for (let i = 0; i < 10; i++) {
      const p = await prisma.jobPosting.create({
        data: {
          projectSlug: "warehousejobs",
          sourceId: crypto.randomUUID(),
          sourceName: `Co ${i}`,
          externalId: crypto.randomUUID(),
          url: `https://jobs.example/${i}`,
          canonicalUrl: `https://jobs.example/${i}`,
          title: "Warehouse Associate",
          companyName: `Co ${i}`,
          companyDomain: `co${i}.test`,
          city: "Austin",
          state: "TX",
          country: "US",
          postedOn: new Date(`${today}T00:00:00Z`),
          contactEmail: `jobs@co${i}.test`,
          score: 1,
          adapter: "jibe",
          runId: crypto.randomUUID(),
          firstSeenAt: new Date(),
          lastSeenAt: new Date(),
        },
      });
      await contacts.resolve(p.id);
    }
    await app
      .get(SuppressionsService)
      .create({ kind: "domain", value: "co3.test", reason: "Asked us to stop" }, "test");
    const ineligible = new Set(["jobs@co3.test", "jobs@co4.test"]);

    // Drive the worker's ticks from Friday 07:00 to Wednesday 07:00 (Chicago).
    const sending = app.get(SendingService);
    const generation = app.get(DraftGenerationService);
    const summary = app.get(SummaryService);
    const end = new Date("2026-12-23T13:00:00Z");
    // Ten-minute steps from 08:00 to 19:00 local, hourly overnight: every tick still lands inside and around the window.
    const step = (t: Date) => {
      const h = localTime(t, TZ).hour;
      return new Date(t.getTime() + (h >= 8 && h < 19 ? 10 : 60) * 60_000);
    };
    for (; clock < end; clock = step(clock)) {
      await automatic.tick();
      while (queuedGenerations.length) await generation.run(queuedGenerations.shift()!);
      await sending.tick();
      while (queuedSends.length) await sending.send(queuedSends.shift()!);
      await summary.tick();
    }

    const sent = await prisma.outreachDraft.findMany({
      where: { campaignId: c.id, sentAt: { gte: new Date("2026-12-18T00:00:00Z") } },
    });
    // Eight eligible contacts at three a day: Friday, Monday, Tuesday.
    expect(sent).toHaveLength(8);
    const perDay = new Map<string, number>();
    for (const d of sent) {
      const t = localTime(d.sentAt!, TZ);
      expect([1, 2, 3, 4, 5]).toContain(t.weekday); // a send day
      expect(t.hour).toBeGreaterThanOrEqual(9); // inside the window
      expect(t.hour).toBeLessThan(16);
      expect(ineligible.has(d.contactEmail)).toBe(false); // never an ineligible contact
      expect(d.reviewedBy).toBe(AUTOMATIC_REVIEWER); // no person approved these
      perDay.set(t.day, (perDay.get(t.day) ?? 0) + 1);
    }
    expect(Object.fromEntries(perDay)).toEqual({ "2026-12-18": 3, "2026-12-21": 3, "2026-12-22": 2 });
    expect(Math.max(...perDay.values())).toBeLessThanOrEqual(3); // never over the cap

    // Every outreach email in the fake mailbox is one of those drafts; nothing went to the ineligible addresses.
    const outreach = fake.sent.filter(
      (m) => !Buffer.from(m.raw, "base64url").toString("utf8").includes("Subject: Lead Engine today"),
    );
    expect(outreach).toHaveLength(8);
    expect(
      fake.sent.some((m) => /jobs@co[34]\.test/.test(Buffer.from(m.raw, "base64url").toString("utf8"))),
    ).toBe(false);

    // One summary per day with activity (Fri, Mon, Tue), sent to the mailbox itself after 17:00.
    const summaries = fake.sent.filter((m) =>
      Buffer.from(m.raw, "base64url").toString("utf8").includes("Subject: Lead Engine today"),
    );
    expect(summaries).toHaveLength(3);

    // The suppressed and replied contacts were never drafted at all.
    expect(
      await prisma.outreachDraft.count({ where: { campaignId: c.id, contactEmail: "jobs@co3.test" } }),
    ).toBe(0);
    expect(
      await prisma.outreachDraft.count({
        where: {
          campaignId: c.id,
          contactEmail: "jobs@co4.test",
          sentAt: { gte: new Date("2026-12-18T00:00:00Z") },
        },
      }),
    ).toBe(0);

    // Switching back to approval stops it at once: unsent system approvals return to the queue.
    clock = new Date("2026-12-23T15:30:00Z"); // Wednesday 09:30
    for (let i = 0; i < 3; i++) {
      const p = await prisma.jobPosting.create({
        data: {
          projectSlug: "warehousejobs",
          sourceId: crypto.randomUUID(),
          sourceName: `New ${i}`,
          externalId: crypto.randomUUID(),
          url: `https://jobs.example/new${i}`,
          canonicalUrl: `https://jobs.example/new${i}`,
          title: "Forklift Operator",
          companyName: `New ${i}`,
          companyDomain: `new${i}.test`,
          city: "Austin",
          state: "TX",
          country: "US",
          postedOn: new Date(`${today}T00:00:00Z`),
          contactEmail: `jobs@new${i}.test`,
          score: 1,
          adapter: "jibe",
          runId: crypto.randomUUID(),
          firstSeenAt: new Date(),
          lastSeenAt: new Date(),
        },
      });
      await contacts.resolve(p.id);
    }
    clock = new Date(clock.getTime() + 30 * 60_000); // next automatic slot
    await automatic.tick();
    while (queuedGenerations.length) await generation.run(queuedGenerations.shift()!);
    expect(
      await prisma.outreachDraft.count({
        where: { campaignId: c.id, status: "approved", reviewedBy: AUTOMATIC_REVIEWER },
      }),
    ).toBe(3);
    const off = await automatic.setMode(c.id, "approval", {
      email: "ops@warehousejobs.com",
      superAdmin: false,
    });
    expect(off.draftsBackToQueue).toBe(3);
    await sending.tick();
    expect(queuedSends).toHaveLength(0);
    expect(await prisma.outreachDraft.count({ where: { campaignId: c.id, status: "pending" } })).toBe(3);
  }, 120_000);
});
