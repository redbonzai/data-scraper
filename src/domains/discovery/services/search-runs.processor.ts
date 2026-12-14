import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import type { Job } from "bullmq";
import { SEARCH_RUNS_QUEUE } from "../discovery.tokens.js";
import { SearchRunExecutor } from "./search-run-executor.service.js";
import {
  RUN_JOB,
  SCHEDULED_JOB,
  SearchRunsService,
  type RunJobData,
  type ScheduledJobData,
} from "./search-runs.service.js";

/** Worker only. Runs search runs (two at a time) and turns cron ticks into runs. */
@Processor(SEARCH_RUNS_QUEUE, { concurrency: 2 })
export class SearchRunsProcessor extends WorkerHost {
  private readonly logger = new Logger(SearchRunsProcessor.name);

  constructor(
    private readonly executor: SearchRunExecutor,
    private readonly runs: SearchRunsService,
  ) {
    super();
  }

  async process(job: Job<RunJobData | ScheduledJobData>): Promise<void> {
    if (job.name === RUN_JOB) return this.executor.execute((job.data as RunJobData).runId);
    if (job.name === SCHEDULED_JOB) {
      const run = await this.runs.start((job.data as ScheduledJobData).profileId, "schedule", null);
      if (!run)
        this.logger.log(`Scheduled run skipped for profile ${(job.data as ScheduledJobData).profileId}`);
      return;
    }
    this.logger.warn(`Unknown job ${job.name} on ${SEARCH_RUNS_QUEUE}`);
  }
}
