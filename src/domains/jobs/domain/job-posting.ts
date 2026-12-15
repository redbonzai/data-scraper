import type { Freshness, FreshWindow } from "@domains/discovery";
import type { HiringContact } from "./hiring-contact.js";

export interface JobPosting {
  id: string;
  projectSlug: string;
  sourceId: string;
  sourceName: string;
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
  runId: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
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
}

/** Freshness is worked out when a posting is read, so it drops out of the fresh list on its own as days pass. */
export function freshnessIn(postedOn: string | null, window: FreshWindow): Freshness {
  if (postedOn === null || postedOn > window.to) return "undated";
  return postedOn < window.from ? "stale" : "fresh";
}
