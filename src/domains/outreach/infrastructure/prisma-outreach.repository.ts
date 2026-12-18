import { Injectable } from "@nestjs/common";
import { PrismaService } from "@core/database";
import type { Prisma } from "@core/database/prisma-client";
import type { VariantStats } from "../domain/ab-test.js";
import type { Campaign, CampaignInput, CampaignStatus, Variant } from "../domain/campaign.js";
import type { DraftJob } from "../domain/render.js";
import type {
  Call,
  CallOutcome,
  CampaignView,
  Draft,
  DraftFilter,
  NewCall,
  NewDraft,
} from "../domain/views.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const toCampaign = (r: Prisma.OutreachCampaignGetPayload<object>): Campaign => ({ ...r });
const toDraft = ({
  gmailMessageId: _m,
  gmailThreadId: _t,
  ...r
}: Prisma.OutreachDraftGetPayload<object>): Draft => ({
  ...r,
  jobs: r.jobs as unknown as DraftJob[],
});
const toCall = (r: Prisma.OutreachCallGetPayload<object>): Call => ({
  ...r,
  jobs: r.jobs as unknown as DraftJob[],
});
const emptyStats = (): VariantStats => ({
  drafts: 0,
  approved: 0,
  sent: 0,
  replied: 0,
  clicked: 0,
  unsubscribed: 0,
  bounced: 0,
});

@Injectable()
export class PrismaOutreachRepository extends OutreachRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async createCampaign(
    c: CampaignInput & { projectSlug: string; senderName: string; createdBy: string | null },
  ): Promise<Campaign> {
    return toCampaign(await this.prisma.outreachCampaign.create({ data: c }));
  }

  async updateCampaign(
    id: string,
    data: Partial<
      CampaignInput & {
        senderName: string;
        status: CampaignStatus;
        abTestActive: boolean;
        abWinner: Variant | null;
      }
    >,
  ): Promise<Campaign> {
    return toCampaign(await this.prisma.outreachCampaign.update({ where: { id }, data }));
  }

  async findCampaign(id: string): Promise<Campaign | null> {
    const r = await this.prisma.outreachCampaign.findUnique({ where: { id } });
    return r ? toCampaign(r) : null;
  }

  async findCampaignByName(projectSlug: string, name: string): Promise<Campaign | null> {
    const r = await this.prisma.outreachCampaign.findUnique({
      where: { projectSlug_name: { projectSlug, name } },
    });
    return r ? toCampaign(r) : null;
  }

  async listCampaigns(projectSlug?: string): Promise<CampaignView[]> {
    const rows = await this.prisma.outreachCampaign.findMany({
      where: projectSlug ? { projectSlug } : {},
      orderBy: { createdAt: "desc" },
    });
    return Promise.all(rows.map(async (r) => ({ ...toCampaign(r), counts: await this.countsFor(r.id) })));
  }

  async countsFor(campaignId: string): Promise<CampaignView["counts"]> {
    const [byStatus, calls, callsDone] = await Promise.all([
      this.prisma.outreachDraft.groupBy({ by: ["status"], where: { campaignId }, _count: { _all: true } }),
      this.prisma.outreachCall.count({ where: { campaignId } }),
      this.prisma.outreachCall.count({ where: { campaignId, outcome: { not: null } } }),
    ]);
    const n = (s: string) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    return {
      pending: n("pending"),
      approved: n("approved"),
      rejected: n("rejected"),
      sent: n("sent"),
      cancelled: n("cancelled"),
      calls,
      callsDone,
    };
  }

  async draftedEmails(campaignId: string): Promise<Set<string>> {
    const rows = await this.prisma.outreachDraft.findMany({
      where: { campaignId },
      select: { contactEmail: true },
    });
    return new Set(rows.map((r) => r.contactEmail));
  }

  async emailedSince(emails: string[], since: Date): Promise<Set<string>> {
    if (!emails.length) return new Set();
    const rows = await this.prisma.outreachDraft.findMany({
      where: { contactEmail: { in: emails }, sentAt: { gte: since } },
      select: { contactEmail: true },
    });
    return new Set(rows.map((r) => r.contactEmail));
  }

  async everReplied(emails: string[]): Promise<Set<string>> {
    if (!emails.length) return new Set();
    const rows = await this.prisma.outreachDraft.findMany({
      where: { contactEmail: { in: emails }, repliedAt: { not: null } },
      select: { contactEmail: true },
    });
    return new Set(rows.map((r) => r.contactEmail));
  }

  async createDraft(d: NewDraft): Promise<Draft> {
    return toDraft(await this.prisma.outreachDraft.create({ data: { ...d, jobs: json(d.jobs) } }));
  }

  async findDraft(id: string): Promise<Draft | null> {
    const r = await this.prisma.outreachDraft.findUnique({ where: { id } });
    return r ? toDraft(r) : null;
  }

  async listDrafts(f: DraftFilter, skip: number, take: number): Promise<{ rows: Draft[]; total: number }> {
    const where: Prisma.OutreachDraftWhereInput = {
      ...(f.campaignId ? { campaignId: f.campaignId } : {}),
      ...(f.status ? { status: f.status } : {}),
      ...(f.variant ? { variant: f.variant } : {}),
      ...(f.q
        ? {
            OR: [
              { companyName: { contains: f.q, mode: "insensitive" } },
              { contactEmail: { contains: f.q.toLowerCase() } },
              { contactName: { contains: f.q, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.outreachDraft.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip,
        take,
      }),
      this.prisma.outreachDraft.count({ where }),
    ]);
    return { rows: rows.map(toDraft), total };
  }

  async updateDraft(
    id: string,
    data: Partial<Pick<Draft, "subject" | "body" | "status" | "reviewedBy" | "reviewedAt" | "rejectReason">>,
  ): Promise<Draft> {
    return toDraft(await this.prisma.outreachDraft.update({ where: { id }, data }));
  }

  async recordClick(id: string, at: Date): Promise<void> {
    await this.prisma.outreachDraft.update({ where: { id }, data: { mediaKitClicks: { increment: 1 } } });
    await this.prisma.outreachDraft.updateMany({
      where: { id, firstClickAt: null },
      data: { firstClickAt: at },
    });
  }

  async markUnsubscribed(id: string, at: Date): Promise<void> {
    await this.prisma.outreachDraft.updateMany({
      where: { id, unsubscribedAt: null },
      data: { unsubscribedAt: at },
    });
  }

  async variantStats(campaignId: string): Promise<{ A: VariantStats; B: VariantStats }> {
    const rows = await this.prisma.outreachDraft.findMany({
      where: { campaignId },
      select: {
        variant: true,
        status: true,
        sentAt: true,
        repliedAt: true,
        mediaKitClicks: true,
        unsubscribedAt: true,
        bouncedAt: true,
      },
    });
    const out = { A: emptyStats(), B: emptyStats() };
    for (const r of rows) {
      const s = out[r.variant];
      s.drafts++;
      if (r.status === "approved" || r.status === "sent") s.approved++;
      if (r.sentAt) s.sent++;
      if (r.repliedAt) s.replied++;
      if (r.mediaKitClicks > 0) s.clicked++;
      if (r.unsubscribedAt) s.unsubscribed++;
      if (r.bouncedAt) s.bounced++;
    }
    return out;
  }

  async knownPhones(campaignId: string): Promise<Set<string>> {
    const rows = await this.prisma.outreachCall.findMany({ where: { campaignId }, select: { phone: true } });
    return new Set(rows.map((r) => r.phone));
  }

  async createCall(c: NewCall): Promise<Call> {
    return toCall(await this.prisma.outreachCall.create({ data: { ...c, jobs: json(c.jobs) } }));
  }

  async findCall(id: string): Promise<Call | null> {
    const r = await this.prisma.outreachCall.findUnique({ where: { id } });
    return r ? toCall(r) : null;
  }

  async listCalls(
    f: { campaignId?: string; outcome?: CallOutcome | "open" },
    skip: number,
    take: number,
  ): Promise<{ rows: Call[]; total: number }> {
    const where: Prisma.OutreachCallWhereInput = {
      ...(f.campaignId ? { campaignId: f.campaignId } : {}),
      ...(f.outcome === "open" ? { outcome: null } : f.outcome ? { outcome: f.outcome } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.outreachCall.findMany({
        where,
        orderBy: [{ outcome: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }],
        skip,
        take,
      }),
      this.prisma.outreachCall.count({ where }),
    ]);
    return { rows: rows.map(toCall), total };
  }

  async updateCall(
    id: string,
    data: {
      outcome: CallOutcome | null;
      notes: string | null;
      calledBy: string | null;
      calledAt: Date | null;
    },
  ): Promise<Call> {
    return toCall(await this.prisma.outreachCall.update({ where: { id }, data }));
  }
}
