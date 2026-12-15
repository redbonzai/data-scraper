import type { FreshWindow } from "@domains/discovery";
import type { JobPosting, JobPostingFilter } from "../domain/job-posting.js";

export type JobPostingDraft = Omit<JobPosting, "id" | "firstSeenAt" | "lastSeenAt"> & {
  canonicalUrl: string;
};

export abstract class JobPostingRepository {
  /** Creates or updates one posting, matched by source and external id, then by canonical URL in the project. */
  abstract save(draft: JobPostingDraft, at: Date): Promise<string>;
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
