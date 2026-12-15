import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Inject, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import type { Job, Queue } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import { OnDomainEvent, type DomainEvent } from "@core/database";
import { PROJECT_CONFIG_CHANGED, type ProjectConfigChangedPayload } from "@domains/projects";
import { DIRECTED_SEARCHES_QUEUE, TARGET_SOURCE_REPOSITORY } from "../discovery.tokens.js";
import type { TargetSource } from "../domain/target-source.js";
import { TARGET_SOURCE_CHANGED, type TargetSourceChangedPayload } from "../events/discovery.events.js";
import { TargetSourceRepository } from "../repositories/target-source.repository.js";
import { DirectedRunExecutor } from "./directed-run-executor.service.js";
import {
  DIRECTED_RUN_JOB,
  DIRECTED_SCHEDULED_JOB,
  DirectedRunsService,
  SURVEY_JOB,
  type DirectedRunJobData,
  type SourceJobData,
} from "./directed-runs.service.js";
import { SourceSurveyService } from "./source-survey.service.js";
import { TargetSourcesService } from "./target-sources.service.js";

const schedulerId = (sourceId: string) => `source-${sourceId}`;

/**
 * Worker only. Runs directed searches and source checks (two at a time), turns cron ticks into runs, keeps one job
 * scheduler per scheduled source, and picks up work that a restart interrupted.
 */
@Processor(DIRECTED_SEARCHES_QUEUE, { concurrency: 2 })
export class DirectedSearchesProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(DirectedSearchesProcessor.name);

  constructor(
    @Inject(TARGET_SOURCE_REPOSITORY) private readonly sources: TargetSourceRepository,
    private readonly sourcesService: TargetSourcesService,
    private readonly surveys: SourceSurveyService,
    private readonly executor: DirectedRunExecutor,
    private readonly runs: DirectedRunsService,
    private readonly providers: ProvidersConfigService,
    @InjectQueue(DIRECTED_SEARCHES_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    const sources = await this.sources.listAll();
    const wanted = new Set(sources.filter((s) => this.wantsSchedule(s)).map((s) => schedulerId(s.id)));
    for (const s of await this.queue.getJobSchedulers())
      if (s.key && !wanted.has(s.key)) await this.queue.removeJobScheduler(s.key);
    for (const s of sources) {
      await this.syncSchedule(s);
      if (s.support === "pending") await this.enqueueSurvey(s.id);
    }
    await this.runs.recoverUnfinished();
  }

  async process(job: Job<DirectedRunJobData | SourceJobData>): Promise<void> {
    if (job.name === DIRECTED_RUN_JOB) return this.executor.execute((job.data as DirectedRunJobData).runId);
    const { sourceId } = job.data as SourceJobData;
    if (job.name === SURVEY_JOB) return this.survey(sourceId);
    if (job.name === DIRECTED_SCHEDULED_JOB) {
      const run = await this.runs.start(sourceId, "schedule", null);
      if (!run) this.logger.log(`Scheduled directed search skipped for source ${sourceId}`);
      return;
    }
    this.logger.warn(`Unknown job ${job.name} on ${DIRECTED_SEARCHES_QUEUE}`);
  }

  @OnDomainEvent(TARGET_SOURCE_CHANGED)
  async onSourceChanged(event: DomainEvent<TargetSourceChangedPayload>): Promise<void> {
    const source = await this.sources.findById(event.payload.sourceId);
    if (!source) return;
    await this.syncSchedule(source);
    if (event.payload.needsSurvey) await this.enqueueSurvey(source.id);
  }

  @OnDomainEvent(PROJECT_CONFIG_CHANGED)
  async onProjectConfigChanged(event: DomainEvent<ProjectConfigChangedPayload>): Promise<void> {
    await this.sourcesService.syncProject(event.payload.slug);
  }

  private async survey(sourceId: string): Promise<void> {
    const source = await this.sources.findById(sourceId);
    if (!source || source.support !== "pending") return;
    const result = await this.surveys.survey(source);
    // The address or terms may have changed during the check; that change asked for its own check.
    const current = await this.sources.findById(sourceId);
    if (current?.url === source.url && current.termsStatus === source.termsStatus)
      await this.sourcesService.applySurvey(sourceId, result);
  }

  private async enqueueSurvey(sourceId: string): Promise<void> {
    await this.queue.add(SURVEY_JOB, { sourceId } satisfies SourceJobData, {
      attempts: 3,
      backoff: { type: "exponential", delay: 30_000 },
      removeOnComplete: 100,
      removeOnFail: 100,
    });
  }

  private async syncSchedule(s: TargetSource): Promise<void> {
    if (!this.wantsSchedule(s)) {
      await this.queue.removeJobScheduler(schedulerId(s.id));
      return;
    }
    await this.queue.upsertJobScheduler(
      schedulerId(s.id),
      { pattern: s.schedule!, tz: "UTC" },
      {
        name: DIRECTED_SCHEDULED_JOB,
        data: { sourceId: s.id } satisfies SourceJobData,
        opts: { removeOnComplete: 100, removeOnFail: 100 },
      },
    );
  }

  private wantsSchedule(s: TargetSource): boolean {
    return this.providers.config.discovery.schedules_enabled && s.active && s.schedule !== null;
  }
}
