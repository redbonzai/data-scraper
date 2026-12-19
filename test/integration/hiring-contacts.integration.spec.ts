import { getQueueToken } from "@nestjs/bullmq";
import { Test, type TestingModule } from "@nestjs/testing";
import type { Queue } from "bullmq";
import { DOMAIN_EVENTS_QUEUE, OutboxRelayService, PrismaService } from "@core/database";
import { SuppressionsService } from "@domains/compliance";
import { freshWindow } from "@domains/discovery";
import { EnrichmentService } from "@domains/enrichment";
import { HiringContactsService, JobPostingsService } from "@domains/jobs";
import { HIRING_CONTACTS_QUEUE } from "../../src/domains/jobs/jobs.tokens";
import { truncateAllTables } from "@test/helpers/truncate";

describe("Worker: fresh posting → hiring contact → lead (integration, fake Apollo)", () => {
  let app: TestingModule;
  let prisma: PrismaService;
  let relay: OutboxRelayService;
  let contacts: HiringContactsService;
  const today = freshWindow(new Date(), "America/Chicago", 7).to;
  const runId = crypto.randomUUID();

  const until = async (check: () => Promise<boolean>, ms = 15_000) => {
    const deadline = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > deadline) throw new Error("timed out");
      await relay.publishBatch();
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const addPosting = async (o: {
    domain: string | null;
    company: string;
    city?: string;
    postedOn?: string | null;
    email?: string;
    firstSeenAt?: Date;
  }) =>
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
          city: o.city ?? "Austin",
          state: "TX",
          country: "US",
          postedOn: o.postedOn === null ? null : new Date(`${o.postedOn ?? today}T00:00:00Z`),
          contactEmail: o.email ?? null,
          score: 1,
          adapter: "jibe",
          runId,
          firstSeenAt: o.firstSeenAt ?? new Date(),
          lastSeenAt: new Date(),
        },
      })
    ).id;

  beforeAll(async () => {
    process.env.OUTBOX_RELAY_DISABLED = "true";
    const { WorkerModule } = await import("../../src/worker.module.js");
    app = await Test.createTestingModule({ imports: [WorkerModule] }).compile();
    prisma = app.get(PrismaService);
    await truncateAllTables(prisma);
    for (const q of [HIRING_CONTACTS_QUEUE, DOMAIN_EVENTS_QUEUE])
      await app.get<Queue>(getQueueToken(q)).obliterate({ force: true });
    await app.init();
    relay = app.get(OutboxRelayService);
    contacts = app.get(HiringContactsService);
  });
  afterAll(async () => {
    await app.close();
    delete process.env.OUTBOX_RELAY_DISABLED;
  });

  it("finds a recruiter through Apollo, keeps them as a lead, and reuses the reveal for the next posting", async () => {
    const first = await addPosting({ domain: "heb.com", company: "H-E-B" });
    const c = await contacts.resolve(first);
    expect(c).toMatchObject({
      status: "found",
      source: "enrichment",
      name: "Jordan Reyes",
      email: "jordan.reyes@heb.com",
      emailStatus: "verified",
      credits: 1,
    });

    const company = await prisma.company.findUniqueOrThrow({
      where: { domain: "heb.com" },
      include: { contacts: true, contactPoints: true, projects: true },
    });
    expect(company).toMatchObject({ name: "H-E-B", personalData: "full", region: "US" });
    expect(company.projects.map((p) => p.projectSlug)).toEqual(["warehousejobs"]);
    expect(company.contacts).toEqual([
      expect.objectContaining({ name: "Jordan Reyes", title: "Senior Recruiter", source: "enrichment" }),
    ]);
    expect(company.contactPoints).toEqual([
      expect.objectContaining({
        type: "email",
        value: "jordan.reyes@heb.com",
        role: "hiring",
        source: "enrichment",
        contactId: company.contacts[0].id,
      }),
    ]);
    expect(c).toMatchObject({ companyId: company.id, contactId: company.contacts[0].id });

    const second = await addPosting({ domain: "heb.com", company: "H-E-B" });
    expect(await contacts.resolve(second)).toMatchObject({ email: "jordan.reyes@heb.com", credits: 0 });
    const usage = await app.get(EnrichmentService).usage();
    expect(usage).toMatchObject({ usedThisMonth: 1, usingFake: true, byRun: [{ runId, credits: 1 }] });
    expect(await prisma.enrichmentLookup.count({ where: { kind: "reveal" } })).toBe(1);
  });

  it("uses a recruiting inbox from the company's own site before Apollo", async () => {
    await prisma.company.create({
      data: {
        name: "Acme Cold Storage",
        domain: "acme.test",
        firstFoundAt: new Date(),
        personalData: "full",
        contactPoints: {
          create: [
            { type: "email", value: "jobs@acme.test", role: "hiring", confidence: 0.95, source: "scrape" },
            { type: "phone", value: "+15125550100", confidence: 0.9, source: "scrape" },
          ],
        },
      },
    });
    const id = await addPosting({ domain: "acme.test", company: "Acme Cold Storage" });
    expect(await contacts.resolve(id)).toMatchObject({
      source: "site",
      email: "jobs@acme.test",
      phone: "+15125550100",
      credits: 0,
    });
  });

  it("records why nobody was found", async () => {
    const id = await addPosting({ domain: "ghost.nobody", company: "Ghost" });
    expect(await contacts.resolve(id)).toMatchObject({
      status: "none",
      reason: expect.stringContaining("Apollo has no recruiter"),
    });
  });

  it("queues fresh postings without a contact and the worker resolves them; old ones are left alone", async () => {
    const fresh = await addPosting({ domain: "dhl.com", company: "DHL" });
    const old = await addPosting({ domain: "dhl.com", company: "DHL", postedOn: "2026-01-02" });
    // No posted date: fresh while first seen within the window (owner, 2026-12-18), old once first seen before it.
    const undatedNew = await addPosting({ domain: "dhl.com", company: "DHL", postedOn: null });
    const undatedOld = await addPosting({
      domain: "dhl.com",
      company: "DHL",
      postedOn: null,
      firstSeenAt: new Date(Date.now() - 30 * 86_400_000),
    });
    const { queued } = await contacts.enqueueFresh("warehousejobs");
    expect(queued).toBe(2);
    await until(
      async () =>
        (await prisma.hiringContact.count({ where: { postingId: { in: [fresh, undatedNew] } } })) === 2,
    );
    expect(await prisma.hiringContact.count({ where: { postingId: { in: [old, undatedOld] } } })).toBe(0);
    expect(await contacts.enqueueFresh("warehousejobs")).toEqual({ queued: 0 });

    const list = await app
      .get(JobPostingsService)
      .list({ projectSlug: "warehousejobs", freshness: "fresh", hiringContact: "found", company: "DHL" });
    expect(list.data.map((p) => p.id).sort()).toEqual([fresh, undatedNew].sort());
    expect(list.data.every((p) => p.hiringContact?.source === "enrichment")).toBe(true);
    const pending = await app
      .get(JobPostingsService)
      .list({ projectSlug: "warehousejobs", freshness: "all", hiringContact: "pending", company: "DHL" });
    expect(pending.data.map((p) => p.id).sort()).toEqual([old, undatedOld].sort());
  });

  it("drops a hiring contact as soon as it is suppressed", async () => {
    const id = await addPosting({ domain: "ups.com", company: "UPS" });
    await contacts.resolve(id);
    await app
      .get(SuppressionsService)
      .create({ kind: "domain", value: "ups.com", reason: "Asked not to be contacted" }, null);
    await until(async () => (await contacts.get(id))?.status === "none");
    expect(await contacts.get(id)).toMatchObject({
      email: null,
      reason: "Suppressed (domain on the do-not-contact list)",
    });
    expect(
      await prisma.companyContactPoint.count({
        where: { company: { domain: "ups.com" }, suppressed: false },
      }),
    ).toBe(0);
  });
});
