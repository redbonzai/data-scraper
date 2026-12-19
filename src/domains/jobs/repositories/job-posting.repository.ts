import type { FreshWindow } from "@domains/discovery";
import type { CompanyJobRead } from "../domain/company-jobs.js";
import type { JobOrigin, JobPosting, JobPostingFilter } from "../domain/job-posting.js";

export type JobPostingDraft = Omit<JobPosting, "id" | "firstSeenAt" | "lastSeenAt" | "closedAt"> & {
  canonicalUrl: string;
};

export abstract class JobPostingRepository {
  /**
   * Creates or updates one posting, matched by source and external id, then by canonical URL in the project. A
   * posting a directed search found keeps its source when a company read finds it too; either way it is open again.
   */
  abstract save(draft: JobPostingDraft, at: Date): Promise<string>;
  /**
   * Closes the company's open postings of one origin and adapter that a complete read didn't list (`seen` = the
   * ids it did list); returns how many were closed.
   */
  abstract closeMissing(
    q: { projectSlug: string; companyDomain: string; origin: JobOrigin; adapter: string; seen: string[] },
    at: Date,
  ): Promise<number>;
  abstract findById(id: string): Promise<JobPosting | null>;
  abstract list(
    filter: JobPostingFilter,
    window: FreshWindow,
    skip: number,
    take: number,
  ): Promise<{ rows: JobPosting[]; total: number }>;
  /** Removes a suppressed contact detail from every posting; returns how many changed. */
  abstract clearContact(kind: "email" | "phone" | "domain", value: string): Promise<number>;
}

export abstract class CompanyJobReadRepository {
  abstract save(read: CompanyJobRead): Promise<void>;
  abstract find(projectSlug: string, domain: string): Promise<CompanyJobRead | null>;
}
