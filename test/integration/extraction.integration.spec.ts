import type { ConfigService } from "@nestjs/config";
import type { Queue } from "bullmq";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OutboxService, PrismaService, TransactionRunner } from "@core/database";
import type { StorageService } from "@core/storage";
import { PrismaSiteRepository } from "../../src/domains/crawling/infrastructure/prisma-site.repository";
import { SitesService } from "../../src/domains/crawling/services/sites.service";
import { PrismaExtractionRepository } from "../../src/domains/extraction/infrastructure/prisma-extraction.repository";
import { ExtractionService } from "../../src/domains/extraction/services/extraction.service";
import { makeProvidersConfig } from "@test/helpers/providers-config";
import { truncateAllTables } from "@test/helpers/truncate";

const fixture = (name: string) => readFileSync(join(__dirname, "../fixtures/extraction", name), "utf8");

describe("Extraction from stored pages (integration)", () => {
  let prisma: PrismaService;
  let siteRepo: PrismaSiteRepository;
  let service: ExtractionService;
  const stored = new Map<string, string>();
  const storage = {
    enabled: true,
    getText: async (k: string) => {
      const v = stored.get(k);
      if (v === undefined) throw new Error(`NoSuchKey: ${k}`);
      return v;
    },
  } as unknown as StorageService;

  async function sitePage(
    domain: string,
    path: string,
    html: string | null,
    pageType: "home" | "contact" = "home",
  ) {
    const site = await siteRepo.upsertFromHit({
      domain,
      projectSlug: "warehousejobs",
      hitId: crypto.randomUUID(),
      url: `https://${domain}/`,
    });
    const key = html === null ? null : `pages/${domain}${path}.html`;
    if (key && html) stored.set(key, html);
    const page = await prisma.$transaction((tx) =>
      siteRepo.savePage(
        site.id,
        {
          url: `https://${domain}${path}`,
          pageType,
          httpStatus: 200,
          contentHash: `h-${domain}${path}`,
          bytes: 10,
          title: null,
          rendered: false,
          storageKey: key,
          fetchedAt: new Date(),
        },
        tx,
      ),
    );
    return { site, page };
  }
  const input = (
    site: { id: string; domain: string },
    page: {
      id: string;
      url: string;
      pageType: "home" | "contact" | "about" | "careers" | "team" | "locations" | "other";
      contentHash: string;
      storageKey: string | null;
    },
  ) => ({
    pageId: page.id,
    siteId: site.id,
    domain: site.domain,
    url: page.url,
    pageType: page.pageType,
    contentHash: page.contentHash,
    storageKey: page.storageKey,
  });

  beforeAll(async () => {
    prisma = new PrismaService({ get: () => process.env.DATABASE_URL } as unknown as ConfigService<
      never,
      true
    >);
    await prisma.$connect();
    siteRepo = new PrismaSiteRepository(prisma);
    const sites = new SitesService(siteRepo, makeProvidersConfig(), storage, {
      add: async () => undefined,
    } as unknown as Queue);
    service = new ExtractionService(
      new PrismaExtractionRepository(prisma),
      sites,
      storage,
      new TransactionRunner(prisma),
      new OutboxService(),
      () => new Date("2026-12-14T12:00:00Z"),
    );
  });
  beforeEach(async () => {
    await truncateAllTables(prisma);
    stored.clear();
  });
  afterAll(async () => prisma.$disconnect());

  it("stores findings with evidence and emits FindingsExtracted once per change", async () => {
    const { site, page } = await sitePage(
      "gulfcoastlogistics.com",
      "/contact-us",
      fixture("01-contact-mailto-tel.html"),
      "contact",
    );
    const first = await service.extractPage(input(site, page));
    expect(first).toMatchObject({ status: "done", method: "rules", extractorVersion: "rules-1" });
    expect(first.findings.map((f) => f.value)).toEqual(
      expect.arrayContaining(["sales@gulfcoastlogistics.com", "+17135550142"]),
    );

    // Same content, same version: nothing new.
    await service.extractPage(input(site, page));
    // Forced: replaced in place, new event.
    await service.extractPage(input(site, page), { force: true });

    expect(await prisma.pageExtraction.count()).toBe(1);
    const events = await prisma.outboxEvent.findMany({ where: { name: "FindingsExtracted" } });
    expect(events).toHaveLength(2);
    expect(events[0].payload).toMatchObject({
      siteId: site.id,
      pageId: page.id,
      status: "done",
      findingCount: first.findingCount,
    });
  });

  it("records skipped pages (no stored HTML) and failed reads", async () => {
    const a = await sitePage("nostorage.com", "/", null);
    expect(await service.extractPage(input(a.site, a.page))).toMatchObject({
      status: "skipped",
      findingCount: 0,
    });

    const b = await sitePage("gone.com", "/", "");
    const failed = await service.extractPage(input(b.site, { ...b.page, storageKey: "pages/missing.html" }));
    expect(failed).toMatchObject({ status: "failed", reason: expect.stringContaining("NoSuchKey") });
    // A failed page is retried next time even though its content did not change.
    stored.set("pages/missing.html", fixture("07-noise-only.html"));
    expect(
      await service.extractPage(input(b.site, { ...b.page, storageKey: "pages/missing.html" })),
    ).toMatchObject({ status: "done" });
  });

  it("re-extracts a site and merges findings across its pages", async () => {
    const { site } = await sitePage("phoenixpallet.com", "/", fixture("02-jsonld-localbusiness.html"));
    const page2 = await prisma.$transaction((tx) =>
      siteRepo.savePage(
        site.id,
        {
          url: "https://phoenixpallet.com/contact",
          pageType: "contact",
          httpStatus: 200,
          contentHash: "h2",
          bytes: 1,
          title: null,
          rendered: false,
          storageKey: "pages/p2.html",
          fetchedAt: new Date(),
        },
        tx,
      ),
    );
    stored.set(
      "pages/p2.html",
      '<p>Call 602-555-0177 or email <a href="mailto:info@phoenixpallet.com">us</a></p>',
    );

    const before = await service.siteFindings(site.id);
    expect(before.pages.map((p) => p.status)).toEqual(["pending", "pending"]);

    const result = await service.extractSite(site.id);
    expect(result.pages.every((p) => p.status === "done")).toBe(true);
    const phone = result.findings.find((f) => f.value === "+16025550177")!;
    expect(phone.sources.map((s) => s.pageId).sort()).toEqual([page2.id, result.pages[0].pageId].sort());
    expect(phone.confidence).toBe(0.95);
    expect(result.findings[0].kind).toBe("company_name");
  });
});
