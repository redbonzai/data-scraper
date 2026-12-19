import { createDomainEvent, type DomainEvent } from "@core/database";

export const SEARCH_HIT_ACCEPTED = "SearchHitAccepted";
export type SearchHitAcceptedPayload = {
  hitId: string;
  runId: string;
  profileId: string;
  projectSlug: string;
  url: string;
  domain: string;
  score: number;
};

export function searchHitAccepted(
  p: SearchHitAcceptedPayload,
  at: Date,
): DomainEvent<SearchHitAcceptedPayload> {
  return createDomainEvent(SEARCH_HIT_ACCEPTED, "SearchRun", p.runId, p, at);
}

export const SEARCH_PROFILE_CHANGED = "SearchProfileChanged";
export type SearchProfileChangedPayload = { profileId: string; projectSlug: string; actor: string | null };

export function searchProfileChanged(
  profileId: string,
  projectSlug: string,
  actor: string | null,
): DomainEvent<SearchProfileChangedPayload> {
  return createDomainEvent(SEARCH_PROFILE_CHANGED, "SearchProfile", profileId, {
    profileId,
    projectSlug,
    actor,
  });
}

export const JOB_LISTING_FOUND = "JobListingFound";
/**
 * A search result on a job board or job directory (a "listing" hit). Its jobs are read and tied to their employers
 * (Decision 0018), so job boards a general search finds lead to companies too.
 */
export type JobListingFoundPayload = {
  hitId: string;
  runId: string;
  projectSlug: string;
  url: string;
  domain: string;
};

export function jobListingFound(p: JobListingFoundPayload, at: Date): DomainEvent<JobListingFoundPayload> {
  return createDomainEvent(JOB_LISTING_FOUND, "SearchRun", p.runId, p, at);
}

export const JOB_POSTING_FOUND = "JobPostingFound";
/** A relevant posting that is fresh, or has no posted date. Contact details are already region-checked. */
export type JobPostingFoundPayload = {
  projectSlug: string;
  sourceId: string;
  sourceName: string;
  runId: string;
  adapter: string;
  externalId: string;
  url: string;
  canonicalUrl: string;
  title: string;
  companyName: string | null;
  companyDomain: string | null;
  /** The employer's website as the posting gives it, used to find its domain when the source is a job board. */
  companyUrl?: string | null;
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
};

export function jobPostingFound(p: JobPostingFoundPayload, at: Date): DomainEvent<JobPostingFoundPayload> {
  return createDomainEvent(JOB_POSTING_FOUND, "DirectedRun", p.runId, p, at);
}

export const TARGET_SOURCE_CHANGED = "TargetSourceChanged";
export type TargetSourceChangedPayload = { sourceId: string; projectSlug: string; needsSurvey: boolean };

export function targetSourceChanged(p: TargetSourceChangedPayload): DomainEvent<TargetSourceChangedPayload> {
  return createDomainEvent(TARGET_SOURCE_CHANGED, "TargetSource", p.sourceId, p);
}
