import type { Tx } from "@core/database";
import type { PlannedExecution } from "../domain/search-profile.js";
import type {
  SearchExecution,
  SearchHitView,
  SearchRun,
  SearchRunStatus,
  SearchRunTrigger,
} from "../domain/search-run.js";

export interface NewHit {
  id: string;
  query: string;
  location: string | null;
  rank: number;
  url: string;
  title: string | null;
  snippet: string | null;
  domain: string;
  score: number;
  decision: SearchHitView["decision"];
  reasons: string[];
}

export interface ExecutionResult {
  executionId: string;
  runId: string;
  provider: string;
  results: number;
  credits: number;
  costUsd: number;
  hits: NewHit[];
  at: Date;
}

export interface RunFilter {
  projectSlug?: string;
  profileId?: string;
  status?: SearchRunStatus;
}

export abstract class SearchRunRepository {
  abstract create(
    input: {
      profileId: string;
      trigger: SearchRunTrigger;
      requestedBy: string | null;
      plan: PlannedExecution[];
    },
    tx: Tx,
  ): Promise<SearchRun>;
  abstract findById(id: string, tx?: Tx): Promise<SearchRun | null>;
  abstract list(filter: RunFilter, skip: number, take: number): Promise<{ rows: SearchRun[]; total: number }>;
  abstract findActiveForProfile(profileId: string, tx?: Tx): Promise<SearchRun | null>;
  /** Ids of runs left queued or running (to re-enqueue after a restart). */
  abstract listUnfinishedIds(): Promise<string[]>;
  abstract markRunning(id: string, at: Date): Promise<void>;
  abstract finish(id: string, status: SearchRunStatus, at: Date, error?: string | null): Promise<void>;

  abstract pendingExecutions(runId: string): Promise<SearchExecution[]>;
  /** When this (query, location) last ran successfully, in any run. */
  abstract lastExecutedAt(query: string, location: string | null): Promise<Date | null>;
  /** USD a provider has spent since a point in time, across all runs. */
  abstract spentSince(provider: string, since: Date): Promise<number>;
  abstract acceptedDomains(runId: string): Promise<string[]>;
  /** Saves one call's hits, marks the execution done and updates the run totals (inside `tx`). */
  abstract recordExecution(result: ExecutionResult, tx: Tx): Promise<void>;
  abstract skipExecution(executionId: string, runId: string): Promise<void>;
  abstract failExecution(
    executionId: string,
    provider: string | null,
    error: string,
    at: Date,
  ): Promise<void>;

  abstract listHits(
    runId: string,
    decision: SearchHitView["decision"] | undefined,
    skip: number,
    take: number,
  ): Promise<{ rows: SearchHitView[]; total: number }>;
}
