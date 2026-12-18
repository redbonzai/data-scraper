import type { VariantStats } from "../domain/ab-test.js";
import type { Campaign, CampaignInput, CampaignStatus, Variant } from "../domain/campaign.js";
import type {
  Call,
  CallOutcome,
  CampaignView,
  Draft,
  DraftFilter,
  DraftStatus,
  NewCall,
  NewDraft,
} from "../domain/views.js";

export abstract class OutreachRepository {
  abstract createCampaign(
    c: CampaignInput & { projectSlug: string; senderName: string; createdBy: string | null },
  ): Promise<Campaign>;
  abstract updateCampaign(
    id: string,
    data: Partial<
      CampaignInput & {
        senderName: string;
        status: CampaignStatus;
        abTestActive: boolean;
        abWinner: Variant | null;
      }
    >,
  ): Promise<Campaign>;
  abstract findCampaign(id: string): Promise<Campaign | null>;
  abstract findCampaignByName(projectSlug: string, name: string): Promise<Campaign | null>;
  abstract listCampaigns(projectSlug?: string): Promise<CampaignView[]>;
  abstract countsFor(campaignId: string): Promise<CampaignView["counts"]>;

  /** Addresses (lower case) already drafted in this campaign. */
  abstract draftedEmails(campaignId: string): Promise<Set<string>>;
  /** Of these addresses, the ones sent anything since `since`, in any campaign. */
  abstract emailedSince(emails: string[], since: Date): Promise<Set<string>>;
  /** Of these addresses, the ones that ever replied. */
  abstract everReplied(emails: string[]): Promise<Set<string>>;
  abstract createDraft(d: NewDraft): Promise<Draft>;
  abstract findDraft(id: string): Promise<Draft | null>;
  abstract listDrafts(f: DraftFilter, skip: number, take: number): Promise<{ rows: Draft[]; total: number }>;
  abstract updateDraft(
    id: string,
    data: Partial<Pick<Draft, "subject" | "body" | "status" | "reviewedBy" | "reviewedAt" | "rejectReason">>,
  ): Promise<Draft>;
  abstract recordClick(id: string, at: Date): Promise<void>;
  abstract markUnsubscribed(id: string, at: Date): Promise<void>;
  abstract variantStats(campaignId: string): Promise<{ A: VariantStats; B: VariantStats }>;

  abstract knownPhones(campaignId: string): Promise<Set<string>>;
  abstract createCall(c: NewCall): Promise<Call>;
  abstract findCall(id: string): Promise<Call | null>;
  abstract listCalls(
    f: { campaignId?: string; outcome?: CallOutcome | "open" },
    skip: number,
    take: number,
  ): Promise<{ rows: Call[]; total: number }>;
  abstract updateCall(
    id: string,
    data: {
      outcome: CallOutcome | null;
      notes: string | null;
      calledBy: string | null;
      calledAt: Date | null;
    },
  ): Promise<Call>;
}

export type { DraftStatus };
