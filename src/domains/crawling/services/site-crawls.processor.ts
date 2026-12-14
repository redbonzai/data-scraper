import { Processor, WorkerHost } from "@nestjs/bullmq";
import type { OnApplicationBootstrap } from "@nestjs/common";
import type { Job } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import { OnDomainEvent, type DomainEvent } from "@core/database";
import { SEARCH_HIT_ACCEPTED, type SearchHitAcceptedPayload } from "@domains/discovery";
import { SITE_CRAWLS_QUEUE } from "../crawling.tokens.js";
import { CrawlerService, RetryableCrawlError } from "./crawler.service.js";
import { SitesService, type CrawlJobData } from "./sites.service.js";

/**
 * Worker only. One job per site; several sites in parallel (crawler.site_concurrency) but each site fetched one
 * request at a time. Transient failures retry with exponential backoff; the last failure is recorded on the site.
 */
@Processor(SITE_CRAWLS_QUEUE)
export class SiteCrawlsProcessor extends WorkerHost implements OnApplicationBootstrap {
  constructor(
    private readonly crawler: CrawlerService,
    private readonly sites: SitesService,
    private readonly providers: ProvidersConfigService,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    this.worker.concurrency = this.providers.config.crawler.site_concurrency;
    await this.sites.resumeUnfinished();
  }

  async process(job: Job<CrawlJobData>): Promise<void> {
    try {
      await this.crawler.crawl(job.data.siteId);
    } catch (err) {
      const attempts = job.opts.attempts ?? 1;
      if (err instanceof RetryableCrawlError && job.attemptsMade + 1 < attempts) throw err;
      await this.crawler.recordFailure(job.data.siteId, err);
    }
  }

  @OnDomainEvent(SEARCH_HIT_ACCEPTED)
  async onHitAccepted(event: DomainEvent<SearchHitAcceptedPayload>): Promise<void> {
    const p = event.payload;
    await this.sites.registerFromHit({
      domain: p.domain,
      projectSlug: p.projectSlug,
      hitId: p.hitId,
      url: p.url,
    });
  }
}
