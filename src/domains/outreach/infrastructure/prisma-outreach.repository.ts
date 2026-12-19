import { Injectable } from "@nestjs/common";
import { PrismaService } from "@core/database";
import { Prisma } from "@core/database/prisma-client";
import type { VariantStats } from "../domain/ab-test.js";
import { AUTOMATIC_REVIEWER, type OutcomeStats } from "../domain/automatic.js";
import type {
  Campaign,
  CampaignInput,
  CampaignStatus,
  Generation,
  OutreachMode,
  Variant,
} from "../domain/campaign.js";
import type { DraftJob } from "../domain/render.js";
import type {
  Call,
  CallOutcome,
  CampaignView,
  Draft,
  DraftFilter,
  Mailbox,
  MailboxStatus,
  NewCall,
  NewDraft,
} from "../domain/views.js";
import { MailboxRepository, OutreachRepository } from "../repositories/outreach.repository.js";

const json = (v: unknown) => JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const toCampaign = (r: Prisma.OutreachCampaignGetPayload<object>): Campaign => ({
  ...r,
  generation: (r.generation as unknown as Generation | null) ?? null,
});
const toDraft = (r: Prisma.OutreachDraftGetPayload<object>): Draft => ({
  ...r,
  jobs: r.jobs as unknown as DraftJob[],
});
const toCall = (r: Prisma.OutreachCallGetPayload<object>): Call => ({
  ...r,
  jobs: r.jobs as unknown as DraftJob[],
});
const emptyCounts = (): CampaignView["counts"] => ({
  pending: 0,
  approved: 0,
  rejected: 0,
  sending: 0,
  sent: 0,
  failed: 0,
  cancelled: 0,
  replied: 0,
  bounced: 0,
  unsubscribed: 0,
  clicked: 0,
  calls: 0,
  callsDone: 0,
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
        pausedReason: string | null;
        generation: Generation | null;
        mode: OutreachMode;
        automaticSince: Date | null;
        automaticBy: string | null;
      }
    >,
  ): Promise<Campaign> {
    const { generation, ...rest } = data;
    return toCampaign(
      await this.prisma.outreachCampaign.update({
        where: { id },
        data: {
          ...rest,
          ...(generation !== undefined ? { generation: generation ? json(generation) : Prisma.DbNull } : {}),
        },
      }),
    );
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
      take: 200,
    });
    const counts = await this.countsForMany(rows.map((r) => r.id));
    return rows.map((r) => ({ ...toCampaign(r), counts: counts.get(r.id) ?? emptyCounts() }));
  }

  async countsFor(campaignId: string): Promise<CampaignView["counts"]> {
    return (await this.countsForMany([campaignId])).get(campaignId) ?? emptyCounts();
  }

  /** Draft and call counts for many campaigns in three grouped queries (no query per campaign). */
  private async countsForMany(ids: string[]): Promise<Map<string, CampaignView["counts"]>> {
    const out = new Map<string, CampaignView["counts"]>();
    if (!ids.length) return out;
    const where = { campaignId: { in: ids } };
    const flag = (field: "repliedAt" | "bouncedAt" | "unsubscribedAt" | "firstClickAt") =>
      this.prisma.outreachDraft.groupBy({
        by: ["campaignId"],
        where: { ...where, [field]: { not: null } },
        _count: { _all: true },
      });
    const [drafts, calls, callsDone, replied, bounced, unsubscribed, clicked] = await Promise.all([
      this.prisma.outreachDraft.groupBy({ by: ["campaignId", "status"], where, _count: { _all: true } }),
      this.prisma.outreachCall.groupBy({ by: ["campaignId"], where, _count: { _all: true } }),
      this.prisma.outreachCall.groupBy({
        by: ["campaignId"],
        where: { ...where, outcome: { not: null } },
        _count: { _all: true },
      }),
      flag("repliedAt"),
      flag("bouncedAt"),
      flag("unsubscribedAt"),
      flag("firstClickAt"),
    ]);
    const get = (id: string) => {
      let c = out.get(id);
      if (!c) out.set(id, (c = emptyCounts()));
      return c;
    };
    for (const d of drafts) {
      const c = get(d.campaignId);
      if (d.status in c) c[d.status as keyof CampaignView["counts"]] = d._count._all;
    }
    for (const r of calls) get(r.campaignId).calls = r._count._all;
    for (const r of callsDone) get(r.campaignId).callsDone = r._count._all;
    for (const r of replied) get(r.campaignId).replied = r._count._all;
    for (const r of bounced) get(r.campaignId).bounced = r._count._all;
    for (const r of unsubscribed) get(r.campaignId).unsubscribed = r._count._all;
    for (const r of clicked) get(r.campaignId).clicked = r._count._all;
    return out;
  }

  async draftedEmails(campaignId: string): Promise<Set<string>> {
    const rows = await this.prisma.outreachDraft.findMany({
      where: { campaignId },
      select: { contactEmail: true },
    });
    return new Set(rows.map((r) => r.contactEmail));
  }

  async emailedSince(emails: string[], since: Date, exceptDraftId?: string): Promise<Set<string>> {
    if (!emails.length) return new Set();
    const rows = await this.prisma.outreachDraft.findMany({
      where: {
        contactEmail: { in: emails },
        sentAt: { gte: since },
        ...(exceptDraftId ? { id: { not: exceptDraftId } } : {}),
      },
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

  async createDraft(d: NewDraft): Promise<Draft | null> {
    // skipDuplicates: two generation jobs (or replicas) racing for the same contact create one draft, not an error.
    const { count } = await this.prisma.outreachDraft.createMany({
      data: [{ ...d, jobs: json(d.jobs) }],
      skipDuplicates: true,
    });
    if (!count) return null;
    const r = await this.prisma.outreachDraft.findUnique({ where: { id: d.id } });
    return r ? toDraft(r) : null;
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

  async createCall(c: NewCall): Promise<Call | null> {
    const { count } = await this.prisma.outreachCall.createMany({
      data: [{ ...c, jobs: json(c.jobs) }],
      skipDuplicates: true,
    });
    if (!count) return null;
    const r = await this.prisma.outreachCall.findUnique({
      where: { campaignId_phone: { campaignId: c.campaignId, phone: c.phone } },
    });
    return r ? toCall(r) : null;
  }

  // --- Sending

  async activeCampaigns(): Promise<Campaign[]> {
    return (await this.prisma.outreachCampaign.findMany({ where: { status: "active" }, take: 500 })).map(
      toCampaign,
    );
  }

  sentByCampaignSince(campaignId: string, since: Date): Promise<number> {
    return this.prisma.outreachDraft.count({ where: { campaignId, sentAt: { gte: since } } });
  }

  sentBySenderSince(senderEmail: string, since: Date): Promise<number> {
    return this.prisma.outreachDraft.count({
      where: {
        sentAt: { gte: since },
        campaign: { senderEmail: { equals: senderEmail, mode: "insensitive" } },
      },
    });
  }

  async nextApproved(campaignId: string): Promise<Draft | null> {
    const r = await this.prisma.outreachDraft.findFirst({
      where: { campaignId, status: "approved" },
      orderBy: [{ reviewedAt: "asc" }, { id: "asc" }],
    });
    return r ? toDraft(r) : null;
  }

  async claimForSending(id: string, messageIdHeader: string): Promise<boolean> {
    const { count } = await this.prisma.outreachDraft.updateMany({
      where: { id, status: "approved" },
      data: { status: "sending", messageIdHeader, sendAttempts: { increment: 1 }, lastError: null },
    });
    return count === 1;
  }

  async markSent(
    id: string,
    d: { sentAt: Date; gmailMessageId: string; gmailThreadId: string },
  ): Promise<void> {
    await this.prisma.outreachDraft.update({
      where: { id },
      data: { ...d, status: "sent", lastError: null },
    });
  }

  async endSendAttempt(
    id: string,
    status: "approved" | "failed" | "cancelled",
    reason: string,
  ): Promise<void> {
    await this.prisma.outreachDraft.updateMany({
      where: { id, status: "sending" },
      data: {
        status,
        lastError: reason.slice(0, 500),
        ...(status === "cancelled" ? { rejectReason: reason.slice(0, 300) } : {}),
      },
    });
  }

  async findSentByThread(threadId: string): Promise<Draft | null> {
    const r = await this.prisma.outreachDraft.findFirst({
      where: { gmailThreadId: threadId, status: "sent" },
    });
    return r ? toDraft(r) : null;
  }

  async markReplied(id: string, at: Date): Promise<boolean> {
    return (
      (
        await this.prisma.outreachDraft.updateMany({
          where: { id, repliedAt: null },
          data: { repliedAt: at },
        })
      ).count === 1
    );
  }

  async markBounced(id: string, at: Date): Promise<boolean> {
    return (
      (
        await this.prisma.outreachDraft.updateMany({
          where: { id, bouncedAt: null },
          data: { bouncedAt: at },
        })
      ).count === 1
    );
  }

  async markComplained(id: string, at: Date): Promise<void> {
    await this.prisma.outreachDraft.updateMany({
      where: { id, complainedAt: null },
      data: { complainedAt: at },
    });
  }

  personApprovedSends(campaignId: string): Promise<number> {
    return this.prisma.outreachDraft.count({
      where: {
        campaignId,
        sentAt: { not: null },
        reviewedBy: { not: null },
        NOT: { reviewedBy: AUTOMATIC_REVIEWER },
      },
    });
  }

  async outcomeStats(campaignId: string): Promise<OutcomeStats> {
    const base = { campaignId, sentAt: { not: null } };
    const [sent, bounced, replied, unsubscribed] = await Promise.all([
      this.prisma.outreachDraft.count({ where: base }),
      this.prisma.outreachDraft.count({ where: { ...base, bouncedAt: { not: null } } }),
      this.prisma.outreachDraft.count({ where: { ...base, repliedAt: { not: null } } }),
      this.prisma.outreachDraft.count({ where: { ...base, unsubscribedAt: { not: null } } }),
    ]);
    return { sent, bounced, replied, unsubscribed };
  }

  async revertAutomaticApprovals(campaignId: string): Promise<number> {
    const { count } = await this.prisma.outreachDraft.updateMany({
      where: { campaignId, status: "approved", reviewedBy: AUTOMATIC_REVIEWER },
      data: { status: "pending", reviewedBy: null, reviewedAt: null },
    });
    return count;
  }

  async automaticCampaigns(): Promise<Campaign[]> {
    return (
      await this.prisma.outreachCampaign.findMany({
        where: { status: "active", mode: "automatic" },
        take: 500,
      })
    ).map(toCampaign);
  }

  async campaignsOfSender(senderEmail: string): Promise<Campaign[]> {
    return (
      await this.prisma.outreachCampaign.findMany({
        where: { senderEmail: { equals: senderEmail, mode: "insensitive" } },
        take: 200,
      })
    ).map(toCampaign);
  }

  async dayStats(
    campaignIds: string[],
    since: Date,
  ): Promise<
    {
      campaignId: string;
      variant: Variant;
      sent: number;
      replied: number;
      unsubscribed: number;
      bounced: number;
    }[]
  > {
    if (!campaignIds.length) return [];
    const count = (field: "sentAt" | "repliedAt" | "unsubscribedAt" | "bouncedAt") =>
      this.prisma.outreachDraft.groupBy({
        by: ["campaignId", "variant"],
        where: { campaignId: { in: campaignIds }, [field]: { gte: since } },
        _count: { _all: true },
      });
    const [sent, replied, unsubscribed, bounced] = await Promise.all([
      count("sentAt"),
      count("repliedAt"),
      count("unsubscribedAt"),
      count("bouncedAt"),
    ]);
    const rows = new Map<
      string,
      {
        campaignId: string;
        variant: Variant;
        sent: number;
        replied: number;
        unsubscribed: number;
        bounced: number;
      }
    >();
    const add = (
      list: { campaignId: string; variant: Variant; _count: { _all: number } }[],
      key: "sent" | "replied" | "unsubscribed" | "bounced",
    ) => {
      for (const r of list) {
        const k = `${r.campaignId}|${r.variant}`;
        const row = rows.get(k) ?? {
          campaignId: r.campaignId,
          variant: r.variant,
          sent: 0,
          replied: 0,
          unsubscribed: 0,
          bounced: 0,
        };
        row[key] = r._count._all;
        rows.set(k, row);
      }
    };
    add(sent, "sent");
    add(replied, "replied");
    add(unsubscribed, "unsubscribed");
    add(bounced, "bounced");
    return [...rows.values()];
  }

  async sendStats(campaignId: string): Promise<{ sent: number; bounced: number }> {
    const [sent, bounced] = await Promise.all([
      this.prisma.outreachDraft.count({ where: { campaignId, sentAt: { not: null } } }),
      this.prisma.outreachDraft.count({ where: { campaignId, bouncedAt: { not: null } } }),
    ]);
    return { sent, bounced };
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

const toMailbox = ({ refreshTokenEncrypted: _t, ...r }: Prisma.OutreachMailboxGetPayload<object>): Mailbox =>
  r;

@Injectable()
export class PrismaMailboxRepository extends MailboxRepository {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async list(): Promise<Mailbox[]> {
    return (await this.prisma.outreachMailbox.findMany({ orderBy: { email: "asc" }, take: 100 })).map(
      toMailbox,
    );
  }

  async find(id: string): Promise<Mailbox | null> {
    const r = await this.prisma.outreachMailbox.findUnique({ where: { id } });
    return r ? toMailbox(r) : null;
  }

  async findByEmail(email: string): Promise<Mailbox | null> {
    const r = await this.prisma.outreachMailbox.findUnique({ where: { email: email.toLowerCase() } });
    return r ? toMailbox(r) : null;
  }

  async connect(d: {
    email: string;
    refreshTokenEncrypted: string;
    scopes: string[];
    historyId: string;
    connectedBy: string | null;
    connectedAt: Date;
  }): Promise<Mailbox> {
    const data = { ...d, email: d.email.toLowerCase(), status: "connected" as const, lastError: null };
    return toMailbox(
      await this.prisma.outreachMailbox.upsert({ where: { email: data.email }, create: data, update: data }),
    );
  }

  async update(
    id: string,
    d: Partial<{
      status: MailboxStatus;
      refreshTokenEncrypted: string | null;
      historyId: string | null;
      lastSentAt: Date;
      lastSyncAt: Date;
      lastError: string | null;
    }>,
  ): Promise<Mailbox> {
    return toMailbox(await this.prisma.outreachMailbox.update({ where: { id }, data: d }));
  }

  async claimSummary(id: string, day: string): Promise<boolean> {
    const { count } = await this.prisma.outreachMailbox.updateMany({
      where: { id, OR: [{ lastSummaryDay: null }, { lastSummaryDay: { not: day } }] },
      data: { lastSummaryDay: day },
    });
    return count === 1;
  }

  async tokenOf(id: string): Promise<string | null> {
    const r = await this.prisma.outreachMailbox.findUnique({
      where: { id },
      select: { refreshTokenEncrypted: true, status: true },
    });
    return r?.status === "connected" ? r.refreshTokenEncrypted : null;
  }
}
