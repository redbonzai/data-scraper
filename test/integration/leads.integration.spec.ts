import type { ConfigService } from "@nestjs/config";
import type { Queue } from "bullmq";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AuditService } from "@core/audit";
import { OutboxService, PrismaService, TransactionRunner } from "@core/database";
import type { StorageService } from "@core/storage";
import { PrismaSuppressionRepository } from "../../src/domains/compliance/infrastructure/prisma-suppression.repository";
import { SuppressionsService } from "../../src/domains/compliance/services/suppressions.service";
import { PrismaSiteRepository } from "../../src/domains/crawling/infrastructure/prisma-site.repository";
import { SitesService } from "../../src/domains/crawling/services/sites.service";
import { PrismaExtractionRepository } from "../../src/domains/extraction/infrastructure/prisma-extraction.repository";
import { ExtractionService } from "../../src/domains/extraction/services/extraction.service";
import { PrismaLeadRepository } from "../../src/domains/leads/infrastructure/prisma-lead.repository";
import { LeadsService } from "../../src/domains/leads/services/leads.service";
import type { ProjectsService } from "../../src/domains/projects/services/projects.service";
import { makeProvidersConfig } from "@test/helpers/providers-config";
import { truncateAllTables } from "@test/helpers/truncate";

const fixture = (name: string) => readFileSync(join(__dirname, "../fixtures/extraction", name), "utf8");

const projects = {
  get: async () => ({
    regions: [
      { code: "US", enabled: true, personalData: "full" },
      { code: "UK", enabled: false, personalData: "generic_inboxes_only" },
    ],
  }),
  getConfig: async () => ({ enterprise_watchlist: ["bigco.com"] }),
} as unknown as ProjectsService;

describe("Leads from extracted pages (integration)", () => {
  let prisma: PrismaService;
  let siteRepo: PrismaSiteRepository;
  let extraction: ExtractionService;
  let leads: LeadsService;
  let suppressions: SuppressionsService;
  const stored = new Map<string, string>();
  const storage = {
    enabled: true,
    getText: async (k: string) => stored.get(k)!,
  } as unknown as StorageService;

  async function crawled(
    domain: string,
    pages: [path: string, pageType: "home" | "contact" | "careers" | "locations", html: string][],
  ) {
    const site = await siteRepo.upsertFromHit({
      domain,
      projectSlug: "warehousejobs",
      hitId: crypto.randomUUID(),
      url: `https://${domain}/`,
    });
    for (const [path, pageType, html] of pages) {
      const key = `pages/${domain}${path}`;
      stored.set(key, html);
      await prisma.$transaction((tx) =>
        siteRepo.savePage(
          site.id,
          {
            url: `https://${domain}${path}`,
            pageType,
            httpStatus: 200,
            contentHash: `${key}:${html.length}`,
            bytes: html.length,
            title: null,
            rendered: false,
            storageKey: key,
            fetchedAt: new Date(),
          },
          tx,
        ),
      );
    }
    await extraction.extractSite(site.id);
    return site;
  }

  beforeAll(async () => {
    prisma = new PrismaService({ get: () => process.env.DATABASE_URL } as unknown as ConfigService<
      never,
      true
    >);
    await prisma.$connect();
    siteRepo = new PrismaSiteRepository(prisma);
    const tx = new TransactionRunner(prisma);
    const sites = new SitesService(siteRepo, makeProvidersConfig(), storage, {
      add: async () => undefined,
    } as unknown as Queue);
    extraction = new ExtractionService(
      new PrismaExtractionRepository(prisma),
      sites,
      storage,
      tx,
      new OutboxService(),
    );
    suppressions = new SuppressionsService(
      new PrismaSuppressionRepository(prisma),
      tx,
      new OutboxService(),
      new AuditService(prisma),
    );
    leads = new LeadsService(new PrismaLeadRepository(prisma), extraction, sites, projects, suppressions, tx);
  });
  beforeEach(async () => {
    await truncateAllTables(prisma);
    stored.clear();
  });
  afterAll(async () => prisma.$disconnect());

  it("builds a US company with people, points, locations and hiring signals, and rebuilding changes nothing", async () => {
    const site = await crawled("lonestarworkforce.com", [["/", "home", fixture("03-staffing-agency.html")]]);
    const id = (await leads.rebuildFromSite(site.id))!;
    const company = await leads.getCompany(id);
    expect(company).toMatchObject({
      name: "Lone Star Workforce",
      segment: "staffing_agency",
      country: "US",
      region: "US",
      personalData: "full",
      hasEmail: true,
      hasPhone: true,
      projects: ["warehousejobs"],
      city: "Dallas",
    });
    expect(company.contacts.map((c) => c.name)).toEqual(["Maria Gonzalez"]);
    expect(
      company.contactPoints.find((p) => p.value === "maria.gonzalez@lonestarworkforce.com")?.contactId,
    ).toBe(company.contacts[0].id);
    expect((await prisma.site.findUniqueOrThrow({ where: { id: site.id } })).companyId).toBe(id);

    const counts = async () =>
      Promise.all([
        prisma.company.count(),
        prisma.companyContactPoint.count(),
        prisma.contact.count(),
        prisma.companyLocation.count(),
      ]);
    const before = await counts();
    expect(await leads.rebuildFromSite(site.id)).toBe(id);
    expect(await counts()).toEqual(before);

    const list = await leads.listCompanies({ hasEmail: true, segment: "staffing_agency", q: "lone" });
    expect(list.data.map((c) => c.id)).toEqual([id]);
    expect((await leads.listCompanies({ hiring: true })).meta.total).toBe(0);
    expect((await leads.companyContacts(id)).data).toHaveLength(1);
    const contact = await leads.getContact(company.contacts[0].id);
    expect(contact).toMatchObject({
      source: "scrape",
      lawfulBasis: "legitimate_interest",
      consent: { marketingEmail: "none" },
      hasEmail: true,
    });
  });

  it("keeps generic inboxes only for a UK company", async () => {
    const html = fixture("06-uk-site.html").replace(
      "</body>",
      '<p>Jane: <a href="mailto:jane.doe@midlandsfulfilment.co.uk">email</a></p></body>',
    );
    const site = await crawled("midlandsfulfilment.co.uk", [["/contact", "contact", html]]);
    const company = await leads.getCompany((await leads.rebuildFromSite(site.id))!);
    expect(company).toMatchObject({
      country: "GB",
      region: "UK",
      personalData: "generic_inboxes_only",
      contacts: [],
    });
    expect(company.contactPoints.filter((p) => p.type === "email").map((p) => p.value)).toEqual([
      "enquiries@midlandsfulfilment.co.uk",
    ]);
  });

  it("removes what a re-crawl no longer shows, keeps hiring history and links the multi-page site", async () => {
    const site = await crawled("midwestcoldstorage.com", [
      ["/", "home", fixture("08-multi-location.html")],
      ["/careers", "careers", fixture("04-careers-jobposting.html")],
    ]);
    const id = (await leads.rebuildFromSite(site.id))!;
    let company = await leads.getCompany(id);
    expect(company.hiring).toBe(true);
    expect(company.hiringSignals).toHaveLength(4);
    expect(company.locations.filter((l) => l.isHq)).toHaveLength(1);

    // The careers page changes: no more jobs inbox, no more postings.
    stored.set("pages/midwestcoldstorage.com/careers", "<p>No openings right now.</p>");
    await prisma.page.updateMany({
      where: { url: "https://midwestcoldstorage.com/careers" },
      data: { contentHash: "changed" },
    });
    await extraction.extractSite(site.id, { force: false });
    company = await leads.getCompany((await leads.rebuildFromSite(site.id))!);
    expect(company.contactPoints.some((p) => p.value === "jobs@midwestcoldstorage.com")).toBe(false);
    expect(company.hiringSignals).toHaveLength(4);
  });

  it("suppresses existing points when an email or a domain is added to the list", async () => {
    const site = await crawled("gulfcoastlogistics.com", [
      ["/contact-us", "contact", fixture("01-contact-mailto-tel.html")],
    ]);
    const id = (await leads.rebuildFromSite(site.id))!;

    const s = await suppressions.create(
      { kind: "email", value: "Sales@GulfCoastLogistics.com", reason: "Asked to be removed" },
      "admin@example.com",
    );
    expect(await leads.applySuppression(s.kind, s.value)).toBe(1);
    await expect(
      suppressions.create({ kind: "email", value: "sales@gulfcoastlogistics.com", reason: "again" }, null),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      suppressions.create({ kind: "phone", value: "nope", reason: "x" }, null),
    ).rejects.toMatchObject({ status: 422 });
    expect((await prisma.outboxEvent.findMany({ where: { name: "SuppressionAdded" } })).length).toBe(1);

    // Rebuilding keeps the flag (the matcher sees the list too).
    await leads.rebuildFromSite(site.id);
    let company = await leads.getCompany(id);
    expect(company.contactPoints.find((p) => p.value === "sales@gulfcoastlogistics.com")?.suppressed).toBe(
      true,
    );

    await suppressions.create(
      { kind: "domain", value: "gulfcoastlogistics.com", reason: "Do not contact" },
      null,
    );
    await leads.applySuppression("domain", "gulfcoastlogistics.com");
    company = await leads.getCompany(id);
    expect(company).toMatchObject({ hasEmail: false, hasPhone: false });
    expect((await suppressions.list({ kind: "domain" })).meta.total).toBe(1);
  });

  it("returns null for sites with nothing extracted and 404s for unknown companies", async () => {
    const site = await siteRepo.upsertFromHit({
      domain: "empty.com",
      projectSlug: "warehousejobs",
      hitId: crypto.randomUUID(),
      url: "https://empty.com/",
    });
    expect(await leads.rebuildFromSite(site.id)).toBeNull();
    await expect(leads.getCompany(crypto.randomUUID())).rejects.toMatchObject({ status: 404 });
    await expect(leads.getContact(crypto.randomUUID())).rejects.toMatchObject({ status: 404 });
  });
});
