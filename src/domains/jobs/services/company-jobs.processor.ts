import { Processor, WorkerHost } from "@nestjs/bullmq";
import type { OnApplicationBootstrap } from "@nestjs/common";
import type { Job } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import { COMPANY_JOBS_QUEUE } from "../jobs.tokens.js";
import {
  CompanyJobsService,
  READ_LISTING,
  type ReadCompanyJobsData,
  type ReadListingData,
} from "./company-jobs.service.js";

/**
 * Worker only: reads one crawled site's jobs, or one job-board search result's. Reads run
 * `crawler.company_jobs.concurrency` at a time.
 */
@Processor(COMPANY_JOBS_QUEUE, { concurrency: 2 })
export class CompanyJobsProcessor extends WorkerHost implements OnApplicationBootstrap {
  constructor(
    private readonly companyJobs: CompanyJobsService,
    private readonly providers: ProvidersConfigService,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    this.worker.concurrency = this.providers.config.crawler.company_jobs.concurrency;
  }

  async process(job: Job<ReadCompanyJobsData | ReadListingData>): Promise<void> {
    if (job.name === READ_LISTING) {
      const d = job.data as ReadListingData;
      await this.companyJobs.readListing(d.projectSlug, d.url, d.hitId);
      return;
    }
    await this.companyJobs.readSite((job.data as ReadCompanyJobsData).siteId);
  }
}
