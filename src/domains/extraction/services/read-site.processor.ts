import { Processor, WorkerHost } from "@nestjs/bullmq";
import type { Job } from "bullmq";
import { EXTRACTION_BACKFILL_QUEUE } from "../extraction.tokens.js";
import type { ReadSiteJobData } from "./backfill.service.js";
import { ExtractionService } from "./extraction.service.js";

/** Worker only: reads one site's stored pages for a backfill (pages already read by this version are skipped). */
@Processor(EXTRACTION_BACKFILL_QUEUE)
export class ReadSiteProcessor extends WorkerHost {
  constructor(private readonly extraction: ExtractionService) {
    super();
  }

  async process(job: Job<ReadSiteJobData>): Promise<void> {
    await this.extraction.extractSite(job.data.siteId, { force: false });
  }
}
