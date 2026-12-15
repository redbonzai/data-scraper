import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Queue } from "bullmq";
import { AuditService } from "@core/audit";
import { ConflictError } from "@core/error";
import { StorageService } from "@core/storage";
import { SitesService, type Site } from "@domains/crawling";
import {
  backfillAction,
  type BackfillAction,
  type BackfillPlan,
  type BackfillResult,
} from "../domain/backfill.js";
import { RULES_EXTRACTOR_VERSION } from "../domain/finding.js";
import { EXTRACTION_BACKFILL_QUEUE, EXTRACTION_REPOSITORY } from "../extraction.tokens.js";
import { ExtractionRepository } from "../repositories/extraction.repository.js";

export const READ_SITE_JOB = "read-site";
export type ReadSiteJobData = { siteId: string };

/**
 * Brings every known site up to date without searching again: re-crawls sites with no stored HTML (or a failed
 * crawl) and reads sites whose stored pages have not been read. Companies follow automatically from the events.
 */
@Injectable()
export class BackfillService {
  private readonly logger = new Logger(BackfillService.name);

  constructor(
    private readonly sites: SitesService,
    @Inject(EXTRACTION_REPOSITORY) private readonly extractions: ExtractionRepository,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
    @InjectQueue(EXTRACTION_BACKFILL_QUEUE) private readonly queue: Queue,
  ) {}

  /** What a backfill would do now (no side effects). */
  async plan(): Promise<BackfillPlan> {
    const { plan } = await this.classify();
    return plan;
  }

  async run(actor: string | null): Promise<BackfillResult> {
    const { plan, bySite } = await this.classify();
    const toCrawl = bySite.filter((s) => s.action === "crawl");
    const toRead = bySite.filter((s) => s.action === "read");
    if (toCrawl.length && !plan.storageEnabled)
      throw new ConflictError(
        "Object storage is off, so re-crawled pages would not be stored and could not be read. Set the S3_* variables and restart the API and worker.",
        { crawl: toCrawl.length },
      );
    for (const s of toCrawl) await this.sites.enqueue(s.site.id);
    for (const s of toRead)
      await this.queue.add(READ_SITE_JOB, { siteId: s.site.id } satisfies ReadSiteJobData, {
        jobId: `read-${s.site.id}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 30_000 },
        removeOnComplete: true,
        removeOnFail: true,
      });
    const result: BackfillResult = { ...plan, queuedCrawls: toCrawl.length, queuedReads: toRead.length };
    await this.audit.record({ actor, action: "backfill.run", entityType: "Backfill", after: result });
    this.logger.log(`Backfill: ${toCrawl.length} crawl(s) and ${toRead.length} read(s) queued`);
    return result;
  }

  private async classify(): Promise<{
    plan: BackfillPlan;
    bySite: { site: Site; action: BackfillAction }[];
  }> {
    const bySite: { site: Site; action: BackfillAction }[] = [];
    for (let page = 1; ; page++) {
      const res = await this.sites.list({}, page, 100);
      for (const site of res.data) {
        const { pages } = await this.sites.pageSources(site.id);
        const done = new Map((await this.extractions.listBySite(site.id, "rules")).map((e) => [e.pageId, e]));
        bySite.push({
          site,
          action: backfillAction({ status: site.status, pages }, done, RULES_EXTRACTOR_VERSION),
        });
      }
      if (page >= res.meta.totalPages) break;
    }
    const count = (a: BackfillAction) => bySite.filter((s) => s.action === a).length;
    return {
      bySite,
      plan: {
        sites: bySite.length,
        crawl: count("crawl"),
        read: count("read"),
        upToDate: count("up_to_date"),
        inProgress: count("in_progress"),
        blocked: count("blocked"),
        storageEnabled: this.storage.enabled,
      },
    };
  }
}
