import type { Campaign, Variant } from "./campaign.js";
import type { DraftJob } from "./render.js";

export type DraftStatus = "pending" | "approved" | "rejected" | "sent" | "cancelled" | "sending" | "failed";
export type CallOutcome = "spoke" | "left_message" | "not_interested" | "do_not_call";

export interface Draft {
  id: string;
  campaignId: string;
  projectSlug: string;
  companyId: string | null;
  companyName: string;
  companyDomain: string | null;
  contactEmail: string;
  contactName: string | null;
  contactTitle: string | null;
  contactSource: string;
  contactId: string | null;
  postingIds: string[];
  jobs: DraftJob[];
  variant: Variant;
  personalParagraph: string | null;
  paragraphFallback: boolean;
  subject: string;
  body: string;
  status: DraftStatus;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  rejectReason: string | null;
  sentAt: Date | null;
  repliedAt: Date | null;
  bouncedAt: Date | null;
  unsubscribedAt: Date | null;
  complainedAt: Date | null;
  messageIdHeader: string | null;
  sendAttempts: number;
  lastError: string | null;
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  mediaKitClicks: number;
  firstClickAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewDraft = Omit<
  Draft,
  | "createdAt"
  | "updatedAt"
  | "status"
  | "reviewedBy"
  | "reviewedAt"
  | "rejectReason"
  | "sentAt"
  | "repliedAt"
  | "bouncedAt"
  | "unsubscribedAt"
  | "complainedAt"
  | "messageIdHeader"
  | "sendAttempts"
  | "lastError"
  | "gmailMessageId"
  | "gmailThreadId"
  | "mediaKitClicks"
  | "firstClickAt"
>;

/** A draft as the approval queue shows it: with the full text that would be sent, footer included. */
export interface DraftView extends Draft {
  campaignName: string;
  senderEmail: string;
  senderName: string;
  /** Body plus the footer (sender, postal address, reason, unsubscribe), exactly as it would be sent. */
  text: string;
  unsubscribeUrl: string;
  mediaKitLink: string;
}

export interface Call {
  id: string;
  campaignId: string;
  projectSlug: string;
  companyId: string | null;
  companyName: string;
  phone: string;
  contactName: string | null;
  contactTitle: string | null;
  postingIds: string[];
  jobs: DraftJob[];
  talkingPoints: string;
  outcome: CallOutcome | null;
  notes: string | null;
  calledBy: string | null;
  calledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export type NewCall = Pick<
  Call,
  | "campaignId"
  | "projectSlug"
  | "companyId"
  | "companyName"
  | "phone"
  | "contactName"
  | "contactTitle"
  | "postingIds"
  | "jobs"
  | "talkingPoints"
>;

export interface CampaignCounts {
  pending: number;
  approved: number;
  rejected: number;
  sending: number;
  sent: number;
  failed: number;
  cancelled: number;
  replied: number;
  bounced: number;
  unsubscribed: number;
  clicked: number;
  calls: number;
  callsDone: number;
}

export interface CampaignView extends Campaign {
  counts: CampaignCounts;
}

export type MailboxStatus = "connected" | "needs_reconnect" | "disconnected";

/** A sender's mailbox as the app shows it. The refresh token never leaves the repository decrypted. */
export interface Mailbox {
  id: string;
  email: string;
  status: MailboxStatus;
  scopes: string[];
  historyId: string | null;
  connectedBy: string | null;
  connectedAt: Date | null;
  lastSentAt: Date | null;
  lastSyncAt: Date | null;
  lastSummaryDay: string | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface DraftFilter {
  campaignId?: string;
  status?: DraftStatus;
  variant?: Variant;
  q?: string;
}
