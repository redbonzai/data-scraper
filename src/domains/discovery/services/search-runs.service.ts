import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Queue } from "bullmq";
import { AuditService } from "@core/audit";
import { ProvidersConfigService } from "@core/config";
import { TransactionRunner } from "@core/database";
import { ConflictError, NotFoundError, ValidationError } from "@core/error";
import { paginate, toPagination, type PaginatedResult } from "@core/types";
import { SEARCH_RUN_REPOSITORY, SEARCH_RUNS_QUEUE } from "../discovery.tokens.js";
import { estimateCredits, planExecutions } from "../domain/search-profile.js";
import type { SearchHitView, SearchRun, SearchRunTrigger } from "../domain/search-run.js";
import { SearchRunRepository, type RunFilter } from "../repositories/search-run.repository.js";
import { SearchProfilesService } from "./search-profiles.service.js";

export const RUN_JOB = "run";
export const SCHEDULED_JOB = "scheduled";
export type RunJobData = { runId: string };
export type ScheduledJobData = { profileId: string };

/** Starts search runs and reads their results. Execution happens in the worker (SearchRunExecutor). */
@Injectable()
export class SearchRunsService {
  private readonly logger = new Logger(SearchRunsService.name);

  constructor(
    @Inject(SEARCH_RUN_REPOSITORY) private readonly runs: SearchRunRepository,
    private readonly profiles: SearchProfilesService,
    private readonly providers: ProvidersConfigService,
    private readonly tx: TransactionRunner,
    private readonly audit: AuditService,
    @InjectQueue(SEARCH_RUNS_QUEUE) private readonly queue: Queue,
  ) {}

  /**
   * Plans a run (query × location calls) and queues it. One active run per profile: a second manual start is a
   * 409; a scheduled start while one is active is skipped (returns null).
   */
  async start(profileId: string, trigger: SearchRunTrigger, actor: string | null): Promise<SearchRun | null> {
    const profile = await this.profiles.require(profileId);
    if (!profile.active) {
      if (trigger === "schedule") return null;
      throw new ConflictError(`Search profile "${profile.name}" is inactive; activate it to run`);
    }
    const plan = planExecutions(profile);
    const cap = this.providers.config.discovery.max_queries_per_run;
    if (plan.length > cap)
      throw new ValidationError(
        `This profile plans ${plan.length} searches; the limit per run is ${cap} (providers.yaml discovery.max_queries_per_run)`,
        { planned: plan.length, cap },
      );
    const run = await this.tx.run(async (tx) => {
      const active = await this.runs.findActiveForProfile(profileId, tx);
      if (active) return { conflict: active, created: null };
      const created = await this.runs.create({ profileId, trigger, requestedBy: actor, plan }, tx);
      await this.audit.record(
        {
          actor: actor ?? "schedule",
          action: "search_run.started",
          entityType: "SearchRun",
          entityId: created.id,
          after: {
            profileId,
            profileName: profile.name,
            trigger,
            queriesPlanned: plan.length,
            maxCreditsEstimate: plan.length * estimateCredits(profile.maxResultsPerQuery),
          },
        },
        tx,
      );
      return { conflict: null, created };
    });
    if (!run.created) {
      if (trigger === "schedule") return null;
      throw new ConflictError(`"${profile.name}" already has a run in progress`, { runId: run.conflict?.id });
    }
    await this.enqueue(run.created.id);
    return run.created;
  }

  /** Adds the run's job; the run id is the job id, so enqueuing twice is harmless. */
  async enqueue(runId: string): Promise<void> {
    await this.queue.add(RUN_JOB, { runId } satisfies RunJobData, {
      jobId: runId,
      attempts: 3,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: 1000,
    });
  }

  async get(id: string): Promise<SearchRun> {
    const run = await this.runs.findById(id);
    if (!run) throw new NotFoundError("SearchRun", id);
    return run;
  }

  async list(filter: RunFilter, page?: number, pageSize?: number): Promise<PaginatedResult<SearchRun>> {
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.runs.list(filter, pg.skip, pg.take);
    return paginate(rows, total, pg);
  }

  async hits(
    runId: string,
    decision: SearchHitView["decision"] | undefined,
    page?: number,
    pageSize?: number,
  ): Promise<PaginatedResult<SearchHitView>> {
    await this.get(runId);
    const pg = toPagination(page, pageSize);
    const { rows, total } = await this.runs.listHits(runId, decision, pg.skip, pg.take);
    return paginate(rows, total, pg);
  }

  /** Worker start: re-queue runs that were queued or running when the system stopped. */
  async recoverUnfinished(): Promise<number> {
    const ids = await this.runs.listUnfinishedIds();
    for (const id of ids) await this.enqueue(id);
    if (ids.length) this.logger.log(`Re-queued ${ids.length} unfinished search run(s)`);
    return ids.length;
  }
}
