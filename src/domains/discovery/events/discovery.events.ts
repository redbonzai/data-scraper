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
