import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type { Queue } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import type { Tx } from "@core/database";
import { NotFoundError } from "@core/error";
import { StorageService } from "@core/storage";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import { CRAWLING_CLOCK, SITE_CRAWLS_QUEUE, SITE_REPOSITORY } from "../crawling.tokens.js";
import { shouldCrawl, type PageRecord, type Site } from "../domain/site.js";
import { SiteRepository, type SiteFilter } from "../repositories/site.repository.js";

export const CRAWL_JOB = "crawl";
export type CrawlJobData = { siteId: string };

export interface PageView extends Omit<PageRecord, "storageKey"> {
  /** Short-lived signed link to the stored HTML; null when object storage is off. */
  rawHtmlUrl: string | null;
}

@Injectable()
export class SitesService {
  private readonly logger = new Logger(SitesService.name);

  constructor(
    @Inject(SITE_REPOSITORY) private readonly sites: SiteRepository,
    private readonly providers: ProvidersConfigService,
    private readonly storage: StorageService,
    @InjectQueue(SITE_CRAWLS_QUEUE) private readonly queue: Queue,
    @Optional() @Inject(CRAWLING_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /** An accepted search hit: remember the site and crawl it unless it was crawled recently. */
  async registerFromHit(input: {
    domain: string;
    projectSlug: string;
    hitId: string;
    url: string;
  }): Promise<Site> {
    const site = await this.sites.upsertFromHit(input);
    if (shouldCrawl(site, this.now(), this.providers.config.crawler.recrawl_after_days))
      await this.enqueue(site.id);
    return site;
  }

  async enqueue(siteId: string): Promise<void> {
    const c = this.providers.config.crawler;
    await this.queue.add(CRAWL_JOB, { siteId } satisfies CrawlJobData, {
      jobId: `crawl-${siteId}`,
      attempts: c.max_retries + 1,
      backoff: { type: "exponential", delay: c.backoff_base_ms },
      removeOnComplete: true,
      removeOnFail: true,
    });
  }

  /** Worker start: crawls that were pending or interrupted are queued again. */
  async resumeUnfinished(): Promise<number> {
    const ids = await this.sites.listIdsToResume();
    for (const id of ids) await this.enqueue(id);
    if (ids.length) this.logger.log(`Re-queued ${ids.length} site crawl(s)`);
    return ids.length;
  }

  async list(filter: SiteFilter, page?: number, pageSize?: number): Promise<PaginatedResult<Site>> {
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.sites.list(filter, pg.skip, pg.take);
    return paginate(rows, total, pg);
  }

  async get(id: string): Promise<Site> {
    const site = await this.sites.findById(id);
    if (!site) throw new NotFoundError("Site", id);
    return site;
  }

  /** The site with this registrable domain, or null when it was never registered. */
  findByDomain(domain: string): Promise<Site | null> {
    return this.sites.findByDomain(domain);
  }

  /** Sites of the project whose last crawl finished (for contexts that re-read them, e.g. jobs). */
  crawledIds(projectSlug: string, limit: number): Promise<string[]> {
    return this.sites.crawledIds(projectSlug, limit);
  }

  async pages(siteId: string, page?: number, pageSize?: number): Promise<PaginatedResult<PageView>> {
    await this.get(siteId);
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.sites.listPages(siteId, pg.skip, pg.take);
    return paginate(
      rows.map((p) => this.pageView(p, null)),
      total,
      pg,
    );
  }

  async page(id: string): Promise<PageView> {
    const p = await this.sites.findPage(id);
    if (!p) throw new NotFoundError("Page", id);
    const url = p.storageKey && this.storage.enabled ? await this.storage.signedGetUrl(p.storageKey) : null;
    return this.pageView(p, url);
  }

  /** Pages with their storage keys, for contexts that read the stored HTML (extraction). */
  async pageSources(siteId: string): Promise<{ site: Site; pages: PageRecord[] }> {
    const site = await this.get(siteId);
    return { site, pages: await this.sites.allPages(siteId) };
  }

  /** Called by leads once the site's company is known. */
  async linkCompany(siteId: string, companyId: string, tx?: Tx): Promise<void> {
    await this.sites.linkCompany(siteId, companyId, tx);
  }

  private pageView(p: PageRecord, rawHtmlUrl: string | null): PageView {
    const { storageKey: _key, ...rest } = p;
    return { ...rest, rawHtmlUrl };
  }
}
