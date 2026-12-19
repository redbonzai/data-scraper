import { Inject, Injectable, Optional } from "@nestjs/common";
import { AuditService } from "@core/audit";
import { ProvidersConfigService } from "@core/config";
import { ConflictError, ForbiddenError, ValidationError } from "@core/error";
import { automaticReadiness, type Readiness } from "../domain/automatic.js";
import type { OutreachMode } from "../domain/campaign.js";
import type { CampaignView } from "../domain/views.js";
import { OUTREACH_CLOCK, OUTREACH_REPOSITORY } from "../outreach.tokens.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";
import { CampaignsService } from "./campaigns.service.js";
import { DraftGenerationService } from "./draft-generation.service.js";
import { MailboxesService } from "./mailboxes.service.js";
import { SendingService } from "./sending.service.js";

/**
 * Automatic mode (plan.md Task 5.6): a campaign that has proven itself under approval drafts new fresh postings on a
 * schedule and sends them without approval, inside the same window and caps and through the same eligibility checks.
 * Only a super admin can switch it on; anyone can switch it off, at once.
 */
@Injectable()
export class AutomaticService {
  constructor(
    @Inject(OUTREACH_REPOSITORY) private readonly repo: OutreachRepository,
    private readonly campaigns: CampaignsService,
    private readonly generation: DraftGenerationService,
    private readonly mailboxes: MailboxesService,
    private readonly sending: SendingService,
    private readonly providers: ProvidersConfigService,
    private readonly audit: AuditService,
    @Optional() @Inject(OUTREACH_CLOCK) private readonly now: () => Date = () => new Date(),
  ) {}

  /** What a super admin sees before switching: the conditions and the campaign's bounce, reply and unsubscribe rates. */
  async readiness(campaignId: string): Promise<Readiness> {
    const c = await this.campaigns.find(campaignId);
    const cfg = this.providers.config.outreach;
    const [personApprovedSends, stats, mailbox] = await Promise.all([
      this.repo.personApprovedSends(c.id),
      this.repo.outcomeStats(c.id),
      this.mailboxes.findByEmail(c.senderEmail),
    ]);
    return automaticReadiness({
      status: c.status,
      mode: c.mode,
      personApprovedSends,
      minApprovedSends: cfg.automatic.min_approved_sends,
      stats,
      bouncePauseRate: cfg.gmail.bounce_pause_rate,
      sendingEnabled: this.sending.enabled,
      mailboxConnected: mailbox?.status === "connected",
    });
  }

  async setMode(
    campaignId: string,
    mode: OutreachMode,
    admin: { email: string; superAdmin: boolean },
  ): Promise<{ campaign: CampaignView; draftsBackToQueue: number }> {
    const before = await this.campaigns.find(campaignId);
    if (mode === "automatic") {
      if (!admin.superAdmin)
        throw new ForbiddenError("Only a super admin can switch a campaign to automatic");
      const r = await this.readiness(campaignId); // checked again here, not only when the rates were shown
      if (!r.ready)
        throw new ValidationError(`Not ready for automatic mode: ${r.reasons.join("; ")}`, {
          reasons: r.reasons,
        });
      await this.repo.updateCampaign(campaignId, {
        mode: "automatic",
        automaticSince: this.now(),
        automaticBy: admin.email,
      });
      await this.audit.record({
        actor: admin.email,
        action: "outreach.campaign.automatic_on",
        entityType: "OutreachCampaign",
        entityId: campaignId,
        before: { mode: before.mode },
        after: { mode: "automatic", rates: r.rates, personApprovedSends: r.personApprovedSends },
      });
      return { campaign: await this.campaigns.get(campaignId), draftsBackToQueue: 0 };
    }
    if (before.mode === "approval") throw new ConflictError("It is already in approval mode");
    await this.repo.updateCampaign(campaignId, { mode: "approval", automaticSince: null, automaticBy: null });
    const draftsBackToQueue = await this.repo.revertAutomaticApprovals(campaignId);
    await this.audit.record({
      actor: admin.email,
      action: "outreach.campaign.automatic_off",
      entityType: "OutreachCampaign",
      entityId: campaignId,
      before: { mode: "automatic" },
      after: { mode: "approval", draftsBackToQueue },
    });
    return { campaign: await this.campaigns.get(campaignId), draftsBackToQueue };
  }

  /** Worker tick: queues a draft generation for every active automatic campaign, once per slot. */
  async tick(): Promise<{ queued: number }> {
    if (!this.sending.enabled) return { queued: 0 };
    const slot = Math.floor(
      this.now().getTime() / (this.providers.config.outreach.automatic.draft_every_minutes * 60_000),
    );
    let queued = 0;
    for (const c of await this.repo.automaticCampaigns())
      if (await this.generation.requestAutomatic(c, slot)) queued++;
    return { queued };
  }
}
