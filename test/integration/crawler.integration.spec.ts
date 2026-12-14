import type { ConfigService } from "@nestjs/config";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { OutboxService, PrismaService, TransactionRunner } from "@core/database";
import { HostScheduler, PoliteFetchService, type FetchTransport } from "@core/fetch";
import type { StorageService } from "@core/storage";
import type { PageRenderer } from "../../src/domains/crawling/adapters/page-renderer";
import { PrismaSiteRepository } from "../../src/domains/crawling/infrastructure/prisma-site.repository";
import { CrawlerService, RetryableCrawlError } from "../../src/domains/crawling/services/crawler.service";
import { SiteCrawlsProcessor } from "../../src/domains/crawling/services/site-crawls.processor";
import type { SitesService } from "../../src/domains/crawling/services/sites.service";
import { makeProvidersConfig } from "@test/helpers/providers-config";
import { truncateAllTables } from "@test/helpers/truncate";

type Route = { status: number; body?: string; headers?: Record<string, string> };
type SiteDef = Record<string, Route | ((n: number) => Route)>;

const html = (body: string, title = "Test site") =>
  `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;

/** Every "site" lives on one local server; the real host travels in a header. */
const SITES: Record<string, SiteDef> = {
  "acme-logistics.com": {
    "/robots.txt": { status: 200, body: "User-agent: *\nAllow: /\nCrawl-delay: 5" },
    "/": {
      status: 200,
      body: html(
        `<h1>Acme Logistics</h1><p>Warehouse and distribution services across Texas.</p>
         <a href="/contact-us">Contact us</a> <a href="/about/">About</a> <a href="/careers?utm_source=x">Join our team</a>
         <a href="/team">Leadership</a> <a href="/blog/post-1">Blog</a> <a href="/login">Login</a>
         <a href="/brochure.pdf">Brochure</a> <a href="https://facebook.com/acme">Facebook</a>
         <a href="mailto:info@acme-logistics.com">Email</a>`,
        "Acme Logistics | Home",
      ),
    },
    "/contact-us": { status: 200, body: html("<p>Call (713) 555-0100</p>", "Contact Acme") },
    "/about": { status: 200, body: html("<p>Family owned since 1988.</p>") },
    "/careers": { status: 200, body: html("<p>Forklift operators wanted.</p>") },
    "/team": { status: 404, body: "not found" },
  },
  "blocked.com": {
    "/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /" },
    "/": { status: 200, body: html("secret") },
  },
  "partial.com": {
    "/robots.txt": { status: 200, body: "User-agent: *\nDisallow: /contact" },
    "/": {
      status: 200,
      body: html('<p>Partial</p><a href="/contact">Contact</a><a href="/about-us">About us</a>'),
    },
    "/contact": { status: 200, body: html("must not be fetched") },
    "/about-us": { status: 200, body: html("<p>About</p>") },
  },
  "redirect-robots.com": {
    "/robots.txt": { status: 301, headers: { location: "/real-robots.txt" } },
    "/real-robots.txt": { status: 200, body: "User-agent: *\nDisallow: /" },
    "/": { status: 200, body: html("secret") },
  },
  "robots-down.com": { "/robots.txt": { status: 503, body: "busy" }, "/": { status: 200, body: html("x") } },
  "flaky.com": {
    "/robots.txt": { status: 404 },
    "/": (n) =>
      n === 1
        ? { status: 429, headers: { "retry-after": "60" } }
        : { status: 200, body: html("<p>Back</p>") },
  },
  "spa.com": {
    "/robots.txt": { status: 404 },
    "/": {
      status: 200,
      body: '<html><body><div id="root"></div><script src="/a.js"></script><script src="/b.js"></script></body></html>',
    },
  },
  "pdf.com": {
    "/robots.txt": { status: 404 },
    "/": { status: 200, body: "%PDF", headers: { "content-type": "application/pdf" } },
  },
};

describe("Crawler against a local web server (integration)", () => {
  let server: Server;
  let port: number;
  let prisma: PrismaService;
  let repo: PrismaSiteRepository;
  const hits = new Map<string, number>();
  const stored = new Map<string, string>();
  const rendered: string[] = [];

  const storage = {
    enabled: true,
    exists: async (k: string) => stored.has(k),
    put: async (k: string, body: string) => void stored.set(k, body),
  } as unknown as StorageService;

  const renderer: PageRenderer = {
    available: true,
    render: async (url) => {
      rendered.push(url);
      return { html: html("<p>Rendered content from JavaScript</p>"), status: 200 };
    },
  };

  const providers = makeProvidersConfig((c) => {
    c.crawler.min_delay_ms = 500;
  });

  function crawler(): CrawlerService {
    const transport: FetchTransport = {
      now: () => Date.now(),
      lookup: async (host) => {
        if (host.endsWith("nowhere.com")) throw new Error("ENOTFOUND");
        return [{ address: "93.184.216.34" }];
      },
      fetch: (url, init) => {
        const u = new URL(url);
        return fetch(`http://127.0.0.1:${port}${u.pathname}${u.search}`, {
          ...init,
          headers: {
            ...(init.headers as Record<string, string>),
            "x-site": u.hostname.replace(/^www\./, ""),
          },
        });
      },
    };
    const fetcher = new PoliteFetchService(
      providers,
      transport,
      new HostScheduler(1, Date.now, async () => undefined),
    );
    return new CrawlerService(
      repo,
      fetcher,
      storage,
      providers,
      new TransactionRunner(prisma),
      new OutboxService(),
      renderer,
    );
  }

  const siteFor = async (domain: string) =>
    repo.upsertFromHit({
      domain,
      projectSlug: "warehousejobs",
      hitId: crypto.randomUUID(),
      url: `https://${domain}/`,
    });

  beforeAll(async () => {
    server = createServer((req, res) => {
      const site = SITES[String(req.headers["x-site"])];
      const path = (req.url ?? "/").split("?")[0];
      const key = `${String(req.headers["x-site"])}${path}`;
      hits.set(key, (hits.get(key) ?? 0) + 1);
      const def = site?.[path];
      const route = typeof def === "function" ? def(hits.get(key)!) : (def ?? { status: 404, body: "nope" });
      res.writeHead(route.status, { "content-type": "text/html; charset=utf-8", ...route.headers });
      res.end(route.body ?? "");
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
    prisma = new PrismaService({ get: () => process.env.DATABASE_URL } as unknown as ConfigService<
      never,
      true
    >);
    await prisma.$connect();
    repo = new PrismaSiteRepository(prisma);
  });
  beforeEach(async () => {
    await truncateAllTables(prisma);
    hits.clear();
    stored.clear();
    rendered.length = 0;
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await new Promise((r) => server.close(r));
  });

  it("fetches the home page and the key pages it links to, stores HTML by hash and emits PageFetched", async () => {
    const site = await siteFor("acme-logistics.com");
    await crawler().crawl(site.id);
    const after = (await repo.findById(site.id))!;
    expect(after).toMatchObject({
      status: "done",
      robotsDecision: "allowed",
      crawlDelaySeconds: 5,
      pagesFetched: 4,
    });
    expect(after.lastError).toBe("Skipped team: HTTP 404");
    const pages = (await repo.listPages(site.id, 0, 10)).rows;
    expect(pages.map((p) => [p.pageType, new URL(p.url).pathname]).sort()).toEqual([
      ["about", "/about"],
      ["careers", "/careers"],
      ["contact", "/contact-us"],
      ["home", "/"],
    ]);
    expect(pages.find((p) => p.pageType === "home")!.title).toBe("Acme Logistics | Home");
    for (const p of pages) expect(stored.get(p.storageKey!)).toBeDefined();
    expect(await prisma.outboxEvent.count({ where: { name: "PageFetched" } })).toBe(4);
    // Never fetched: blog, login, the PDF or other sites.
    expect([...hits.keys()].some((k) => /blog|login|pdf/.test(k))).toBe(false);
  });

  it("re-crawling updates pages in place and does not upload identical HTML again", async () => {
    const site = await siteFor("acme-logistics.com");
    await crawler().crawl(site.id);
    const keys = stored.size;
    await crawler().crawl(site.id);
    expect((await repo.listPages(site.id, 0, 10)).total).toBe(4);
    expect(stored.size).toBe(keys);
  });

  it("stops at robots.txt: blocked sites are never fetched and emit SiteBlocked", async () => {
    const site = await siteFor("blocked.com");
    await crawler().crawl(site.id);
    expect(await repo.findById(site.id)).toMatchObject({
      status: "blocked",
      robotsDecision: "disallowed",
      blockedReason: "robots.txt disallows crawling the site",
      pagesFetched: 0,
    });
    expect(hits.get("blocked.com/")).toBeUndefined();
    expect(await prisma.outboxEvent.count({ where: { name: "SiteBlocked" } })).toBe(1);
  });

  it("follows a robots.txt redirect before deciding", async () => {
    const site = await siteFor("redirect-robots.com");
    await crawler().crawl(site.id);
    expect((await repo.findById(site.id))!.status).toBe("blocked");
    expect(hits.get("redirect-robots.com/real-robots.txt")).toBe(1);
    expect(hits.get("redirect-robots.com/")).toBeUndefined();
  });

  it("skips disallowed key pages but crawls the rest (partially disallowed)", async () => {
    const site = await siteFor("partial.com");
    await crawler().crawl(site.id);
    const after = (await repo.findById(site.id))!;
    expect(after).toMatchObject({ status: "done", robotsDecision: "partially_disallowed", pagesFetched: 2 });
    expect(after.lastError).toContain("robots.txt disallows /contact");
    expect(hits.get("partial.com/contact")).toBeUndefined();
  });

  it("treats a robots.txt server error as do-not-crawl", async () => {
    const site = await siteFor("robots-down.com");
    await crawler().crawl(site.id);
    expect(await repo.findById(site.id)).toMatchObject({ status: "blocked", robotsDecision: "unknown" });
    expect(hits.get("robots-down.com/")).toBeUndefined();
  });

  it("backs off on 429: the job retries and the next attempt succeeds", async () => {
    const site = await siteFor("flaky.com");
    const c = crawler();
    await expect(c.crawl(site.id)).rejects.toBeInstanceOf(RetryableCrawlError);
    expect((await repo.findById(site.id))!.status).toBe("crawling");
    await c.crawl(site.id);
    expect(await repo.findById(site.id)).toMatchObject({
      status: "done",
      pagesFetched: 1,
      robotsDecision: "allowed",
    });
  });

  it("records the error after the last retry", async () => {
    const site = await siteFor("flaky.com");
    const c = crawler();
    const processor = new SiteCrawlsProcessor(c, {} as SitesService, providers);
    const job = (attemptsMade: number) =>
      ({ data: { siteId: site.id }, attemptsMade, opts: { attempts: 2 } }) as never;
    await expect(processor.process(job(0))).rejects.toBeInstanceOf(RetryableCrawlError);
    hits.set("flaky.com/", 0); // the next request is the "first" again → 429
    await processor.process(job(1));
    expect(await repo.findById(site.id)).toMatchObject({ status: "error" });
    expect((await repo.findById(site.id))!.lastError).toContain("HTTP 429");
  });

  it("renders script-only pages with the headless browser when one is configured", async () => {
    const site = await siteFor("spa.com");
    await crawler().crawl(site.id);
    const [page] = (await repo.listPages(site.id, 0, 10)).rows;
    expect(page).toMatchObject({ pageType: "home", rendered: true });
    expect(stored.get(page.storageKey!)).toContain("Rendered content");
    expect(rendered).toEqual(["https://spa.com/"]);
  });

  it("reports domains that don't resolve and non-HTML home pages as errors", async () => {
    const gone = await siteFor("nowhere.com");
    await crawler().crawl(gone.id);
    expect(await repo.findById(gone.id)).toMatchObject({
      status: "error",
      lastError: "The domain does not resolve (no DNS record)",
    });
    const pdf = await siteFor("pdf.com");
    await crawler().crawl(pdf.id);
    expect((await repo.findById(pdf.id))!.lastError).toBe("Home page: not an HTML page (application/pdf)");
  });
});
