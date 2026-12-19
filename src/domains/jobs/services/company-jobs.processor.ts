import { Processor, WorkerHost } from "@nestjs/bullmq";
import type { OnApplicationBootstrap } from "@nestjs/common";
import type { Job } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import { COMPANY_JOBS_QUEUE } from "../jobs.tokens.js";
import { CompanyJobsService, type ReadCompanyJobsData } from "./company-jobs.service.js";

/** Worker only: reads one crawled site's jobs. Sites are read `crawler.company_jobs.concurrency` at a time. */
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

  async process(job: Job<ReadCompanyJobsData>): Promise<void> {
    await this.companyJobs.readSite(job.data.siteId);
  }
}
