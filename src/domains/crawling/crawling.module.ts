import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "@core/config";
import { NoopRenderer, RemoteBrowserRenderer } from "./adapters/page-renderer.js";
import { SitesController } from "./controllers/sites.controller.js";
import { PAGE_RENDERER, SITE_CRAWLS_QUEUE, SITE_REPOSITORY } from "./crawling.tokens.js";
import { PrismaSiteRepository } from "./infrastructure/prisma-site.repository.js";
import { CrawlerService } from "./services/crawler.service.js";
import { SiteCrawlsProcessor } from "./services/site-crawls.processor.js";
import { PageReader } from "./services/page-reader.service.js";
import { SitesService } from "./services/sites.service.js";

const shared = [
  { provide: SITE_REPOSITORY, useClass: PrismaSiteRepository },
  {
    provide: PAGE_RENDERER,
    inject: [ConfigService],
    useFactory: (config: ConfigService<Env, true>) => {
      const endpoint = config.get("BROWSER_WS_ENDPOINT", { infer: true });
      return endpoint ? new RemoteBrowserRenderer(endpoint) : new NoopRenderer();
    },
  },
  SitesService,
  PageReader,
];

/**
 * Bounded context: crawling. Sites (registrable domains) and their fetched pages. Consumes SearchHitAccepted;
 * publishes PageFetched, SiteCrawled and SiteBlocked. PageReader lets other contexts read a page the crawler's way. See docs/agent/analysis/domain-design.md.
 */
@Module({
  imports: [BullModule.registerQueue({ name: SITE_CRAWLS_QUEUE })],
  controllers: [SitesController],
  providers: shared,
  exports: shared,
})
export class CrawlingModule {}

/** Worker-only part of crawling: the crawler, its queue processor and the hit → site handler. */
@Module({
  imports: [CrawlingModule, BullModule.registerQueue({ name: SITE_CRAWLS_QUEUE })],
  providers: [CrawlerService, SiteCrawlsProcessor],
})
export class CrawlingWorkerModule {}
