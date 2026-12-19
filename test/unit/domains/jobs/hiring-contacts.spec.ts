import { mock, type MockProxy } from "jest-mock-extended";
import type { ProvidersConfigService } from "@core/config";
import type { EnrichmentService, HiringPersonResult } from "@domains/enrichment";
import { JobPostingsController } from "@domains/jobs/controllers/job-postings.controller";
import { companyDomainOf, needsResolving, type HiringContact } from "@domains/jobs/domain/hiring-contact";
import type { JobPosting } from "@domains/jobs/domain/job-posting";
import type { HiringContactRepository } from "@domains/jobs/repositories/hiring-contact.repository";
import type { JobPostingRepository } from "@domains/jobs/repositories/job-posting.repository";
import { HiringContactsProcessor } from "@domains/jobs/services/hiring-contacts.processor";
import { HiringContactsService } from "@domains/jobs/services/hiring-contacts.service";
import type { JobPostingsService } from "@domains/jobs/services/job-postings.service";
import { isHiringTitle, rankByTitle } from "@domains/leads/domain/hiring";
import type { HiringOptions, LeadsService } from "@domains/leads";
import type { ProjectConfig, ProjectsService } from "@domains/projects";
import type { Queue } from "bullmq";

const TITLES = ["recruiter", "hr manager", "warehouse manager"];
const posting = (o: Partial<JobPosting> = {}): JobPosting => ({
  id: "j1",
  projectSlug: "warehousejobs",
  sourceId: "s1",
  sourceName: "H-E-B",
  origin: "directed",
  closedAt: null,
  externalId: "e1",
  url: "https://careers.heb.com/job/1",
  title: "Warehouse Associate",
  companyName: "H-E-B",
  companyDomain: "heb.com",
  city: "Austin",
  state: "TX",
  country: "US",
  postedOn: "2026-12-14",
  sourceUpdatedOn: null,
  employmentType: null,
  excerpt: null,
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  score: 1,
  adapter: "jibe",
  runId: "run-1",
  firstSeenAt: new Date(),
  lastSeenAt: new Date(),
  ...o,
});
const options = (o: Partial<HiringOptions> = {}): HiringOptions => ({
  companyId: "c1",
  companyName: "H-E-B",
  people: [],
  hiringInboxes: [],
  generalInboxes: [],
  phone: null,
  ...o,
});
const apolloNone = (reason = "Apollo has nobody"): HiringPersonResult => ({
  person: null,
  credits: 0,
  steps: ["Apollo: 0 matching people"],
  reason,
});

describe("hiring contact rules", () => {
  it("finds the company domain from the posting or a company email", () => {
    expect(companyDomainOf("careers.HEB.com", null)).toBe("heb.com");
    expect(companyDomainOf(null, "dana@acme.co.uk")).toBe("acme.co.uk");
    expect(companyDomainOf(null, "dana@gmail.com")).toBeNull();
    expect(companyDomainOf(null, null)).toBeNull();
    expect(companyDomainOf(null, "broken")).toBeNull();
  });

  it("reuses a resolution within the cache period", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    expect(needsResolving(null, now, 30)).toBe(true);
    expect(needsResolving({ resolvedAt: new Date("2026-12-01T00:00:00Z") }, now, 30)).toBe(false);
    expect(needsResolving({ resolvedAt: new Date("2026-11-01T00:00:00Z") }, now, 30)).toBe(true);
  });

  it("ranks people by wanted title and recognises hiring titles", () => {
    const people = [
      { name: "Zed", title: "Accountant" },
      { name: "Amy", title: "Warehouse Manager" },
      { name: "Bo", title: "Senior Recruiter" },
      { name: "Cy", title: null },
    ];
    expect(rankByTitle(people, TITLES).map((p) => p.name)).toEqual(["Bo", "Amy", "Cy", "Zed"]);
    expect(isHiringTitle("HR Manager, South Texas", TITLES)).toBe(true);
    expect(isHiringTitle("Accountant", TITLES)).toBe(false);
    expect(isHiringTitle(null, TITLES)).toBe(false);
  });
});

describe("HiringContactsService", () => {
  let contacts: MockProxy<HiringContactRepository>;
  let postings: MockProxy<JobPostingRepository>;
  let leads: MockProxy<LeadsService>;
  let enrichment: MockProxy<EnrichmentService>;
  let queue: MockProxy<Queue>;
  let svc: HiringContactsService;
  const now = new Date("2026-12-15T18:00:00Z");

  beforeEach(() => {
    contacts = mock();
    contacts.save.mockImplementation(async (c) => c);
    contacts.find.mockResolvedValue(null);
    postings = mock();
    postings.findById.mockResolvedValue(posting());
    const projects = mock<ProjectsService>();
    projects.getConfig.mockResolvedValue({
      hiring_contacts: { titles: TITLES },
      directed_searches: { timezone: "America/Chicago", max_age_days: 7 },
    } as ProjectConfig);
    leads = mock();
    leads.hiringOptions.mockResolvedValue(null);
    leads.saveHiringContact.mockResolvedValue({ companyId: "c9", contactId: "k9" });
    enrichment = mock();
    enrichment.findHiringPerson.mockResolvedValue(apolloNone());
    queue = mock();
    const providers = {
      config: { enrichment: { hiring_contacts: { cache_days: 30 } } },
    } as unknown as ProvidersConfigService;
    svc = new HiringContactsService(
      contacts,
      postings,
      projects,
      leads,
      enrichment,
      providers,
      queue,
      () => now,
    );
  });

  it("1. uses the person the posting names, and keeps them as a lead", async () => {
    postings.findById.mockResolvedValue(
      posting({
        companyDomain: null,
        contactName: "Dana Ruiz",
        contactEmail: "dana@heb.com",
        contactPhone: "+15125550100",
      }),
    );
    const c = await svc.resolve("j1");
    expect(c).toMatchObject({
      status: "found",
      source: "posting",
      name: "Dana Ruiz",
      email: "dana@heb.com",
      phone: "+15125550100",
      companyId: "c9",
      contactId: "k9",
    });
    expect(leads.saveHiringContact).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: "heb.com",
        source: "posting",
        name: "Dana Ruiz",
        projectSlug: "warehousejobs",
      }),
    );
    expect(enrichment.findHiringPerson).not.toHaveBeenCalled();
  });

  it("1b. keeps a posting contact with only a phone and no website, without a lead", async () => {
    postings.findById.mockResolvedValue(posting({ companyDomain: null, contactPhone: "+15125550100" }));
    expect(await svc.resolve("j1")).toMatchObject({
      status: "found",
      source: "posting",
      phone: "+15125550100",
      companyId: null,
      steps: ["Posting names a contact"],
    });
    expect(leads.saveHiringContact).not.toHaveBeenCalled();
  });

  it("stops when there is no company website to look up", async () => {
    postings.findById.mockResolvedValue(posting({ companyDomain: null }));
    expect(await svc.resolve("j1")).toMatchObject({
      status: "none",
      reason: "The posting names no company website",
    });
  });

  it("2. prefers a recruiting person, then a recruiting inbox, from the company's own site", async () => {
    leads.hiringOptions.mockResolvedValueOnce(
      options({
        people: [{ contactId: "k1", name: "Bo Li", title: "Recruiter", email: "bo@heb.com", phone: null }],
        phone: "+15125550199",
      }),
    );
    expect(await svc.resolve("j1")).toMatchObject({
      source: "site",
      name: "Bo Li",
      email: "bo@heb.com",
      phone: "+15125550199",
      contactId: "k1",
    });
    leads.hiringOptions.mockResolvedValueOnce(
      options({
        people: [{ contactId: "k2", name: "Al Ng", title: "CFO", email: "al@heb.com", phone: null }],
        hiringInboxes: ["jobs@heb.com"],
      }),
    );
    expect(await svc.resolve("j1")).toMatchObject({
      source: "site",
      title: "Recruiting inbox",
      email: "jobs@heb.com",
      contactId: null,
    });
    expect(enrichment.findHiringPerson).not.toHaveBeenCalled();
  });

  it("3. asks Apollo near the job and keeps the person as a lead", async () => {
    enrichment.findHiringPerson.mockResolvedValue({
      person: {
        id: "a1",
        name: "Jordan Reyes",
        title: "Senior Recruiter",
        email: "jordan@heb.com",
        emailStatus: "verified",
        linkedinUrl: null,
        city: null,
        state: null,
        country: null,
        organizationDomain: "heb.com",
      },
      credits: 1,
      steps: [
        "Apollo: 2 matching people at heb.com near Austin, Texas",
        "Apollo: Jordan Reyes, Senior Recruiter",
      ],
      reason: null,
    });
    const c = await svc.resolve("j1");
    expect(enrichment.findHiringPerson).toHaveBeenCalledWith({
      domain: "heb.com",
      titles: TITLES,
      city: "Austin",
      state: "TX",
      country: "US",
      runId: "run-1",
    });
    expect(c).toMatchObject({
      status: "found",
      source: "enrichment",
      name: "Jordan Reyes",
      email: "jordan@heb.com",
      emailStatus: "verified",
      credits: 1,
      companyId: "c9",
      contactId: "k9",
    });
    expect(c.steps).toEqual([
      "Company site: not crawled yet",
      "Apollo: 2 matching people at heb.com near Austin, Texas",
      "Apollo: Jordan Reyes, Senior Recruiter",
    ]);
    expect(leads.saveHiringContact).toHaveBeenCalledWith(
      expect.objectContaining({ source: "enrichment", companyName: "H-E-B", title: "Senior Recruiter" }),
    );
  });

  it("4. falls back to the company inbox or main phone, then to none with Apollo's reason", async () => {
    leads.hiringOptions.mockResolvedValueOnce(
      options({ generalInboxes: ["info@heb.com"], phone: "+15125550199" }),
    );
    expect(await svc.resolve("j1")).toMatchObject({
      status: "found",
      source: "inbox",
      email: "info@heb.com",
      title: "Company inbox",
      reason: "Apollo has nobody",
    });
    leads.hiringOptions.mockResolvedValueOnce(options({ phone: "+15125550199" }));
    expect(await svc.resolve("j1")).toMatchObject({
      status: "found",
      source: "inbox",
      email: null,
      title: "Main phone",
      phone: "+15125550199",
    });
    leads.hiringOptions.mockResolvedValueOnce(options());
    expect(await svc.resolve("j1")).toMatchObject({
      status: "none",
      companyId: "c1",
      reason: "Apollo has nobody",
    });
    enrichment.findHiringPerson.mockResolvedValueOnce({ ...apolloNone(), reason: null });
    expect(await svc.resolve("j1")).toMatchObject({ status: "none", reason: "No contact found" });
  });

  it("reuses a recent result unless forced, and 404s for unknown postings", async () => {
    const recent = {
      postingId: "j1",
      status: "found",
      resolvedAt: new Date("2026-12-10T00:00:00Z"),
    } as HiringContact;
    contacts.find.mockResolvedValue(recent);
    expect(await svc.resolve("j1")).toBe(recent);
    await svc.resolve("j1", { force: true });
    expect(contacts.save).toHaveBeenCalled();
    postings.findById.mockResolvedValue(null);
    await expect(svc.resolve("nope")).rejects.toMatchObject({ status: 404 });
  });

  it("queues fresh postings only, once, and in bulk for a project", async () => {
    expect(await svc.enqueueIfFresh("j1")).toBe(true);
    expect(queue.add).toHaveBeenCalledWith(
      "resolve-contact",
      { postingId: "j1" },
      expect.objectContaining({ jobId: "contact-j1", attempts: 4 }),
    );
    postings.findById.mockResolvedValueOnce(posting({ postedOn: "2026-11-01" }));
    expect(await svc.enqueueIfFresh("j1")).toBe(false);
    postings.findById.mockResolvedValueOnce(null);
    expect(await svc.enqueueIfFresh("j1")).toBe(false);
    contacts.find.mockResolvedValueOnce({ resolvedAt: new Date("2026-12-14T00:00:00Z") } as HiringContact);
    expect(await svc.enqueueIfFresh("j1")).toBe(false);

    contacts.freshNeedingContact.mockResolvedValue(["a", "b"]);
    expect(await svc.enqueueFresh("warehousejobs")).toEqual({ queued: 2 });
    expect(contacts.freshNeedingContact).toHaveBeenCalledWith(
      "warehousejobs",
      { from: "2026-12-09", to: "2026-12-15", firstSeenSince: new Date("2026-12-08T18:00:00Z") },
      new Date("2026-11-15T18:00:00Z"),
      500,
    );
  });

  it("passes reads and suppressions through", async () => {
    contacts.findMany.mockResolvedValue(new Map());
    await svc.get("j1");
    await svc.getMany(["j1"]);
    await svc.suppress("domain", "heb.com");
    expect(contacts.suppress).toHaveBeenCalledWith("domain", "heb.com");
  });

  it("is driven by the worker queue and the HTTP endpoints", async () => {
    const s = mock<HiringContactsService>();
    await new HiringContactsProcessor(s).process({ data: { postingId: "j1" } } as never);
    expect(s.resolve).toHaveBeenCalledWith("j1");
    const jobs = mock<JobPostingsService>();
    jobs.get.mockResolvedValue("view" as never);
    s.enqueueFresh.mockResolvedValue({ queued: 3 });
    const c = new JobPostingsController(jobs, s);
    await expect(c.findOne("j1")).resolves.toBe("view");
    expect(s.resolve).toHaveBeenCalledWith("j1", { force: true });
    await expect(c.findAll({ projectSlug: "warehousejobs" })).resolves.toEqual({ queued: 3 });
    await c.list({ projectSlug: "warehousejobs", hiringContact: "pending" });
    expect(jobs.list).toHaveBeenCalledWith(
      { projectSlug: "warehousejobs", freshness: "fresh", hiringContact: "pending" },
      undefined,
      undefined,
    );
  });
});
