import { Injectable } from "@nestjs/common";
import { OnDomainEvent, type DomainEvent } from "@core/database";
import { SUPPRESSION_ADDED, type SuppressionAddedPayload } from "@domains/compliance";
import { SITE_CRAWLED, type SiteCrawledPayload } from "@domains/crawling";
import { JOB_POSTING_FOUND, type JobPostingFoundPayload } from "@domains/discovery";
import { CompanyJobsService } from "./company-jobs.service.js";
import { HiringContactsService } from "./hiring-contacts.service.js";
import { JobPostingsService } from "./job-postings.service.js";

/** Worker only: stores postings as directed searches find them, reads crawled companies' jobs, honours suppressions. */
@Injectable()
export class JobsHandlers {
  constructor(
    private readonly postings: JobPostingsService,
    private readonly hiringContacts: HiringContactsService,
    private readonly companyJobs: CompanyJobsService,
  ) {}

  /** A crawled company's jobs are read next (Task 5.7a). Its hiring contact waits for an admin (Decision 0018). */
  @OnDomainEvent(SITE_CRAWLED)
  async onSiteCrawled(event: DomainEvent<SiteCrawledPayload>): Promise<void> {
    await this.companyJobs.enqueue(event.payload.siteId);
  }

  /** Stores the posting, then queues the search for its hiring contact when it is fresh (Task 5.3). */
  @OnDomainEvent(JOB_POSTING_FOUND)
  async onJobPostingFound(event: DomainEvent<JobPostingFoundPayload>): Promise<void> {
    const id = await this.postings.saveFound(event.payload);
    await this.hiringContacts.enqueueIfFresh(id);
  }

  @OnDomainEvent(SUPPRESSION_ADDED)
  async onSuppressionAdded(event: DomainEvent<SuppressionAddedPayload>): Promise<void> {
    await this.postings.applySuppression(event.payload.kind, event.payload.value);
    await this.hiringContacts.suppress(event.payload.kind, event.payload.value);
  }
}
