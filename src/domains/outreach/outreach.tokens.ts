export const OUTREACH_REPOSITORY = Symbol("OUTREACH_REPOSITORY");
export const OUTREACH_CLOCK = Symbol("OUTREACH_CLOCK");
export const MAILBOX_REPOSITORY = Symbol("MAILBOX_REPOSITORY");
export const MAIL_PROVIDER = Symbol("MAIL_PROVIDER");

/** Draft generation, one job per campaign (jobId generate-<campaignId>). */
export const OUTREACH_DRAFTS_QUEUE = "outreach-drafts";
/** Sending: a repeatable tick that picks what may go now, and one job per draft (jobId send-<draftId>). */
export const OUTREACH_SEND_QUEUE = "outreach-send";
/** Reading replies and bounces: a repeatable tick and one job per mailbox (jobId sync-<mailboxId>). */
export const OUTREACH_SYNC_QUEUE = "outreach-sync";
