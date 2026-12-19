import { Inject, Injectable } from "@nestjs/common";
import { AuditService } from "@core/audit";
import { ConflictError, NotFoundError, ValidationError } from "@core/error";
import { ProjectsService } from "@domains/projects";
import { abResult, type AbResult } from "../domain/ab-test.js";
import type { Campaign, CampaignInput, Variant } from "../domain/campaign.js";
import { unknownFields } from "../domain/render.js";
import type { CampaignView } from "../domain/views.js";
import { OUTREACH_REPOSITORY } from "../outreach.tokens.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";

/** Outreach campaigns: what to send, from whom, how often. Sending itself is Task 5.5; automatic mode is 5.6. */
@Injectable()
export class CampaignsService {
  constructor(
    @Inject(OUTREACH_REPOSITORY) private readonly repo: OutreachRepository,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
  ) {}

  list(projectSlug?: string): Promise<CampaignView[]> {
    return this.repo.listCampaigns(projectSlug);
  }

  async get(id: string): Promise<CampaignView> {
    const c = await this.find(id);
    return { ...c, counts: await this.repo.countsFor(id) };
  }

  async find(id: string): Promise<Campaign> {
    const c = await this.repo.findCampaign(id);
    if (!c) throw new NotFoundError("Campaign", id);
    return c;
  }

  async create(projectSlug: string, input: CampaignInput, actor: string | null): Promise<CampaignView> {
    const senderName = await this.validate(projectSlug, input);
    if (await this.repo.findCampaignByName(projectSlug, input.name))
      throw new ConflictError(`A campaign named "${input.name}" already exists`);
    const c = await this.repo.createCampaign({ ...input, projectSlug, senderName, createdBy: actor });
    await this.audit.record({
      actor,
      action: "outreach.campaign.create",
      entityType: "OutreachCampaign",
      entityId: c.id,
      after: c,
    });
    return this.get(c.id);
  }

  async update(id: string, input: Partial<CampaignInput>, actor: string | null): Promise<CampaignView> {
    const before = await this.find(id);
    const merged = { ...before, ...input };
    const senderName = await this.validate(before.projectSlug, merged);
    if (
      input.name &&
      input.name !== before.name &&
      (await this.repo.findCampaignByName(before.projectSlug, input.name))
    )
      throw new ConflictError(`A campaign named "${input.name}" already exists`);
    const after = await this.repo.updateCampaign(id, { ...input, senderName });
    await this.audit.record({
      actor,
      action: "outreach.campaign.update",
      entityType: "OutreachCampaign",
      entityId: id,
      before,
      after,
    });
    return this.get(id);
  }

  /** Active campaigns can create drafts. The postal address must be in the project config first (CAN-SPAM). */
  async setStatus(id: string, status: "active" | "paused", actor: string | null): Promise<CampaignView> {
    const before = await this.find(id);
    if (status === "active") {
      const { postal_address } = (await this.projects.getConfig(before.projectSlug)).outreach;
      if (!postal_address.trim())
        throw new ValidationError(
          "Add warehousejobs.com's postal address (outreach.postal_address in the project config) before activating: every email must carry it",
          {
            field: "postal_address",
          },
        );
      await this.validate(before.projectSlug, before);
    }
    const after = await this.repo.updateCampaign(id, { status, pausedReason: null });
    await this.audit.record({
      actor,
      action: `outreach.campaign.${status === "active" ? "activate" : "pause"}`,
      entityType: "OutreachCampaign",
      entityId: id,
      before,
      after,
    });
    return this.get(id);
  }

  async results(id: string): Promise<AbResult & { abTestActive: boolean; abWinner: Variant | null }> {
    const c = await this.find(id);
    const s = await this.repo.variantStats(id);
    return { ...abResult(s.A, s.B), abTestActive: c.abTestActive, abWinner: c.abWinner };
  }

  /** Super admin: stop splitting; every new draft uses the winning variant. */
  async endAbTest(id: string, winner: Variant, actor: string | null): Promise<CampaignView> {
    const before = await this.find(id);
    const after = await this.repo.updateCampaign(id, { abTestActive: false, abWinner: winner });
    await this.audit.record({
      actor,
      action: "outreach.campaign.end_ab_test",
      entityType: "OutreachCampaign",
      entityId: id,
      before,
      after,
    });
    return this.get(id);
  }

  /** Checks a campaign against the project's senders and the merge fields; returns the sender's display name. */
  private async validate(projectSlug: string, c: CampaignInput): Promise<string> {
    const { senders } = (await this.projects.getConfig(projectSlug)).outreach;
    const sender = senders.find((s) => s.email.toLowerCase() === c.senderEmail.toLowerCase());
    if (!sender)
      throw new ValidationError(
        `Sender must be one of the project's senders: ${senders.map((s) => s.email).join(", ") || "none configured"}`,
        { field: "senderEmail" },
      );
    const unknown = [...unknownFields(c.subjectTemplate), ...unknownFields(c.bodyTemplate)];
    if (unknown.length)
      throw new ValidationError(`Unknown merge field(s): ${unknown.map((f) => `{{${f}}}`).join(", ")}`, {
        field: "bodyTemplate",
      });
    if (c.sendStartHour >= c.sendEndHour)
      throw new ValidationError("The send window must start before it ends", { field: "sendStartHour" });
    if (!c.sendDays.length) throw new ValidationError("Pick at least one send day", { field: "sendDays" });
    return sender.name;
  }
}
