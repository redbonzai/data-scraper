import { InjectQueue, Processor, WorkerHost } from "@nestjs/bullmq";
import { Injectable, Logger, OnApplicationBootstrap } from "@nestjs/common";
import type { Job, Queue } from "bullmq";
import { ProvidersConfigService } from "@core/config";
import { OUTREACH_DRAFTS_QUEUE, OUTREACH_SEND_QUEUE, OUTREACH_SYNC_QUEUE } from "../outreach.tokens.js";
import { AutomaticService } from "./automatic.service.js";
import { DraftGenerationService, type GenerateJobData } from "./draft-generation.service.js";
import { SummaryService } from "./summary.service.js";
import { SEND_DRAFT_JOB, SEND_TICK_JOB, SendingService, type SendJobData } from "./sending.service.js";
import { SYNC_MAILBOX_JOB, SYNC_TICK_JOB, SyncService, type SyncJobData } from "./sync.service.js";

export const AUTOMATIC_TICK_JOB = "automatic-tick";
export const SUMMARY_TICK_JOB = "summary-tick";

/** Worker only: creates a campaign's drafts, and the automatic-mode tick that schedules them. */
@Processor(OUTREACH_DRAFTS_QUEUE, { concurrency: 2 })
export class OutreachDraftsProcessor extends WorkerHost {
  constructor(
    private readonly generation: DraftGenerationService,
    private readonly automatic: AutomaticService,
  ) {
    super();
  }

  async process(job: Job<GenerateJobData | Record<string, never>>): Promise<unknown> {
    if (job.name === AUTOMATIC_TICK_JOB) return this.automatic.tick();
    await this.generation.run(job.data as GenerateJobData);
    return undefined;
  }
}

/** Worker only: the send tick and one job per draft. Pacing comes from the tick, not from concurrency. */
@Processor(OUTREACH_SEND_QUEUE, { concurrency: 4 })
export class OutreachSendProcessor extends WorkerHost {
  constructor(
    private readonly sending: SendingService,
    private readonly summary: SummaryService,
  ) {
    super();
  }

  async process(job: Job<SendJobData | Record<string, never>>): Promise<unknown> {
    if (job.name === SEND_TICK_JOB) return this.sending.tick();
    if (job.name === SUMMARY_TICK_JOB) return this.summary.tick();
    if (job.name === SEND_DRAFT_JOB) return this.sending.send((job.data as SendJobData).draftId);
    return undefined;
  }
}

/** Worker only: the sync tick and one job per mailbox. */
@Processor(OUTREACH_SYNC_QUEUE, { concurrency: 2 })
export class OutreachSyncProcessor extends WorkerHost {
  constructor(private readonly sync: SyncService) {
    super();
  }

  async process(job: Job<SyncJobData | Record<string, never>>): Promise<unknown> {
    if (job.name === SYNC_TICK_JOB) return this.sync.tick();
    if (job.name === SYNC_MAILBOX_JOB) return this.sync.sync((job.data as SyncJobData).mailboxId);
    return undefined;
  }
}

/**
 * Worker only: registers the repeatable ticks. upsertJobScheduler is idempotent, so every worker replica can call it
 * on start and BullMQ still runs each tick once per interval.
 */
@Injectable()
export class OutreachSchedules implements OnApplicationBootstrap {
  private readonly logger = new Logger(OutreachSchedules.name);

  constructor(
    @InjectQueue(OUTREACH_DRAFTS_QUEUE) private readonly draftsQueue: Queue,
    @InjectQueue(OUTREACH_SEND_QUEUE) private readonly sendQueue: Queue,
    @InjectQueue(OUTREACH_SYNC_QUEUE) private readonly syncQueue: Queue,
    private readonly providers: ProvidersConfigService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const { sync_every_minutes, enabled } = this.providers.config.outreach.gmail;
    const { draft_every_minutes } = this.providers.config.outreach.automatic;
    const opts = { removeOnComplete: 50, removeOnFail: 50 };
    await this.sendQueue.upsertJobScheduler(
      SEND_TICK_JOB,
      { every: 60_000 },
      { name: SEND_TICK_JOB, data: {}, opts },
    );
    await this.syncQueue.upsertJobScheduler(
      SYNC_TICK_JOB,
      { every: sync_every_minutes * 60_000 },
      { name: SYNC_TICK_JOB, data: {}, opts },
    );
    await this.draftsQueue.upsertJobScheduler(
      AUTOMATIC_TICK_JOB,
      { every: draft_every_minutes * 60_000 },
      { name: AUTOMATIC_TICK_JOB, data: {}, opts },
    );
    await this.sendQueue.upsertJobScheduler(
      SUMMARY_TICK_JOB,
      { every: 15 * 60_000 },
      { name: SUMMARY_TICK_JOB, data: {}, opts },
    );
    this.logger.log(
      `Outreach ticks registered (sending ${enabled ? "on" : "off"}, sync every ${sync_every_minutes} min)`,
    );
  }
}
