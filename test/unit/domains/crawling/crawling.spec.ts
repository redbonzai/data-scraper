import type { Queue } from "bullmq";
import { mock, type MockProxy } from "jest-mock-extended";
import type { OutboxService, TransactionRunner } from "@core/database";
import { NotFoundError } from "@core/error";
import type { FetchOutcome, PoliteFetchService, RobotsStatus } from "@core/fetch";
import type { StorageService } from "@core/storage";
import {
  NoopRenderer,
  RemoteBrowserRenderer,
  type PageRenderer,
} from "@domains/crawling/adapters/page-renderer";
import { SitesController } from "@domains/crawling/controllers/sites.controller";
import {
  canonicalUrl,
  classifyLink,
  needsRendering,
  parseHtml,
  selectPages,
} from "@domains/crawling/domain/pages";
import { pageStorageKey, shouldCrawl, type PageRecord, type Site } from "@domains/crawling/domain/site";
import { pageFetched, siteBlocked } from "@domains/crawling/events/crawling.events";
import type { SiteRepository } from "@domains/crawling/repositories/site.repository";
import { CrawlerService, RetryableCrawlError } from "@domains/crawling/services/crawler.service";
import { SiteCrawlsProcessor } from "@domains/crawling/services/site-crawls.processor";
import { SitesService } from "@domains/crawling/services/sites.service";
import { makeProvidersConfig } from "@test/helpers/providers-config";

jest.mock("playwright-core", () => {
  const page = {
    route: jest.fn(async (_p: string, fn: (r: unknown) => unknown) => {
      for (const type of ["image", "document"])
        fn({ request: () => ({ resourceType: () => type }), abort: jest.fn(), continue: jest.fn() });
    }),
    goto: jest.fn(async () => ({ status: () => 200 })),
    content: jest.fn(async () => "<html>rendered</html>"),
  };
  const context = { newPage: jest.fn(async () => page), close: jest.fn() };
  const browser = { newContext: jest.fn(async () => context), on: jest.fn() };
  return { chromium: { connectOverCDP: jest.fn(async () => browser) }, __page: page, __browser: browser };
});

const t0 = new Date("2026-12-13T12:00:00Z");
const site = (o: Partial<Site> = {}): Site => ({
  id: "s1",
  domain: "acme.com",
  status: "pending",
  robotsDecision: "unknown",
  crawlDelaySeconds: null,
  pagesFetched: 0,
  lastCrawledAt: null,
  blockedReason: null,
  lastError: null,
  companyId: null,
  projects: ["warehousejobs"],
  createdAt: t0,
  updatedAt: t0,
  ...o,
});
const pageRec = (o: Partial<PageRecord> = {}): PageRecord => ({
  id: "pg1",
  siteId: "s1",
  url: "https://acme.com/",
  pageType: "home",
  httpStatus: 200,
  contentHash: "h",
  bytes: 10,
  title: null,
  rendered: false,
  storageKey: "pages/h.html",
  fetchedAt: t0,
  ...o,
});

describe("page domain", () => {
  it("classifies links by path, then anchor text", () => {
    expect(classifyLink("https://a.com/", "")).toBe("home");
    expect(classifyLink("https://a.com/contact-us.html", "")).toBe("contact");
    expect(classifyLink("https://a.com/x/careers/", "")).toBe("careers");
    expect(classifyLink("https://a.com/page-12", "Meet our team")).toBe("team");
    expect(classifyLink("https://a.com/page-13", "Our locations")).toBe("locations");
    expect(classifyLink("https://a.com/blog", "Read more")).toBe("other");
    expect(classifyLink("https://a.com/%E0%A4%A", "")).toBe("other");
  });

  it("canonicalizes URLs", () => {
    expect(canonicalUrl("https://A.com/About/?utm_source=x&id=2#top")).toBe("https://a.com/About?id=2");
    expect(canonicalUrl("https://a.com/")).toBe("https://a.com/");
    expect(canonicalUrl("mailto:x@y.z")).toBeNull();
    expect(canonicalUrl("::")).toBeNull();
  });

  it("parses links, title and text; detects script-only pages", () => {
    const p = parseHtml(
      `<html><head><title> Acme  Co </title></head><body><a href="/about">About</a><a href="mailto:x@y.z">m</a>
       <a href="#top">t</a><a href="http://[bad">x</a><a href="/c" title="Contact page"></a><p>Hello</p></body></html>`,
      "https://acme.com/",
    );
    expect(p.title).toBe("Acme Co");
    expect(p.links).toEqual([
      { url: "https://acme.com/about", text: "About" },
      { url: "https://acme.com/c", text: "Contact page" },
    ]);
    expect(parseHtml("<p>no body tag</p>", "https://a.com/").textLength).toBeGreaterThan(0);
    expect(parseHtml("<p></p>", "https://a.com/").title).toBeNull();
    const spa = '<div id="root"></div><script></script>';
    expect(needsRendering(spa, parseHtml(spa, "https://a.com/"))).toBe(true);
    const js = "<p>Please enable JavaScript to view this site</p>";
    expect(needsRendering(js, parseHtml(js, "https://a.com/"))).toBe(true);
    const normal = `<p>${"Real content ".repeat(30)}</p><script></script><script></script>`;
    expect(needsRendering(normal, parseHtml(normal, "https://a.com/"))).toBe(false);
  });

  it("selects at most one page per type, same site only, best types first", () => {
    const links = [
      { url: "https://acme.com/", text: "Home" },
      { url: "https://www.acme.com/careers", text: "Jobs" },
      { url: "https://acme.com/jobs", text: "More jobs" },
      { url: "https://acme.com/contact", text: "Contact" },
      { url: "https://acme.com/team.pdf", text: "Team" },
      { url: "https://acme.com/login", text: "About login" },
      { url: "https://other.com/about", text: "About" },
      { url: "https://acme.com/about-us", text: "About" },
      { url: "mailto:a@b.c", text: "Contact" },
      { url: "https://acme.com/blog", text: "Blog" },
    ];
    expect(selectPages("https://acme.com/", links, 5)).toEqual([
      { url: "https://acme.com/contact", type: "contact" },
      { url: "https://acme.com/about-us", type: "about" },
      { url: "https://www.acme.com/careers", type: "careers" },
    ]);
    expect(selectPages("https://acme.com/", links, 1)).toHaveLength(1);
    expect(selectPages("https://acme.com/", links, -1)).toEqual([]);
  });

  it("decides recrawls and builds keys and events", () => {
    const day = 86_400_000;
    expect(shouldCrawl({ status: "pending", lastCrawledAt: null }, t0, 30)).toBe(true);
    expect(shouldCrawl({ status: "error", lastCrawledAt: t0 }, t0, 30)).toBe(true);
    expect(shouldCrawl({ status: "crawling", lastCrawledAt: null }, t0, 30)).toBe(false);
    expect(shouldCrawl({ status: "done", lastCrawledAt: new Date(t0.getTime() - 29 * day) }, t0, 30)).toBe(
      false,
    );
    expect(shouldCrawl({ status: "blocked", lastCrawledAt: new Date(t0.getTime() - 30 * day) }, t0, 30)).toBe(
      true,
    );
    expect(shouldCrawl({ status: "done", lastCrawledAt: null }, t0, 30)).toBe(true);
    expect(pageStorageKey("abcdef")).toBe("pages/ab/abcdef.html");
    expect(
      pageFetched(
        {
          pageId: "p",
          siteId: "s",
          domain: "d",
          url: "u",
          pageType: "home",
          contentHash: "h",
          storageKey: null,
          rendered: false,
        },
        t0,
      ).name,
    ).toBe("PageFetched");
    expect(siteBlocked({ siteId: "s", domain: "d", reason: "r" }, t0).aggregateId).toBe("s");
  });
});

describe("renderers", () => {
  it("noop renders nothing", async () => {
    const r = new NoopRenderer();
    expect(r.available).toBe(false);
    expect(await r.render()).toBeNull();
  });

  it("remote renderer loads the page without images and reuses the connection", async () => {
    const pw = jest.requireMock<{ chromium: { connectOverCDP: jest.Mock }; __page: { goto: jest.Mock } }>(
      "playwright-core",
    );
    const r = new RemoteBrowserRenderer("wss://browser.test?token=x");
    expect(await r.render("https://a.com/", "LeadEngineBot", 30000)).toEqual({
      html: "<html>rendered</html>",
      status: 200,
    });
    await r.render("https://a.com/b", "LeadEngineBot", 30000);
    expect(pw.chromium.connectOverCDP).toHaveBeenCalledTimes(1);
    pw.__page.goto.mockResolvedValueOnce(null);
    expect((await r.render("https://a.com/c", "ua", 1000))!.status).toBe(200);
    pw.__page.goto.mockRejectedValueOnce(new Error("timeout"));
    expect(await r.render("https://a.com/d", "ua", 1000)).toBeNull();
    pw.__page.goto.mockRejectedValueOnce("boom");
    expect(await r.render("https://a.com/e", "ua", 1000)).toBeNull();
    expect(pw.chromium.connectOverCDP).toHaveBeenCalledTimes(1); // page errors keep the connection
    pw.chromium.connectOverCDP.mockRejectedValueOnce(new Error("refused"));
    const fresh = new RemoteBrowserRenderer("wss://down.test");
    expect(await fresh.render("https://a.com/", "ua", 1000)).toBeNull();
    expect((await fresh.render("https://a.com/", "ua", 1000))!.html).toContain("rendered");
    const browser = jest.requireMock<{ __browser: { on: jest.Mock } }>("playwright-core").__browser;
    const onDisconnect = browser.on.mock.calls.at(-1)![1] as () => void;
    onDisconnect();
    await fresh.render("https://a.com/", "ua", 1000);
    expect(pw.chromium.connectOverCDP).toHaveBeenCalledTimes(4);
  });
});

describe("CrawlerService", () => {
  let repo: MockProxy<SiteRepository>;
  let fetcher: MockProxy<PoliteFetchService>;
  let storage: { enabled: boolean; exists: jest.Mock; put: jest.Mock };
  let outbox: MockProxy<OutboxService>;
  const tx = { run: <T>(fn: (t: unknown) => Promise<T>) => fn("TX") } as unknown as TransactionRunner;
  const okPage = (
    url: string,
    body = "<html><title>T</title><body><p>Hi</p></body></html>",
    contentType: string | null = "text/html",
  ): FetchOutcome => ({
    kind: "ok",
    url,
    finalUrl: url,
    status: 200,
    contentType,
    body,
    bytes: body.length,
  });
  const allowed: RobotsStatus = { decision: "allowed", crawlDelaySeconds: null, failure: null };

  function crawler(
    o: { renderer?: PageRenderer; render?: "auto" | "never" | "always"; storageOn?: boolean } = {},
  ) {
    repo = mock<SiteRepository>();
    fetcher = mock<PoliteFetchService>();
    outbox = mock<OutboxService>();
    storage = { enabled: o.storageOn ?? true, exists: jest.fn(async () => false), put: jest.fn() };
    repo.findById.mockResolvedValue(site());
    repo.savePage.mockImplementation(async (siteId, p) => pageRec({ ...p, siteId }));
    fetcher.robotsStatus.mockResolvedValue(allowed);
    const providers = makeProvidersConfig((c) => (c.crawler.render_js = o.render ?? "auto"));
    return new CrawlerService(
      repo,
      fetcher,
      storage as unknown as StorageService,
      providers,
      tx,
      outbox,
      o.renderer ?? new NoopRenderer(),
      () => t0,
    );
  }

  it("does nothing for unknown sites and refuses to crawl in production without a bot page", async () => {
    const c = crawler();
    repo.findById.mockResolvedValueOnce(null);
    await c.crawl("x");
    expect(repo.markCrawling).not.toHaveBeenCalled();
    const env = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    await c.crawl("s1");
    process.env.NODE_ENV = env;
    expect(repo.markError).toHaveBeenCalledWith("s1", expect.stringContaining("crawler.user_agent"), t0);
  });

  it("tries www and http when https does not answer, and reports DNS and network failures", async () => {
    let c = crawler();
    fetcher.robotsStatus
      .mockResolvedValueOnce({ decision: "unknown", crawlDelaySeconds: null, failure: "network" })
      .mockResolvedValueOnce(allowed);
    fetcher.get.mockResolvedValue(okPage("https://www.acme.com/"));
    await c.crawl("s1");
    expect(fetcher.get).toHaveBeenCalledWith("https://www.acme.com/");
    expect(repo.markDone).toHaveBeenCalledWith("s1", t0, null, expect.anything());

    c = crawler();
    fetcher.robotsStatus.mockResolvedValue({ decision: "unknown", crawlDelaySeconds: null, failure: "dns" });
    await c.crawl("s1");
    expect(repo.markError).toHaveBeenCalledWith("s1", "The domain does not resolve (no DNS record)", t0);

    c = crawler();
    fetcher.robotsStatus.mockResolvedValue({
      decision: "unknown",
      crawlDelaySeconds: null,
      failure: "network",
    });
    await expect(c.crawl("s1")).rejects.toBeInstanceOf(RetryableCrawlError);

    c = crawler();
    fetcher.robotsStatus.mockResolvedValue({
      decision: "unknown",
      crawlDelaySeconds: null,
      failure: "unsafe",
    });
    await c.crawl("s1");
    expect(repo.markBlocked).toHaveBeenCalledWith(
      "s1",
      "The domain resolves to a non-public address",
      t0,
      "TX",
    );
  });

  it("maps every home page outcome", async () => {
    const cases: [FetchOutcome, string, string][] = [
      [{ kind: "blocked_robots", url: "https://acme.com/" }, "markBlocked", "robots.txt disallows /"],
      [
        { kind: "blocked_unsafe", url: "u", reason: "non-public address 10.0.0.1" },
        "markBlocked",
        "Unsafe address: non-public address 10.0.0.1",
      ],
      [{ kind: "http_error", url: "u", status: 404 }, "markError", "Home page: HTTP 404"],
      [{ kind: "too_large", url: "u", bytes: 9e9 }, "markError", "Home page: larger than 5000000 bytes"],
    ];
    for (const [outcome, method, message] of cases) {
      const c = crawler();
      fetcher.get.mockResolvedValue(outcome);
      await c.crawl("s1");
      expect(repo[method as "markError"]).toHaveBeenCalledWith(
        "s1",
        message,
        t0,
        ...(method === "markBlocked" ? ["TX"] : []),
      );
    }
    let c = crawler();
    fetcher.get.mockResolvedValue({ kind: "http_error", url: "u", status: 503 });
    await expect(c.crawl("s1")).rejects.toThrow("HTTP 503");
    c = crawler();
    fetcher.get.mockResolvedValue({ kind: "network_error", url: "u", message: "ETIMEDOUT" });
    await expect(c.crawl("s1")).rejects.toBeInstanceOf(RetryableCrawlError);
    c = crawler();
    fetcher.get.mockResolvedValue(okPage("https://acme.com/", "x", null));
    await c.crawl("s1");
    expect(repo.markDone).toHaveBeenCalled();
  });

  it("stores pages once per hash, skips failing sub-pages and notes them", async () => {
    const c = crawler();
    const home =
      '<html><body><a href="/contact">Contact</a><a href="/about">About</a><a href="/careers">Careers</a></body></html>';
    fetcher.get.mockImplementation(async (url) => {
      if (url === "https://acme.com/") return okPage(url, home);
      if (url.endsWith("/contact")) return { kind: "network_error", url, message: "reset" };
      if (url.endsWith("/about")) return { kind: "blocked_robots", url };
      return okPage(url);
    });
    storage.exists.mockResolvedValueOnce(true).mockResolvedValue(false);
    await c.crawl("s1");
    expect(storage.put).toHaveBeenCalledTimes(1);
    expect(repo.savePage).toHaveBeenCalledTimes(2);
    // Two PageFetched, then SiteCrawled in the same transaction as marking the site done.
    expect(outbox.record).toHaveBeenCalledTimes(3);
    expect(outbox.record.mock.calls[2][1]).toMatchObject({
      name: "SiteCrawled",
      payload: { siteId: "s1", domain: "acme.com" },
    });
    expect(repo.markDone).toHaveBeenCalledWith(
      "s1",
      t0,
      "Skipped contact: https://acme.com/contact: reset; about: robots.txt disallows /about",
      expect.anything(),
    );

    const off = crawler({ storageOn: false });
    fetcher.get.mockResolvedValue(okPage("https://acme.com/"));
    await off.crawl("s1");
    expect(repo.savePage.mock.calls[0][1].storageKey).toBeNull();

    const boom = crawler();
    fetcher.get.mockImplementation(async (url) => {
      if (url === "https://acme.com/") return okPage(url, home);
      throw new Error("db down");
    });
    await expect(boom.crawl("s1")).rejects.toThrow("db down");
  });

  it("renders when needed, always, or never", async () => {
    const renderer = {
      available: true,
      render: jest.fn(async () => ({ html: "<p>rendered</p>", status: 201 })),
    };
    const spa = '<div id="app"></div><script></script>';
    let c = crawler({ renderer });
    fetcher.get.mockResolvedValue(okPage("https://acme.com/", spa));
    await c.crawl("s1");
    expect(repo.savePage.mock.calls[0][1]).toMatchObject({ rendered: true, httpStatus: 201 });
    c = crawler({ renderer, render: "always" });
    fetcher.get.mockResolvedValue(okPage("https://acme.com/"));
    await c.crawl("s1");
    expect(repo.savePage.mock.calls[0][1].rendered).toBe(true);
    c = crawler({ renderer, render: "never" });
    fetcher.get.mockResolvedValue(okPage("https://acme.com/", spa));
    await c.crawl("s1");
    expect(repo.savePage.mock.calls[0][1].rendered).toBe(false);
    renderer.render.mockResolvedValueOnce(null as never);
    c = crawler({ renderer });
    fetcher.get.mockResolvedValue(okPage("https://acme.com/", spa));
    await c.crawl("s1");
    expect(repo.savePage.mock.calls[0][1].rendered).toBe(false);
  });

  it("records final failures", async () => {
    const c = crawler();
    await c.recordFailure("s1", new RetryableCrawlError("HTTP 429"));
    await c.recordFailure("s1", "weird");
    expect(repo.markError).toHaveBeenCalledWith("s1", "HTTP 429", t0);
    expect(repo.markError).toHaveBeenCalledWith("s1", "weird", t0);
  });
});

describe("SitesService, processor and controller", () => {
  let repo: MockProxy<SiteRepository>;
  let queue: MockProxy<Queue>;
  let storage: { enabled: boolean; signedGetUrl: jest.Mock };

  function svc(storageOn = true) {
    repo = mock<SiteRepository>();
    queue = mock<Queue>();
    storage = { enabled: storageOn, signedGetUrl: jest.fn(async (k: string) => `https://r2.test/${k}?sig`) };
    return new SitesService(
      repo,
      makeProvidersConfig(),
      storage as unknown as StorageService,
      queue,
      () => t0,
    );
  }

  it("registers hits and queues crawls only when due", async () => {
    const s = svc();
    repo.upsertFromHit
      .mockResolvedValueOnce(site())
      .mockResolvedValueOnce(site({ status: "done", lastCrawledAt: t0 }));
    await s.registerFromHit({ domain: "acme.com", projectSlug: "wj", hitId: "h", url: "u" });
    await s.registerFromHit({ domain: "acme.com", projectSlug: "wj", hitId: "h2", url: "u" });
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      "crawl",
      { siteId: "s1" },
      expect.objectContaining({ jobId: "crawl-s1", attempts: 5 }),
    );
    repo.listIdsToResume.mockResolvedValueOnce(["a"]).mockResolvedValueOnce([]);
    expect(await s.resumeUnfinished()).toBe(1);
    expect(await s.resumeUnfinished()).toBe(0);
  });

  it("reads sites and pages, signing raw HTML links only for a single page", async () => {
    const s = svc();
    repo.list.mockResolvedValue({ rows: [site()], total: 1 });
    expect((await s.list({ q: "acme" })).meta.total).toBe(1);
    repo.findById.mockResolvedValueOnce(site()).mockResolvedValueOnce(null).mockResolvedValueOnce(site());
    expect((await s.get("s1")).domain).toBe("acme.com");
    await expect(s.get("x")).rejects.toBeInstanceOf(NotFoundError);
    repo.listPages.mockResolvedValue({ rows: [pageRec()], total: 1 });
    const pages = await s.pages("s1");
    expect(pages.data[0]).toMatchObject({ rawHtmlUrl: null });
    expect(pages.data[0]).not.toHaveProperty("storageKey");
    repo.findPage
      .mockResolvedValueOnce(pageRec())
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(pageRec({ storageKey: null }));
    expect((await s.page("pg1")).rawHtmlUrl).toBe("https://r2.test/pages/h.html?sig");
    await expect(s.page("x")).rejects.toBeInstanceOf(NotFoundError);
    expect((await s.page("pg1")).rawHtmlUrl).toBeNull();
    const off = svc(false);
    repo.findPage.mockResolvedValueOnce(pageRec());
    expect((await off.page("pg1")).rawHtmlUrl).toBeNull();
  });

  it("processor retries transient failures, records the last one, handles hits and sets concurrency", async () => {
    const crawler = mock<CrawlerService>();
    const sites = mock<SitesService>();
    const p = new SiteCrawlsProcessor(crawler, sites, makeProvidersConfig());
    Object.defineProperty(p, "worker", { value: { concurrency: 1 } });
    await p.onApplicationBootstrap();
    expect((p as unknown as { worker: { concurrency: number } }).worker.concurrency).toBe(4);
    expect(sites.resumeUnfinished).toHaveBeenCalled();
    const job = (attemptsMade: number, attempts?: number) =>
      ({ data: { siteId: "s1" }, attemptsMade, opts: { attempts } }) as never;
    await p.process(job(0, 5));
    crawler.crawl.mockRejectedValue(new RetryableCrawlError("HTTP 429"));
    await expect(p.process(job(0, 5))).rejects.toBeInstanceOf(RetryableCrawlError);
    await p.process(job(4, 5));
    await p.process(job(0));
    crawler.crawl.mockRejectedValue(new Error("bug"));
    await p.process(job(0, 5));
    expect(crawler.recordFailure).toHaveBeenCalledTimes(3);
    await p.onHitAccepted({
      payload: { domain: "acme.com", projectSlug: "wj", hitId: "h", url: "u" },
    } as never);
    expect(sites.registerFromHit).toHaveBeenCalledWith({
      domain: "acme.com",
      projectSlug: "wj",
      hitId: "h",
      url: "u",
    });
  });

  it("controller delegates", async () => {
    const sites = mock<SitesService>();
    const c = new SitesController(sites);
    await c.list({ q: "a", status: "done", page: 2, pageSize: 5 });
    expect(sites.list).toHaveBeenCalledWith({ q: "a", status: "done" }, 2, 5);
    await c.get("s1");
    await c.pages("s1", { page: 1 });
    await c.page("p1");
    expect(sites.pages).toHaveBeenCalledWith("s1", 1, undefined);
    expect(sites.page).toHaveBeenCalledWith("p1");
  });
});
