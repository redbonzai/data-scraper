export type SearchRunStatus = "queued" | "running" | "completed" | "stopped_budget" | "failed";
export type SearchRunTrigger = "manual" | "schedule";

export const ACTIVE_RUN_STATUSES: readonly SearchRunStatus[] = ["queued", "running"];

export interface SearchRun {
  id: string;
  profileId: string;
  projectSlug: string;
  profileName: string;
  status: SearchRunStatus;
  trigger: SearchRunTrigger;
  requestedBy: string | null;
  queriesPlanned: number;
  queriesExecuted: number;
  queriesSkippedFresh: number;
  hits: number;
  hitsAccepted: number;
  costUsd: number;
  startedAt: Date | null;
  finishedAt: Date | null;
  error: string | null;
  createdAt: Date;
}

export interface SearchExecution {
  id: string;
  runId: string;
  query: string;
  location: string | null;
}

export interface SearchHitView {
  id: string;
  runId: string;
  query: string;
  location: string | null;
  rank: number;
  url: string;
  title: string | null;
  snippet: string | null;
  domain: string;
  score: number;
  decision: "accepted" | "below_threshold" | "excluded" | "listing" | "duplicate";
  reasons: string[];
}

/** Start of the UTC calendar month containing `now` (search budgets are monthly). */
export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
