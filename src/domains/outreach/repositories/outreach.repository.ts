import type { VariantStats } from "../domain/ab-test.js";
import type { OutcomeStats } from "../domain/automatic.js";
import type {
  Campaign,
  CampaignInput,
  CampaignStatus,
  Generation,
  OutreachMode,
  Variant,
} from "../domain/campaign.js";
import type {
  Call,
  CallOutcome,
  CampaignView,
  Draft,
  DraftFilter,
  DraftStatus,
  Mailbox,
  MailboxStatus,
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
        pausedReason: string | null;
        generation: Generation | null;
        mode: OutreachMode;
        automaticSince: Date | null;
        automaticBy: string | null;
      }
    >,
  ): Promise<Campaign>;
  abstract findCampaign(id: string): Promise<Campaign | null>;
  abstract findCampaignByName(projectSlug: string, name: string): Promise<Campaign | null>;
  abstract listCampaigns(projectSlug?: string): Promise<CampaignView[]>;
  abstract countsFor(campaignId: string): Promise<CampaignView["counts"]>;

  /** Addresses (lower case) already drafted in this campaign. */
  abstract draftedEmails(campaignId: string): Promise<Set<string>>;
  /** Of these addresses, the ones sent anything since `since`, in any campaign (optionally ignoring one draft). */
  abstract emailedSince(emails: string[], since: Date, exceptDraftId?: string): Promise<Set<string>>;
  /** Of these addresses, the ones that ever replied. */
  abstract everReplied(emails: string[]): Promise<Set<string>>;
  /** Null when the contact already has a draft in this campaign (unique per campaign and address). */
  abstract createDraft(d: NewDraft): Promise<Draft | null>;
  abstract findDraft(id: string): Promise<Draft | null>;
  abstract listDrafts(f: DraftFilter, skip: number, take: number): Promise<{ rows: Draft[]; total: number }>;
  abstract updateDraft(
    id: string,
    data: Partial<Pick<Draft, "subject" | "body" | "status" | "reviewedBy" | "reviewedAt" | "rejectReason">>,
  ): Promise<Draft>;
  abstract recordClick(id: string, at: Date): Promise<void>;

  // --- Sending (Task 5.5)
  abstract activeCampaigns(): Promise<Campaign[]>;
  /** Emails a campaign sent since `since`. */
  abstract sentByCampaignSince(campaignId: string, since: Date): Promise<number>;
  /** Emails sent from this sender address since `since`, across campaigns. */
  abstract sentBySenderSince(senderEmail: string, since: Date): Promise<number>;
  /** The approved draft waiting longest, or null. */
  abstract nextApproved(campaignId: string): Promise<Draft | null>;
  /** Atomically moves an approved draft to `sending` (true), or leaves it (false: already claimed or not approved). */
  abstract claimForSending(id: string, messageIdHeader: string): Promise<boolean>;
  abstract markSent(
    id: string,
    d: { sentAt: Date; gmailMessageId: string; gmailThreadId: string },
  ): Promise<void>;
  /** Ends a send attempt: back to approved (try later), failed or cancelled, with the reason. */
  abstract endSendAttempt(
    id: string,
    status: "approved" | "failed" | "cancelled",
    reason: string,
  ): Promise<void>;
  abstract findSentByThread(threadId: string): Promise<Draft | null>;
  abstract markReplied(id: string, at: Date): Promise<boolean>;
  abstract markBounced(id: string, at: Date): Promise<boolean>;
  abstract markComplained(id: string, at: Date): Promise<void>;
  abstract sendStats(campaignId: string): Promise<{ sent: number; bounced: number }>;

  // --- Automatic mode and summaries (Task 5.6)
  /** Sent emails whose draft a person approved (not the system). */
  abstract personApprovedSends(campaignId: string): Promise<number>;
  abstract outcomeStats(campaignId: string): Promise<OutcomeStats>;
  /** Puts unsent drafts the system approved back in the approval queue. Returns how many. */
  abstract revertAutomaticApprovals(campaignId: string): Promise<number>;
  abstract automaticCampaigns(): Promise<Campaign[]>;
  /** Campaigns sending from this address, any status. */
  abstract campaignsOfSender(senderEmail: string): Promise<Campaign[]>;
  /** Per campaign and variant: what happened since `since` (sent, replied, unsubscribed, bounced). */
  abstract dayStats(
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
  >;
  abstract markUnsubscribed(id: string, at: Date): Promise<void>;
  abstract variantStats(campaignId: string): Promise<{ A: VariantStats; B: VariantStats }>;

  abstract knownPhones(campaignId: string): Promise<Set<string>>;
  /** Null when the number is already on this campaign's call list. */
  abstract createCall(c: NewCall): Promise<Call | null>;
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

/** Mailboxes. The refresh token is stored encrypted; only `tokenOf` returns it (still encrypted). */
export abstract class MailboxRepository {
  abstract list(): Promise<Mailbox[]>;
  abstract find(id: string): Promise<Mailbox | null>;
  abstract findByEmail(email: string): Promise<Mailbox | null>;
  abstract connect(d: {
    email: string;
    refreshTokenEncrypted: string;
    scopes: string[];
    historyId: string;
    connectedBy: string | null;
    connectedAt: Date;
  }): Promise<Mailbox>;
  abstract update(
    id: string,
    d: Partial<{
      status: MailboxStatus;
      refreshTokenEncrypted: string | null;
      historyId: string | null;
      lastSentAt: Date;
      lastSyncAt: Date;
      lastError: string | null;
    }>,
  ): Promise<Mailbox>;
  abstract tokenOf(id: string): Promise<string | null>;
  /** Records that today's summary goes out; false when it already did (safe with several workers). */
  abstract claimSummary(id: string, day: string): Promise<boolean>;
}
