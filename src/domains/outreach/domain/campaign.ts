export type OutreachMode = "approval" | "automatic";
export type CampaignStatus = "draft" | "active" | "paused";
export type Variant = "A" | "B";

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
