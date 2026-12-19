import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import type { Queue } from "bullmq";
import { AuditService } from "@core/audit";
import { ConflictError } from "@core/error";
import { AUTOMATIC_REVIEWER } from "../domain/automatic.js";
import type { Campaign, Generation } from "../domain/campaign.js";
import type { CampaignView } from "../domain/views.js";
import { OUTREACH_CLOCK, OUTREACH_DRAFTS_QUEUE, OUTREACH_REPOSITORY } from "../outreach.tokens.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";
import { CampaignsService } from "./campaigns.service.js";
import { DraftsService } from "./drafts.service.js";

export interface GenerateJobData {
  campaignId: string;
  actor: string | null;
}

/** How long a queued or running generation blocks another request before it is treated as stuck. */
const STUCK_AFTER_MS = 30 * 60_000;

/**
 * Draft generation runs in the worker: it walks every fresh posting and may call Claude per draft, which is too slow
 * for an HTTP request. The request queues one job per campaign and returns; the campaign's `generation` shows progress.
 */
@Injectable()
export class DraftGenerationService {
  private readonly logger = new Logger(DraftGenerationService.name);

  constructor(
    @Inject(OUTREACH_REPOSITORY) private readonly repo: OutreachRepository,
    @InjectQueue(OUTREACH_DRAFTS_QUEUE) private readonly queue: Queue,
    private readonly campaigns: CampaignsService,
    private readonly drafts: DraftsService,
    private readonly audit: AuditService,
    @Optional() @Inject(OUTREACH_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  async request(campaignId: string, actor: string | null): Promise<CampaignView> {
    const c = await this.campaigns.find(campaignId);
    if (c.status !== "active") throw new ConflictError("Activate the campaign before creating drafts");
    const g = c.generation;
    if (
      g &&
      (g.status === "queued" || g.status === "running") &&
      this.now().getTime() - Date.parse(g.requestedAt) < STUCK_AFTER_MS
    )
      throw new ConflictError("Drafts are already being created for this campaign");
    const generation: Generation = {
      status: "queued",
      requestedBy: actor,
      requestedAt: this.now().toISOString(),
      finishedAt: null,
      result: null,
      error: null,
    };
    await this.repo.updateCampaign(campaignId, { generation });
    await this.queue.add("generate", { campaignId, actor } satisfies GenerateJobData, {
      jobId: `generate-${campaignId}-${Date.parse(generation.requestedAt)}`,
      attempts: 1, // a failed run is shown to the admin, who can run it again; drafts already made are kept
      removeOnComplete: true,
      removeOnFail: 100,
    });
    await this.audit.record({
      actor,
      action: "outreach.drafts.request",
      entityType: "OutreachCampaign",
      entityId: campaignId,
    });
    return this.campaigns.get(campaignId);
  }

  /**
   * Automatic mode: queues a generation for this time slot. The job id includes the slot, so several worker replicas
   * running the same tick queue it once. Skipped while a previous run is still going.
   */
  async requestAutomatic(c: Campaign, slot: number): Promise<boolean> {
    const g = c.generation;
    if (
      g &&
      (g.status === "queued" || g.status === "running") &&
      this.now().getTime() - Date.parse(g.requestedAt) < STUCK_AFTER_MS
    )
      return false;
    const generation: Generation = {
      status: "queued",
      requestedBy: AUTOMATIC_REVIEWER,
      requestedAt: this.now().toISOString(),
      finishedAt: null,
      result: null,
      error: null,
    };
    await this.repo.updateCampaign(c.id, { generation });
    await this.queue.add(
      "generate",
      { campaignId: c.id, actor: AUTOMATIC_REVIEWER } satisfies GenerateJobData,
      {
        jobId: `auto-generate-${c.id}-${slot}`,
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );
    return true;
  }

  /** Worker: runs one generation and records the outcome on the campaign. */
  async run(data: GenerateJobData): Promise<void> {
    const c = await this.campaigns.find(data.campaignId);
    const base = c.generation ?? {
      status: "queued" as const,
      requestedBy: data.actor,
      requestedAt: this.now().toISOString(),
      finishedAt: null,
      result: null,
      error: null,
    };
    await this.repo.updateCampaign(c.id, { generation: { ...base, status: "running" } });
    try {
      const result = await this.drafts.generate(c.id, data.actor);
      await this.repo.updateCampaign(c.id, {
        generation: { ...base, status: "done", result, finishedAt: this.now().toISOString(), error: null },
      });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.logger.warn(`Draft generation failed for campaign ${c.id}: ${error}`);
      await this.repo.updateCampaign(c.id, {
        generation: {
          ...base,
          status: "failed",
          finishedAt: this.now().toISOString(),
          error: error.slice(0, 300),
        },
      });
    }
  }
}
