import { Processor, WorkerHost } from "@nestjs/bullmq";
import type { Job } from "bullmq";
import { HIRING_CONTACTS_QUEUE } from "../jobs.tokens.js";
import { HiringContactsService, type ResolveContactJobData } from "./hiring-contacts.service.js";

/** Worker only: finds the hiring contact for one posting. Rate limits and timeouts are retried with backoff. */
@Processor(HIRING_CONTACTS_QUEUE, { concurrency: 2 })
export class HiringContactsProcessor extends WorkerHost {
  constructor(private readonly contacts: HiringContactsService) {
    super();
  }

  async process(job: Job<ResolveContactJobData>): Promise<void> {
    await this.contacts.resolve(job.data.postingId);
  }
}
