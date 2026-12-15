import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Queue } from "bullmq";
import { AuditService } from "@core/audit";
import { TransactionRunner } from "@core/database";
import { ConflictError, NotFoundError } from "@core/error";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import {
  DIRECTED_RUN_REPOSITORY,
  DIRECTED_SEARCHES_QUEUE,
  TARGET_SOURCE_REPOSITORY,
} from "../discovery.tokens.js";
import type { SearchRunTrigger } from "../domain/search-run.js";
import { assertRunnable, notRunnableReason, type DirectedRun } from "../domain/target-source.js";
import { DirectedRunRepository, type DirectedRunFilter } from "../repositories/directed-run.repository.js";
import { TargetSourceRepository } from "../repositories/target-source.repository.js";

export const DIRECTED_RUN_JOB = "run";
export const DIRECTED_SCHEDULED_JOB = "scheduled";
export const SURVEY_JOB = "survey";
export type DirectedRunJobData = { runId: string };
export type SourceJobData = { sourceId: string };

/** Starts directed searches and reads their history. Execution happens in the worker (DirectedRunExecutor). */
@Injectable()
export class DirectedRunsService {
  private readonly logger = new Logger(DirectedRunsService.name);

  constructor(
    @Inject(DIRECTED_RUN_REPOSITORY) private readonly runs: DirectedRunRepository,
    @Inject(TARGET_SOURCE_REPOSITORY) private readonly sources: TargetSourceRepository,
    private readonly tx: TransactionRunner,
    private readonly audit: AuditService,
    @InjectQueue(DIRECTED_SEARCHES_QUEUE) private readonly queue: Queue,
  ) {}

  /** One active run per source: a second manual start is a 409; a scheduled one is skipped (returns null). */
  async start(
    sourceId: string,
    trigger: SearchRunTrigger,
    actor: string | null,
  ): Promise<DirectedRun | null> {
    const source = await this.sources.findById(sourceId);
    if (!source) throw new NotFoundError("TargetSource", sourceId);
    if (trigger === "schedule" && notRunnableReason(source)) return null;
    assertRunnable(source);
    const { active, created } = await this.tx.run(async (tx) => {
      const active = await this.runs.findActive(sourceId, tx);
      if (active) return { active, created: null };
      const created = await this.runs.create({ sourceId, trigger, requestedBy: actor }, tx);
      await this.audit.record(
        {
          actor: actor ?? "schedule",
          action: "directed_run.started",
          entityType: "DirectedRun",
          entityId: created.id,
          after: { sourceId, sourceName: source.name, trigger },
        },
        tx,
      );
      return { active: null, created };
    });
    if (!created) {
      if (trigger === "schedule") return null;
      throw new ConflictError(`"${source.name}" already has a run in progress`, { runId: active?.id });
    }
    await this.enqueue(created.id);
    return created;
  }

  /** The run id is the job id, so enqueuing twice is harmless. */
  async enqueue(runId: string): Promise<void> {
    await this.queue.add(DIRECTED_RUN_JOB, { runId } satisfies DirectedRunJobData, {
      jobId: runId,
      attempts: 3,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: 1000,
    });
  }

  async list(
    filter: DirectedRunFilter,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<DirectedRun>> {
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.runs.list(filter, pg.skip, pg.take);
    return paginate(rows, total, pg);
  }

  /** Worker start: re-queue runs that were queued or running when the system stopped. */
  async recoverUnfinished(): Promise<number> {
    const ids = await this.runs.listUnfinishedIds();
    for (const id of ids) await this.enqueue(id);
    if (ids.length) this.logger.log(`Re-queued ${ids.length} unfinished directed search(es)`);
    return ids.length;
  }
}
