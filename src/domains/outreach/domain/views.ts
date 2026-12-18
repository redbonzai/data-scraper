import type { Campaign, Variant } from "./campaign.js";
import type { DraftJob } from "./render.js";

export type DraftStatus = "pending" | "approved" | "rejected" | "sent" | "cancelled";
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

export interface CampaignView extends Campaign {
  counts: {
    pending: number;
    approved: number;
    rejected: number;
    sent: number;
    cancelled: number;
    calls: number;
    callsDone: number;
  };
}

export interface DraftFilter {
  campaignId?: string;
  status?: DraftStatus;
  variant?: Variant;
  q?: string;
}
