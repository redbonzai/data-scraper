import { getQueueToken } from "@nestjs/bullmq";
import { Test, type TestingModule } from "@nestjs/testing";
import type { Queue } from "bullmq";
import { DOMAIN_EVENTS_QUEUE, PrismaService } from "@core/database";
import { LlmClient } from "@core/llm";
import { SuppressionsService } from "@domains/compliance";
import { freshWindow } from "@domains/discovery";
import { HiringContactsService } from "@domains/jobs";
import { CampaignsService, DraftsService } from "@domains/outreach";
import { ProjectsService } from "@domains/projects";
import { HIRING_CONTACTS_QUEUE } from "../../src/domains/jobs/jobs.tokens";
import { CallsService } from "../../src/domains/outreach/services/calls.service";
import { PublicLinksService } from "../../src/domains/outreach/services/public-links.service";
import { truncateAllTables } from "@test/helpers/truncate";

const PARAGRAPH =
  "Your Warehouse Associate opening in Austin is a strong match for the people who use our site. WarehouseJobs.com puts it in front of warehouse workers across Texas.";

describe("Outreach: campaign → drafts → review → unsubscribe (integration)", () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let campaigns: CampaignsService;
  let drafts: DraftsService;
  const today = freshWindow(new Date(), "America/Chicago", 7).to;
  const runId = crypto.randomUUID();
  const llm = {
    enabled: true,
    complete: jest.fn(() => Promise.resolve({ text: PARAGRAPH, inputTokens: 1, outputTokens: 1 })),
  };

  const addPosting = async (o: { domain: string; company: string; email?: string; postedOn?: string }) =>
    (
      await prisma.jobPosting.create({
        data: {
          projectSlug: "warehousejobs",
          sourceId: crypto.randomUUID(),
          sourceName: o.company,
          externalId: crypto.randomUUID(),
          url: `https://jobs.example/${crypto.randomUUID()}`,
          canonicalUrl: `https://jobs.example/${crypto.randomUUID()}`,
          title: "Warehouse Associate",
          companyName: o.company,
          companyDomain: o.domain,
          city: "Austin",
          state: "TX",
          country: "US",
          postedOn: new Date(`${o.postedOn ?? today}T00:00:00Z`),
          contactEmail: o.email ?? null,
          score: 1,
          adapter: "jibe",
          runId,
          firstSeenAt: new Date(),
          lastSeenAt: new Date(),
        },
      })
    ).id;

  beforeAll(async () => {
    process.env.OUTBOX_RELAY_DISABLED = "true";
    const { WorkerModule } = await import("../../src/worker.module.js");
    app = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(LlmClient)
      .useValue(llm)
      .compile();
    prisma = app.get(PrismaService);
    await truncateAllTables(prisma);
    for (const q of [HIRING_CONTACTS_QUEUE, DOMAIN_EVENTS_QUEUE])
      await app.get<Queue>(getQueueToken(q)).obliterate({ force: true });
    await app.init();
    campaigns = app.get(CampaignsService);
    drafts = app.get(DraftsService);
    const projects = app.get(ProjectsService);
    const real = projects.getConfig.bind(projects);
    jest.spyOn(projects, "getConfig").mockImplementation(async (slug) => {
      const cfg = await real(slug);
      return { ...cfg, outreach: { ...cfg.outreach, postal_address: "100 Congress Ave, Austin, TX 78701" } };
    });
  });
  afterAll(async () => {
    await app.close();
    delete process.env.OUTBOX_RELAY_DISABLED;
  });

  it("drafts one email per eligible contact, with a footer and working unsubscribe link, and nothing for ineligible ones", async () => {
    const contacts = app.get(HiringContactsService);
    // Apollo (fake) finds a recruiter at heb.com; the posting lists a recruiting inbox for the others.
    for (const id of [
      await addPosting({ domain: "heb.com", company: "H-E-B" }),
      await addPosting({ domain: "heb.com", company: "H-E-B" }),
      await addPosting({ domain: "blocked.test", company: "Blocked Co", email: "jobs@blocked.test" }),
      await addPosting({ domain: "acme.test", company: "Acme", email: "jobs@acme.test" }),
      await addPosting({
        domain: "old.test",
        company: "Old Co",
        email: "jobs@old.test",
        postedOn: "2020-01-01",
      }),
    ])
      await contacts.resolve(id);
    await app
      .get(SuppressionsService)
      .create({ kind: "domain", value: "blocked.test", reason: "Asked us to stop" }, "test");

    const c = await campaigns.create(
      "warehousejobs",
      {
        name: "Texas warehouses",
        senderEmail: "bstaley@warehousejobs.com",
        subjectTemplate: "Your {{job_title}} opening in {{city}}",
        bodyTemplate:
          "Hi {{first_name}},\n\n{{personal_paragraph}}\n\nOur media kit: {{media_kit_link}}\n\n{{sender_name}}",
        salesCopy: "We help warehouses hire. Posts reach warehouse workers across Texas.",
        mediaKitUrl: "https://warehousejobs.com/media-kit",
        dailyCap: 25,
        sendDays: [1, 2, 3, 4, 5],
        sendStartHour: 9,
        sendEndHour: 16,
      },
      "owner@example.org",
    );
    await expect(drafts.generate(c.id, null)).rejects.toThrow(/Activate/);
    await campaigns.setStatus(c.id, "active", "owner@example.org");

    const result = await drafts.generate(c.id, "owner@example.org");
    expect(result).toMatchObject({ created: 2, skipped: { "On the do-not-contact list": 1 } });
    const list = await drafts.list({ campaignId: c.id });
    expect(list.data.map((d) => d.contactEmail).sort()).toEqual(["jobs@acme.test", "jordan.reyes@heb.com"]);

    const heb = list.data.find((d) => d.contactEmail === "jordan.reyes@heb.com")!;
    expect(heb.postingIds).toHaveLength(2);
    expect(heb.subject).toBe("Your Warehouse Associate opening in Austin");
    expect(heb.body).toContain("Our media kit: http://");
    if (heb.variant === "B") expect(heb.body).toContain(PARAGRAPH);
    else expect(heb.body).not.toContain(PARAGRAPH);
    for (const d of list.data) {
      expect(d.text.startsWith(d.body)).toBe(true);
      expect(d.text).toContain("100 Congress Ave, Austin, TX 78701");
      expect(d.text).toContain(`Unsubscribe: ${d.unsubscribeUrl}`);
    }

    // Generating again adds nothing: everyone is already in the campaign.
    expect(await drafts.generate(c.id, null)).toMatchObject({
      created: 0,
      skipped: { "Already in this campaign": 2 },
    });

    // The unsubscribe link works without signing in and blocks the address everywhere.
    const links = app.get(PublicLinksService);
    const token = heb.unsubscribeUrl.split("/").at(-1)!;
    expect(await links.unsubscribeTarget(token)).toBe("jordan.reyes@heb.com");
    expect(await links.unsubscribe(token)).toBe("jordan.reyes@heb.com");
    expect(await links.unsubscribe(token)).toBe("jordan.reyes@heb.com"); // a second click is harmless
    expect((await app.get(SuppressionsService).matcher()).matches("email", "jordan.reyes@heb.com")).toBe(
      true,
    );
    expect(await links.mediaKit(heb.mediaKitLink.split("/").at(-1)!)).toBe(
      "https://warehousejobs.com/media-kit",
    );
    const after = await drafts.get(heb.id);
    expect(after.unsubscribedAt).not.toBeNull();
    expect(after.mediaKitClicks).toBe(1);

    // Approving now cancels the unsubscribed contact's draft; the other is approved.
    const acme = list.data.find((d) => d.contactEmail === "jobs@acme.test")!;
    expect(await drafts.review([heb.id, acme.id], "approve", "owner@example.org")).toEqual({
      approved: 1,
      rejected: 0,
      cancelled: 1,
      skipped: 0,
    });
    expect((await campaigns.get(c.id)).counts).toMatchObject({ approved: 1, cancelled: 1, pending: 0 });

    const results = await campaigns.results(c.id);
    expect(results.A.drafts + results.B.drafts).toBe(2);
    expect(
      await prisma.auditLog.count({ where: { entityType: { in: ["OutreachCampaign", "OutreachDraft"] } } }),
    ).toBeGreaterThanOrEqual(5);
  });

  it("keeps the call list and turns do-not-call into a suppression", async () => {
    const c = await prisma.outreachCampaign.findFirstOrThrow();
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
    const calls = app.get(CallsService);
    expect((await calls.list({ campaignId: c.id, outcome: "open" })).data).toHaveLength(1);
    await calls.record(
      call.id,
      { outcome: "do_not_call", notes: "Asked us not to call" },
      "owner@example.org",
    );
    expect((await calls.list({ campaignId: c.id, outcome: "do_not_call" })).data).toHaveLength(1);
    expect((await app.get(SuppressionsService).matcher()).matches("phone", "+15125550100")).toBe(true);
  });
});
