import { Injectable } from "@nestjs/common";
import { OnDomainEvent, type DomainEvent } from "@core/database";
import { SUPPRESSION_ADDED, type SuppressionAddedPayload } from "@domains/compliance";
import { SITE_CRAWLED, type SiteCrawledPayload } from "@domains/crawling";
import {
  JOB_LISTING_FOUND,
  JOB_POSTING_FOUND,
  type JobListingFoundPayload,
  type JobPostingFoundPayload,
} from "@domains/discovery";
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
    // A job board's posting counts only once its employer is known (Decision 0018).
    const id =
      event.payload.companyDomain === null
        ? await this.companyJobs.saveBoardPosting(event.payload)
        : await this.postings.saveFound(event.payload);
    if (id) await this.hiringContacts.enqueueIfFresh(id);
  }

  /** A job board a general search found: its jobs are read and tied to their employers. */
  @OnDomainEvent(JOB_LISTING_FOUND)
  async onJobListingFound(event: DomainEvent<JobListingFoundPayload>): Promise<void> {
    const { projectSlug, url, hitId } = event.payload;
    await this.companyJobs.enqueueListing({ projectSlug, url, hitId });
  }

  @OnDomainEvent(SUPPRESSION_ADDED)
  async onSuppressionAdded(event: DomainEvent<SuppressionAddedPayload>): Promise<void> {
    await this.postings.applySuppression(event.payload.kind, event.payload.value);
    await this.hiringContacts.suppress(event.payload.kind, event.payload.value);
  }
}
