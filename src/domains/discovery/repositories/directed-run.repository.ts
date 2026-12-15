import type { Tx } from "@core/database";
import type { DirectedRun, RunDelta } from "../domain/target-source.js";
import type { SearchRunStatus, SearchRunTrigger } from "../domain/search-run.js";

export interface DirectedRunFilter {
  projectSlug?: string;
  sourceId?: string;
}

export interface UrlCheck {
  sourceId: string;
  url: string;
  fingerprint: string;
  outcome: string;
  at: Date;
}

export abstract class DirectedRunRepository {
  abstract create(
    input: { sourceId: string; trigger: SearchRunTrigger; requestedBy: string | null },
    tx: Tx,
  ): Promise<DirectedRun>;
  abstract findById(id: string): Promise<DirectedRun | null>;
  abstract list(
    filter: DirectedRunFilter,
    skip: number,
    take: number,
  ): Promise<{ rows: DirectedRun[]; total: number }>;
  abstract findActive(sourceId: string, tx?: Tx): Promise<DirectedRun | null>;
  abstract listUnfinishedIds(): Promise<string[]>;
  abstract markRunning(id: string, at: Date): Promise<void>;
  abstract finish(
    id: string,
    status: SearchRunStatus,
    at: Date,
    message?: { error?: string | null; note?: string | null },
  ): Promise<void>;
  /** Adds to the run's counters. */
  abstract count(id: string, delta: RunDelta, tx?: Tx): Promise<void>;
  /** Metered API requests made since a point in time, across all sources. */
  abstract apiRequestsSince(since: Date): Promise<number>;
  abstract urlFingerprint(sourceId: string, url: string): Promise<string | null>;
  abstract saveUrlCheck(check: UrlCheck, tx?: Tx): Promise<void>;
}
