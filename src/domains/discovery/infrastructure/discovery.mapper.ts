import type { Prisma } from "@core/database/prisma-client";
import type { SearchProfile } from "../domain/search-profile.js";
import type { SearchHitView, SearchRun } from "../domain/search-run.js";

type ProfileRow = Prisma.SearchProfileGetPayload<object>;
type RunRow = Prisma.SearchRunGetPayload<{
  include: { profile: { select: { projectSlug: true; name: true } } };
}>;
type HitRow = Prisma.SearchHitGetPayload<object>;

export const runInclude = { profile: { select: { projectSlug: true, name: true } } } as const;

export function toSearchProfile(r: ProfileRow): SearchProfile {
  return {
    id: r.id,
    projectSlug: r.projectSlug,
    name: r.name,
    source: r.source,
    queries: r.queries,
    locations: r.locations,
    locationSource: r.locationSource,
    segments: r.segments,
    excludeDomains: r.excludeDomains,
    provider: r.provider,
    schedule: r.schedule,
    maxResultsPerQuery: r.maxResultsPerQuery,
    freshnessDays: r.freshnessDays,
    active: r.active,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export function toSearchRun(r: RunRow): SearchRun {
  return {
    id: r.id,
    profileId: r.profileId,
    projectSlug: r.profile.projectSlug,
    profileName: r.profile.name,
    status: r.status,
    trigger: r.trigger,
    requestedBy: r.requestedBy,
    queriesPlanned: r.queriesPlanned,
    queriesExecuted: r.queriesExecuted,
    queriesSkippedFresh: r.queriesSkippedFresh,
    hits: r.hits,
    hitsAccepted: r.hitsAccepted,
    costUsd: Number(r.costUsd),
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    error: r.error,
    createdAt: r.createdAt,
  };
}

export function toSearchHit(r: HitRow): SearchHitView {
  return {
    id: r.id,
    runId: r.runId,
    query: r.query,
    location: r.location,
    rank: r.rank,
    url: r.url,
    title: r.title,
    snippet: r.snippet,
    domain: r.domain,
    score: r.score,
    decision: r.decision,
    reasons: r.reasons,
  };
}
