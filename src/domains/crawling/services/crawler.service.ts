import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { createHash } from "node:crypto";
import { ProvidersConfigService } from "@core/config";
import { OutboxService, TransactionRunner } from "@core/database";
import { PoliteFetchService, type FetchOutcome } from "@core/fetch";
import { StorageService } from "@core/storage";
import type { PageRenderer } from "../adapters/page-renderer.js";
import { CRAWLING_CLOCK, PAGE_RENDERER, SITE_REPOSITORY } from "../crawling.tokens.js";
import { KEY_PATHS, needsRendering, parseHtml, selectPages, type PageType } from "../domain/pages.js";
import { pageStorageKey, type Site } from "../domain/site.js";
import { pageFetched, siteBlocked, siteCrawled } from "../events/crawling.events.js";
import { SiteRepository } from "../repositories/site.repository.js";

/** A failure worth retrying later with backoff (rate limiting, server overload, timeouts). */
export class RetryableCrawlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetryableCrawlError";
  }
}

type Fetched = { kind: "ok"; finalUrl: string; status: number; html: string; rendered: boolean };

const RETRY_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Crawls one site politely (Decision 0005): reads robots.txt first and stops if the site is disallowed, fetches
 * the home page and the best contact/about/careers/team/locations pages, stores raw HTML in object storage by
 * content hash, and records each page with a PageFetched event for extraction (Phase 4).
 */
@Injectable()
export class CrawlerService {
  private readonly logger = new Logger(CrawlerService.name);

  constructor(
    @Inject(SITE_REPOSITORY) private readonly sites: SiteRepository,
    private readonly fetcher: PoliteFetchService,
    private readonly storage: StorageService,
    private readonly providers: ProvidersConfigService,
    private readonly tx: TransactionRunner,
    private readonly outbox: OutboxService,
    @Inject(PAGE_RENDERER) private readonly renderer: PageRenderer,
    @Optional() @Inject(CRAWLING_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  private get cfg() {
    return this.providers.config.crawler;
  }

  /** Throws RetryableCrawlError for transient failures; records everything else on the site. */
  async crawl(siteId: string): Promise<void> {
    const site = await this.sites.findById(siteId);
    if (!site) return;
    if (process.env.NODE_ENV === "production" && this.cfg.user_agent.includes(".invalid"))
      return this.sites.markError(
        siteId,
        "Crawler identity not set: replace the URL in crawler.user_agent (config/providers.yaml) with your public bot page",
        this.now(),
      );
    await this.sites.markCrawling(siteId);

    // 1. robots.txt decides whether we may crawl at all (try https, then www., then http).
    const candidates = [`https://${site.domain}/`, `https://www.${site.domain}/`, `http://${site.domain}/`];
    let home: string | null = null;
    let lastFailure: string | null = null;
    for (const c of candidates) {
      const robots = await this.fetcher.robotsStatus(c, KEY_PATHS);
      if (robots.failure === "dns" || robots.failure === "network") {
        lastFailure = robots.failure;
        continue;
      }
      await this.sites.setRobots(siteId, robots.decision, robots.crawlDelaySeconds);
      if (robots.failure === "unsafe") return this.block(site, "The domain resolves to a non-public address");
      if (robots.decision === "disallowed") return this.block(site, "robots.txt disallows crawling the site");
      if (robots.decision === "unknown")
        return this.block(
          site,
          "robots.txt returned a server error, which means do not crawl for now (RFC 9309)",
        );
      home = c;
      break;
    }
    if (!home) {
      if (lastFailure === "dns")
        return this.sites.markError(siteId, "The domain does not resolve (no DNS record)", this.now());
      throw new RetryableCrawlError("The site did not respond");
    }

    // 2. Home page.
    const first = await this.fetchPage(home);
    if (first.kind === "blocked") return this.block(site, first.reason);
    if (first.kind === "error") return this.sites.markError(siteId, `Home page: ${first.reason}`, this.now());
    await this.store(site, first, "home");

    // 3. Key pages linked from the home page.
    const parsed = parseHtml(first.html, first.finalUrl);
    const targets = selectPages(first.finalUrl, parsed.links, this.cfg.max_pages_per_site - 1);
    const skipped: string[] = [];
    for (const t of targets) {
      let page: Awaited<ReturnType<CrawlerService["fetchPage"]>>;
      try {
        page = await this.fetchPage(t.url);
      } catch (err) {
        if (!(err instanceof RetryableCrawlError)) throw err;
        skipped.push(`${t.type}: ${err.message}`);
        continue;
      }
      if (page.kind !== "ok") {
        skipped.push(`${t.type}: ${page.reason}`);
        continue;
      }
      await this.store(site, page, t.type);
    }
    const at = this.now();
    await this.tx.run(async (tx) => {
      const pagesFetched = await this.sites.markDone(
        siteId,
        at,
        skipped.length ? `Skipped ${skipped.join("; ")}` : null,
        tx,
      );
      await this.outbox.record(tx, siteCrawled({ siteId, domain: site.domain, pagesFetched }, at));
    });
  }

  /** Final failure after retries (or an unexpected error): the site keeps the message for the admin. */
  async recordFailure(siteId: string, err: unknown): Promise<void> {
    const message = err instanceof Error ? err.message : String(err);
    if (!(err instanceof RetryableCrawlError)) this.logger.error(`Crawl of ${siteId} failed: ${message}`);
    await this.sites.markError(siteId, message, this.now());
  }

  private async fetchPage(
    url: string,
  ): Promise<Fetched | { kind: "blocked"; reason: string } | { kind: "error"; reason: string }> {
    const out: FetchOutcome = await this.fetcher.get(url);
    switch (out.kind) {
      case "blocked_robots":
        return { kind: "blocked", reason: `robots.txt disallows ${new URL(url).pathname}` };
      case "blocked_unsafe":
        return { kind: "blocked", reason: `Unsafe address: ${out.reason}` };
      case "network_error":
        throw new RetryableCrawlError(`${url}: ${out.message}`);
      case "http_error":
        if (RETRY_STATUSES.has(out.status)) throw new RetryableCrawlError(`${url}: HTTP ${out.status}`);
        return { kind: "error", reason: `HTTP ${out.status}` };
      case "too_large":
        return { kind: "error", reason: `larger than ${this.cfg.max_response_bytes} bytes` };
      case "ok": {
        if (out.contentType && !/html|xml/i.test(out.contentType))
          return { kind: "error", reason: `not an HTML page (${out.contentType.split(";")[0]})` };
        const fetched: Fetched = {
          kind: "ok",
          finalUrl: out.finalUrl,
          status: out.status,
          html: out.body,
          rendered: false,
        };
        return this.maybeRender(fetched);
      }
    }
  }

  private async maybeRender(page: Fetched): Promise<Fetched> {
    const mode = this.cfg.render_js;
    if (mode === "never" || !this.renderer.available) return page;
    if (mode === "auto" && !needsRendering(page.html, parseHtml(page.html, page.finalUrl))) return page;
    const rendered = await this.renderer.render(page.finalUrl, this.cfg.user_agent, this.cfg.page_timeout_ms);
    return rendered ? { ...page, html: rendered.html, status: rendered.status, rendered: true } : page;
  }

  private async store(site: Site, page: Fetched, type: PageType): Promise<void> {
    const contentHash = createHash("sha256").update(page.html).digest("hex");
    let storageKey: string | null = null;
    if (this.storage.enabled) {
      storageKey = pageStorageKey(contentHash);
      if (!(await this.storage.exists(storageKey)))
        await this.storage.put(storageKey, page.html, "text/html; charset=utf-8");
    }
    const at = this.now();
    const title = parseHtml(page.html, page.finalUrl).title;
    await this.tx.run(async (tx) => {
      const saved = await this.sites.savePage(
        site.id,
        {
          url: page.finalUrl,
          pageType: type,
          httpStatus: page.status,
          contentHash,
          bytes: Buffer.byteLength(page.html),
          title,
          rendered: page.rendered,
          storageKey,
          fetchedAt: at,
        },
        tx,
      );
      await this.outbox.record(
        tx,
        pageFetched(
          {
            pageId: saved.id,
            siteId: site.id,
            domain: site.domain,
            url: saved.url,
            pageType: type,
            contentHash,
            storageKey,
            rendered: page.rendered,
          },
          at,
        ),
      );
    });
  }

  private async block(site: Site, reason: string): Promise<void> {
    const at = this.now();
    await this.tx.run(async (tx) => {
      await this.sites.markBlocked(site.id, reason, at, tx);
      await this.outbox.record(tx, siteBlocked({ siteId: site.id, domain: site.domain, reason }, at));
    });
    this.logger.log(`${site.domain} blocked: ${reason}`);
  }
}
