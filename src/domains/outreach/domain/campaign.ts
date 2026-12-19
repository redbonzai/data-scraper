export type OutreachMode = "approval" | "automatic";
export type CampaignStatus = "draft" | "active" | "paused";
export type Variant = "A" | "B";

export interface Generation {
  status: "queued" | "running" | "done" | "failed";
  requestedBy: string | null;
  requestedAt: string;
  finishedAt: string | null;
  result: {
    created: number;
    calls: number;
    skipped: Record<string, number>;
    paragraphFallbacks: number;
  } | null;
  error: string | null;
}

export interface Campaign {
  id: string;
  projectSlug: string;
  name: string;
  senderEmail: string;
  senderName: string;
  subjectTemplate: string;
  bodyTemplate: string;
  salesCopy: string;
  mediaKitUrl: string;
  dailyCap: number;
  sendDays: number[];
  sendStartHour: number;
  sendEndHour: number;
  mode: OutreachMode;
  status: CampaignStatus;
  abTestActive: boolean;
  abWinner: Variant | null;
  /** Why the campaign was paused automatically (bounce rate, spam complaint), or null. */
  pausedReason: string | null;
  /** When and by whom automatic mode was switched on; null in approval mode. */
  automaticSince: Date | null;
  automaticBy: string | null;
  /** The last draft-generation job. */
  generation: Generation | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type CampaignInput = Pick<
  Campaign,
  | "name"
  | "senderEmail"
  | "subjectTemplate"
  | "bodyTemplate"
  | "salesCopy"
  | "mediaKitUrl"
  | "dailyCap"
  | "sendDays"
  | "sendStartHour"
  | "sendEndHour"
>;
