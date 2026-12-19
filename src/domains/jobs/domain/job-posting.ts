import type { Freshness, FreshWindow } from "@domains/discovery";
import type { HiringContact } from "./hiring-contact.js";

/** Where a posting was read (Decision 0018). */
export type JobOrigin = "directed" | "company_site" | "job_board" | "apollo";
export const JOB_ORIGINS: readonly JobOrigin[] = ["directed", "company_site", "job_board", "apollo"];

export interface JobPosting {
  id: string;
  projectSlug: string;
  /** The directed search's target source; null for the other origins. */
  sourceId: string | null;
  sourceName: string;
  origin: JobOrigin;
  externalId: string;
  url: string;
  title: string;
  companyName: string | null;
  companyDomain: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  /** Calendar days (YYYY-MM-DD) in the project's time zone. */
  postedOn: string | null;
  sourceUpdatedOn: string | null;
  employmentType: string | null;
  excerpt: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  score: number;
  adapter: string;
  runId: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  /** When a complete read of its source stopped listing it. */
  closedAt: Date | null;
}

export interface JobPostingView extends JobPosting {
  freshness: Freshness;
  /** The company in Lead Engine with the same domain, when there is one. */
  companyId: string | null;
  /** Who to contact about this posting (Task 5.3); null until it has been looked up. */
  hiringContact: HiringContact | null;
}

export interface JobPostingFilter {
  projectSlug: string;
  freshness: Freshness | "all";
  sourceId?: string;
  company?: string;
  location?: string;
  q?: string;
  hasContact?: boolean;
  /** found / none = looked up with that result; pending = not looked up yet. */
  hiringContact?: "found" | "none" | "pending";
  origin?: JobOrigin;
  /** Exact registrable domain of the company. */
  companyDomain?: string;
  /** open (default): still listed; closed: no longer listed. */
  status?: "open" | "closed" | "all";
}

/** Freshness is worked out when a posting is read, so it drops out of the fresh list on its own as days pass. */
export function freshnessIn(postedOn: string | null, window: FreshWindow): Freshness {
  if (postedOn === null || postedOn > window.to) return "undated";
  return postedOn < window.from ? "stale" : "fresh";
}
